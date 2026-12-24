/* GraceAttend Public LAN Attend UI Logic */
(() => {
  const STORAGE_ATTEND_LAYOUT_KEY = "graceattend_attend_layout";

  function loadSavedAttendLayout() {
    try {
      const v = localStorage.getItem(STORAGE_ATTEND_LAYOUT_KEY);
      return v === "double" ? "double" : "single";
    } catch {
      return "single";
    }
  }

  const state = {
    currentKey: "",
    courseData: null,
    filter: "all",
    hideCheckedIn: false,
    hideOnLeave: false,
    layout: loadSavedAttendLayout(),
    busyMembers: new Set(),
    pollTimer: null,
    annotationDirty: false,
    verses: [],
    verseIndex: 0,
    verseIntervalMs: 8000,
    versePaused: false,
    verseHoverPaused: false,
    verseTimer: null,
  };

  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function formatDateTime(iso) {
    if (!iso) return "-";
    return iso.replace("T", " ").slice(0, 19);
  }

  function avatarInitial(name) {
    const s = String(name || "").trim();
    return s ? s.slice(0, 1).toUpperCase() : "?";
  }

  function avatarToneClass(statuses) {
    if (!statuses || !statuses.length) return "";
    if (statuses.includes("normal")) return "avatar-normal";
    if (statuses.includes("leave")) return "avatar-leave";
    if (statuses.includes("absent")) return "avatar-absent";
    if (statuses.includes("early_leave")) return "avatar-early_leave";
    if (statuses.includes("late")) return "avatar-late";
    return "";
  }

  function renderProgressBar(s) {
    const total = Math.max(s.total_members || 0, 1);
    const pNormal = ((s.normal_count || 0) / total) * 100;
    const pLate = ((s.late_only_count || 0) / total) * 100;
    const pEarly = (((s.early_leave_only_count || 0) + (s.late_and_early_leave_count || 0)) / total) * 100;
    const pLeave = ((s.leave_count || 0) / total) * 100;
    const pAbsent = ((s.absent_marked_count || 0) / total) * 100;
    return `
      <div class="progress-bar">
        <div class="progress-seg progress-seg-normal" style="width:${pNormal}%"></div>
        <div class="progress-seg progress-seg-late" style="width:${pLate}%"></div>
        <div class="progress-seg progress-seg-early" style="width:${pEarly}%"></div>
        <div class="progress-seg progress-seg-leave" style="width:${pLeave}%"></div>
        <div class="progress-seg progress-seg-absent" style="width:${pAbsent}%"></div>
      </div>
    `;
  }

  async function api(url, options = {}) {
    const opts = {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    };
    if (opts.body && typeof opts.body !== "string") {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = Array.isArray(data.detail)
        ? data.detail.map((d) => d.msg).join("; ")
        : data.detail || `请求失败 (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function computeNextStatuses(currentStatuses, clickedFlag) {
    const set = new Set(currentStatuses || []);
    if (clickedFlag === "absent") {
      return ["absent"];
    }
    if (clickedFlag === "normal" || clickedFlag === "leave") {
      if (set.size === 1 && set.has(clickedFlag)) return ["absent"];
      return [clickedFlag];
    }
    // late or early_leave (co-selectable)
    set.delete("normal");
    set.delete("leave");
    set.delete("absent");
    if (set.has(clickedFlag)) set.delete(clickedFlag);
    else set.add(clickedFlag);
    const ordered = [];
    if (set.has("late")) ordered.push("late");
    if (set.has("early_leave")) ordered.push("early_leave");
    return ordered.length > 0 ? ordered : ["absent"];
  }

  function renderStatusBadges(entry) {
    if (!entry.marked || !entry.statuses.length) {
      return `<span class="badge badge-unmarked">未签到</span>`;
    }
    return entry.statuses
      .map((s) => {
        const label =
          { normal: "正常", late: "迟到", early_leave: "早退", leave: "请假", absent: "缺勤" }[s] || s;
        return `<span class="badge badge-${s}">${label}</span>`;
      })
      .join(" ");
  }

  function placeVerseBanner(inWorkspace) {
    const banner = document.getElementById("verseBanner");
    const targetSlot = document.getElementById(inWorkspace ? "verseSlotWorkspace" : "verseSlotGate");
    if (banner && targetSlot && banner.parentElement !== targetSlot) {
      targetSlot.appendChild(banner);
    }
    if (banner) {
      banner.classList.toggle("gate-placed", !inWorkspace);
    }
  }

  function showKeyGate() {
    state.currentKey = "";
    state.courseData = null;
    state.annotationDirty = false;
    closeAnnotationDrawer();
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    document.getElementById("keyGateSection").classList.remove("hidden");
    document.getElementById("attendWorkspace").classList.add("hidden");
    document.getElementById("headerCourseActions").classList.add("hidden");
    document.getElementById("annotationFab").classList.add("hidden");
    placeVerseBanner(false);

    const url = new URL(window.location.href);
    url.searchParams.delete("key");
    window.history.replaceState({}, "", url.toString());
    document.getElementById("keyInput").focus();
  }

  async function loadCourseByKey(rawKey, silent = false) {
    const key = rawKey.trim().toUpperCase();
    const errorBox = document.getElementById("keyErrorBox");
    if (!key) return;
    if (!silent) errorBox.classList.add("hidden");

    try {
      const data = await api(`/api/attend/${encodeURIComponent(key)}`);
      state.currentKey = data.checkin_key;
      state.courseData = data;

      document.getElementById("keyGateSection").classList.add("hidden");
      document.getElementById("attendWorkspace").classList.remove("hidden");
      document.getElementById("headerCourseActions").classList.remove("hidden");
      document.getElementById("annotationFab").classList.remove("hidden");
      document.getElementById("headerKeyBadge").textContent = data.checkin_key;
      placeVerseBanner(true);

      const url = new URL(window.location.href);
      url.searchParams.set("key", data.checkin_key);
      window.history.replaceState({}, "", url.toString());

      renderWorkspace();

      if (!state.pollTimer) {
        state.pollTimer = setInterval(() => {
          if (state.currentKey) loadCourseByKey(state.currentKey, true);
        }, 10000);
      }
    } catch (err) {
      if (!silent) {
        errorBox.textContent = err.message;
        errorBox.classList.remove("hidden");
      } else {
        showToast(err.message, "error");
      }
    }
  }

  function renderWorkspace() {
    const d = state.courseData;
    if (!d) return;

    document.getElementById("courseTitle").textContent = d.title;
    document.getElementById("courseGroupName").textContent = d.group_name;
    document.getElementById("courseDescText").textContent = d.description || "";
    document.getElementById("courseStartTime").textContent = formatDateTime(d.checkin_start_time);
    document.getElementById("courseEndTime").textContent = formatDateTime(d.auto_end_time);

    const liveDot = d.status === "in_progress" ? `<span class="live-dot"></span>` : "";
    document.getElementById("courseStatusBadgeWrap").innerHTML =
      `<span class="badge badge-${d.status}" style="font-size:13px; padding:5px 13px;">${liveDot}${escapeHtml(d.status_label)}</span>`;

    const banner = document.getElementById("courseStateBanner");
    if (d.status === "not_started") {
      banner.className = "banner banner-info";
      banner.innerHTML = `<span>当前课程尚未到达允许签入时间（${formatDateTime(d.checkin_start_time)}），开始后点击刷新即可签到。</span>`;
    } else if (d.status === "ended") {
      banner.className = "banner banner-muted";
      banner.innerHTML = `<span>本课程签到已于 ${formatDateTime(d.auto_end_time)} 终止，当前仅支持查看签到结果与批注。</span>`;
    } else {
      banner.className = "banner hidden";
      banner.innerHTML = "";
    }

    syncAnnotationUI();
    renderSummary(d.attendance_summary);
    renderMembers();
  }

  function renderSummary(s) {
    document.getElementById("attendProgressWrap").innerHTML = renderProgressBar(s);

    const total = s.total_members || 0;
    const attended =
      (s.normal_count || 0) +
      (s.late_only_count || 0) +
      (s.early_leave_only_count || 0) +
      (s.late_and_early_leave_count || 0);
    const rate = total > 0 ? Math.round((attended / total) * 100) : 0;

    const slices = [
      { key: "normal", label: "正常", count: s.normal_count || 0, color: "#059669" },
      { key: "late_only", label: "仅迟到", count: s.late_only_count || 0, color: "#d97706" },
      { key: "early_only", label: "仅早退", count: s.early_leave_only_count || 0, color: "#7c3aed" },
      { key: "late_early", label: "迟到+早退", count: s.late_and_early_leave_count || 0, color: "#a21caf" },
      { key: "leave", label: "请假", count: s.leave_count || 0, color: "#0284c7" },
      { key: "absent", label: "缺勤", count: s.absent_marked_count || 0, color: "#e11d48" },
    ];
    if ((s.unmarked_count || 0) > 0) {
      slices.push({
        key: "unmarked",
        label: "未开始",
        count: s.unmarked_count || 0,
        color: "#cbd5e1",
      });
    }

    const r = 52;
    const circumference = 2 * Math.PI * r;
    let accumulated = 0;

    const circlesHtml =
      total > 0
        ? slices
            .filter((sl) => sl.count > 0)
            .map((sl) => {
              const frac = sl.count / total;
              const segLen = frac * circumference;
              const dashOffset = -accumulated;
              accumulated += segLen;
              return `<circle class="pie-slice" cx="70" cy="70" r="${r}" stroke="${sl.color}" stroke-dasharray="${segLen.toFixed(2)} ${(circumference - segLen).toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"></circle>`;
            })
            .join("")
        : "";

    document.getElementById("attendPieWrap").innerHTML = `
      <svg class="pie-svg" viewBox="0 0 140 140" role="img" aria-label="实时签到分布饼图">
        <circle class="pie-track" cx="70" cy="70" r="${r}"></circle>
        ${circlesHtml}
      </svg>
      <div class="pie-center">
        <div class="pie-rate">${rate}%</div>
        <div class="pie-sub">实到 ${attended}/${total}</div>
      </div>
    `;

    document.getElementById("attendPieLegend").innerHTML = slices
      .map((sl) => {
        const pct = total > 0 ? Math.round((sl.count / total) * 100) : 0;
        return `
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-dot" style="background:${sl.color};"></span>
            <span>${sl.label}</span>
          </div>
          <div class="legend-val">
            ${sl.count}<span class="legend-pct">${pct}%</span>
          </div>
        </div>
      `;
      })
      .join("");
  }

  function syncAttendLayoutUI() {
    document.querySelectorAll("[data-attend-layout]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.attendLayout === state.layout);
    });
    const listEl = document.getElementById("memberList");
    if (listEl) {
      listEl.classList.toggle("member-grid-two", state.layout === "double");
    }
  }

  function isMemberCheckedIn(m) {
    const s = m.statuses || [];
    return s.includes("normal") || s.includes("late") || s.includes("early_leave");
  }

  function renderMembers() {
    const d = state.courseData;
    if (!d) return;

    const kw = document.getElementById("memberSearchInput").value.trim().toLowerCase();
    const filtered = d.members.filter((m) => {
      if (kw) {
        const hit =
          m.name.toLowerCase().includes(kw) ||
          m.member_code.toLowerCase().includes(kw) ||
          m.member_note.toLowerCase().includes(kw);
        if (!hit) return false;
      }
      if (state.hideCheckedIn && isMemberCheckedIn(m)) return false;
      if (state.hideOnLeave && (m.statuses || []).includes("leave")) return false;

      if (state.filter === "normal") return m.statuses.includes("normal");
      if (state.filter === "late") return m.statuses.includes("late");
      if (state.filter === "early_leave") return m.statuses.includes("early_leave");
      if (state.filter === "leave") return m.statuses.includes("leave");
      if (state.filter === "absent") return m.statuses.includes("absent");
      return true;
    });

    document.getElementById("visibleMemberCountText").textContent =
      `显示 ${filtered.length} / ${d.members.length} 人`;

    const listEl = document.getElementById("memberList");
    const emptyEl = document.getElementById("memberListEmpty");
    syncAttendLayoutUI();

    if (!filtered.length) {
      listEl.innerHTML = "";
      emptyEl.textContent = d.members.length
        ? "当前筛选条件下没有显示的成员（可取消勾选隐藏项查看全部）"
        : "该分组暂无成员";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    listEl.innerHTML = filtered
      .map((m) => {
        const set = new Set(m.statuses);
        const disabled = !d.can_checkin || state.busyMembers.has(m.member_id) ? "disabled" : "";
        const pill = (flag, label) =>
          `<button type="button" class="status-pill ${set.has(flag) ? `active-${flag}` : ""}" data-member-id="${m.member_id}" data-flag="${flag}" ${disabled}>${label}</button>`;
        const timeStr = m.checked_in_at ? ` · ${formatDateTime(m.checked_in_at)}` : "";

        return `
        <div class="member-row">
          <div class="member-left">
            <div class="avatar ${avatarToneClass(m.statuses)}">${escapeHtml(avatarInitial(m.name))}</div>
            <div class="member-info">
              <div class="member-name-line">
                <span class="member-name" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</span>
                ${m.member_code ? `<span class="mono member-code-tag">${escapeHtml(m.member_code)}</span>` : ""}
                <button type="button" class="member-annotate-btn" data-annotate-member="${escapeHtml(m.name)}" title="将「${escapeHtml(m.name)}」快捷添加至右侧课程批注并高亮">
                  + 批注
                </button>
                <span class="member-badges-slot">${renderStatusBadges(m)}</span>
              </div>
              <div class="member-sub">
                ${m.member_note ? escapeHtml(m.member_note) : (m.marked ? "已记录状态" : "点击右侧状态签到")}${timeStr}
              </div>
            </div>
          </div>

          <div class="status-selector">
            ${pill("normal", "正常")}
            ${pill("late", "迟到")}
            ${pill("early_leave", "早退")}
            ${pill("leave", "请假")}
            ${pill("absent", "缺勤")}
          </div>
        </div>
      `;
      })
      .join("");

    listEl.querySelectorAll(".status-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        handleStatusClick(Number(btn.dataset.memberId), btn.dataset.flag);
      });
    });

    listEl.querySelectorAll("[data-annotate-member]").forEach((btn) => {
      btn.addEventListener("click", () => {
        quickInsertMemberToAnnotation(btn.dataset.annotateMember);
      });
    });
  }

  async function handleStatusClick(memberId, clickedFlag) {
    const d = state.courseData;
    if (!d || !d.can_checkin) return;
    const member = d.members.find((m) => m.member_id === memberId);
    if (!member) return;

    const nextStatuses = computeNextStatuses(member.statuses, clickedFlag);
    const sameAsCurrent =
      nextStatuses.length === (member.statuses || []).length &&
      nextStatuses.every((v, i) => v === member.statuses[i]);
    if (sameAsCurrent) return;

    state.busyMembers.add(memberId);
    renderMembers();

    try {
      const res = await api(
        `/api/attend/${encodeURIComponent(state.currentKey)}/checkin`,
        {
          method: "POST",
          body: { member_id: memberId, statuses: nextStatuses, note: member.note || "" },
        }
      );
      showToast(`「${member.name}」已更新为：${res.entry.status_labels.join(" + ")}`, "success");

      const idx = d.members.findIndex((m) => m.member_id === memberId);
      if (idx !== -1) d.members[idx] = res.entry;
      d.attendance_summary = res.attendance_summary;
      renderSummary(d.attendance_summary);
    } catch (err) {
      showToast(err.message, "error");
      await loadCourseByKey(state.currentKey, true);
    } finally {
      state.busyMembers.delete(memberId);
      renderMembers();
    }
  }

  // ==================== COURSE ANNOTATIONS DRAWER ====================
  function renderHighlightedAnnotations(rawText) {
    const text = String(rawText || "");
    if (!text.trim()) {
      return `<span style="color:var(--ink-faint);">暂无批注，点击名单中的「+批注」或下方直接输入...</span>`;
    }
    const members = state.courseData?.members || [];
    const names = Array.from(
      new Set(members.map((m) => m.name).filter(Boolean))
    ).sort((a, b) => b.length - a.length);

    let html = escapeHtml(text);
    // Highlight @Name mentions (both roster names and any @word token)
    if (names.length > 0) {
      const pattern = new RegExp(`(@?(?:${names.map(escapeRegExp).join("|")}))`, "g");
      html = html.replace(pattern, `<mark class="mention-highlight">$1</mark>`);
    } else {
      html = html.replace(/(@[^\s，。；、:：]+)/g, `<mark class="mention-highlight">$1</mark>`);
    }
    return html;
  }

  function syncAnnotationUI() {
    const d = state.courseData;
    if (!d) return;
    const text = d.annotations || "";
    const fabDot = document.getElementById("annotationFabDot");
    if (fabDot) fabDot.classList.toggle("hidden", !text.trim());

    const ta = document.getElementById("annotationTextarea");
    if (!state.annotationDirty && ta) {
      ta.value = text;
    }
    const canEdit = Boolean(d.can_checkin);
    if (ta) ta.disabled = !canEdit;
    document.getElementById("saveAnnotationBtn").disabled = !canEdit;
    document.getElementById("annotationSaveHint").textContent = canEdit
      ? "保存后管理员后台可同步查看"
      : "当前课程非进行中，批注为只读展示";
    document.getElementById("annotationUpdatedTime").textContent = d.annotations_updated_at
      ? `更新于 ${formatDateTime(d.annotations_updated_at)}`
      : "";
    document.getElementById("annotationPreviewBox").innerHTML = renderHighlightedAnnotations(
      ta ? ta.value : text
    );
  }

  function openAnnotationDrawer() {
    document.getElementById("annotationBackdrop").classList.remove("hidden");
    document.getElementById("annotationDrawer").classList.remove("hidden");
    syncAnnotationUI();
  }

  function closeAnnotationDrawer() {
    document.getElementById("annotationBackdrop").classList.add("hidden");
    document.getElementById("annotationDrawer").classList.add("hidden");
  }

  function quickInsertMemberToAnnotation(memberName) {
    openAnnotationDrawer();
    const ta = document.getElementById("annotationTextarea");
    if (!state.courseData?.can_checkin) {
      showToast("当前课程非进行中，仅可查看批注", "info");
      return;
    }
    const tag = `@${memberName} `;
    const cur = ta.value;
    const prefix = cur.length > 0 && !cur.endsWith("\n") ? "\n" : "";
    ta.value = `${cur}${prefix}${tag}`;
    state.annotationDirty = true;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    document.getElementById("annotationPreviewBox").innerHTML = renderHighlightedAnnotations(ta.value);
    showToast(`已将「${memberName}」加入批注，请继续填写原因并保存`, "info");
  }

  async function saveAnnotations() {
    if (!state.currentKey || !state.courseData?.can_checkin) return;
    const ta = document.getElementById("annotationTextarea");
    const btn = document.getElementById("saveAnnotationBtn");
    btn.disabled = true;
    btn.textContent = "保存中...";
    try {
      const res = await api(`/api/attend/${encodeURIComponent(state.currentKey)}/annotations`, {
        method: "PUT",
        body: { annotations: ta.value },
      });
      state.courseData.annotations = res.annotations;
      state.courseData.annotations_updated_at = res.annotations_updated_at;
      state.annotationDirty = false;
      syncAnnotationUI();
      showToast("课程批注已保存", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = !state.courseData?.can_checkin;
      btn.textContent = "保存批注";
    }
  }

  document.getElementById("annotationFab").addEventListener("click", () => openAnnotationDrawer());
  document.getElementById("annotationBackdrop").addEventListener("click", () => closeAnnotationDrawer());
  document.getElementById("closeAnnotationDrawerBtn").addEventListener("click", () => closeAnnotationDrawer());
  document.getElementById("closeAnnotationCancelBtn").addEventListener("click", () => closeAnnotationDrawer());
  document.getElementById("saveAnnotationBtn").addEventListener("click", () => saveAnnotations());
  document.getElementById("annotationTextarea").addEventListener("input", (e) => {
    state.annotationDirty = true;
    document.getElementById("annotationPreviewBox").innerHTML = renderHighlightedAnnotations(
      e.target.value
    );
  });
  document.getElementById("annotationTextarea").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key.toLowerCase() === "s")) {
      e.preventDefault();
      saveAnnotations();
    }
  });

  // ==================== FILTER & EVENT BINDINGS ====================
  document.getElementById("keyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    loadCourseByKey(document.getElementById("keyInput").value);
  });

  document.getElementById("switchCourseBtn").addEventListener("click", () => {
    document.getElementById("keyInput").value = "";
    showKeyGate();
  });

  document.getElementById("refreshCourseBtn").addEventListener("click", () => {
    if (state.currentKey) loadCourseByKey(state.currentKey, true);
  });

  document.getElementById("memberSearchInput").addEventListener("input", () => renderMembers());

  document.querySelectorAll("#memberFilterPills .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter;
      document
        .querySelectorAll("#memberFilterPills .filter-pill")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderMembers();
    });
  });

  document.getElementById("hideCheckedInCheckbox").addEventListener("change", (e) => {
    state.hideCheckedIn = e.target.checked;
    renderMembers();
  });

  document.getElementById("hideOnLeaveCheckbox").addEventListener("change", (e) => {
    state.hideOnLeave = e.target.checked;
    renderMembers();
  });

  document.querySelectorAll("[data-attend-layout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.layout = btn.dataset.attendLayout === "double" ? "double" : "single";
      try {
        localStorage.setItem(STORAGE_ATTEND_LAYOUT_KEY, state.layout);
      } catch {
        // ignore storage errors
      }
      syncAttendLayoutUI();
    });
  });

  // ==================== SCROLLING VERSE TICKER ====================
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function renderCurrentVerse() {
    const banner = document.getElementById("verseBanner");
    if (!state.verses.length) {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    const item = state.verses[state.verseIndex % state.verses.length];
    const body = document.getElementById("verseBody");
    document.getElementById("verseText").textContent = item.text || "";
    document.getElementById("verseCategory").textContent = item.category || "金句";
    document.getElementById("verseRef").textContent = item.reference ? `—— ${item.reference}` : "";

    body.style.animation = "none";
    void body.offsetWidth;
    body.style.animation = "";
  }

  function stepVerse(delta) {
    if (!state.verses.length) return;
    state.verseIndex = (state.verseIndex + delta + state.verses.length) % state.verses.length;
    renderCurrentVerse();
  }

  function restartVerseTimer() {
    if (state.verseTimer) {
      clearInterval(state.verseTimer);
      state.verseTimer = null;
    }
    if (!state.verses.length) return;
    state.verseTimer = setInterval(() => {
      if (state.versePaused || state.verseHoverPaused) return;
      if (document.visibilityState !== "visible") return;
      stepVerse(1);
    }, state.verseIntervalMs);
  }

  function updateVersePauseIcon() {
    const icon = document.getElementById("versePauseIcon");
    if (!icon) return;
    icon.innerHTML = state.versePaused
      ? `<polygon points="6 4 20 12 6 20 6 4"></polygon>`
      : `<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>`;
  }

  async function loadPublicVerses() {
    try {
      const data = await api("/api/attend/public/verses");
      if (!data.enabled || !data.verses || !data.verses.length) {
        state.verses = [];
        renderCurrentVerse();
        restartVerseTimer();
        return;
      }
      state.verseIntervalMs = Math.max(3000, (data.interval_seconds || 8) * 1000);
      state.verses = data.shuffle ? shuffleArray(data.verses) : data.verses;
      state.verseIndex = 0;
      renderCurrentVerse();
      restartVerseTimer();
    } catch {
      // Silently ignore if verse ticker unavailable
    }
  }

  document.getElementById("versePrevBtn").addEventListener("click", () => {
    stepVerse(-1);
    restartVerseTimer();
  });
  document.getElementById("verseNextBtn").addEventListener("click", () => {
    stepVerse(1);
    restartVerseTimer();
  });
  document.getElementById("versePauseBtn").addEventListener("click", () => {
    state.versePaused = !state.versePaused;
    updateVersePauseIcon();
  });
  document.getElementById("verseBanner").addEventListener("mouseenter", () => {
    state.verseHoverPaused = true;
  });
  document.getElementById("verseBanner").addEventListener("mouseleave", () => {
    state.verseHoverPaused = false;
  });

  // ==================== LIVING 2-MINUTE DAY/NIGHT SKY & CROSS SHADOW ====================
  (function initSanctuaryDayNightScene() {
    const svg = document.getElementById("skySceneSvg");
    if (!svg) return;

    const SVG_NS = "http://www.w3.org/2000/svg";
    const CYCLE_MS = 120000; // 2-minute full day/night cycle
    const INITIAL_PHASE = 0.045; // Begin at golden sunrise

    const els = {
      bgRect: document.getElementById("skyBgRect"),
      stopTop: document.getElementById("skyStopTop"),
      stopMid: document.getElementById("skyStopMid"),
      stopLow: document.getElementById("skyStopLow"),
      horizonGlow: document.getElementById("horizonGlow"),
      horizonGlowColor: document.getElementById("horizonGlowColor"),
      starFieldGroup: document.getElementById("starFieldGroup"),
      sunGroup: document.getElementById("sunGroup"),
      sunHalo: document.getElementById("sunHalo"),
      sunDisc: document.getElementById("sunDisc"),
      sunGlowCore: document.getElementById("sunGlowCore"),
      sunGlowMid: document.getElementById("sunGlowMid"),
      sunGlowEdge: document.getElementById("sunGlowEdge"),
      moonGroup: document.getElementById("moonGroup"),
      moonHalo: document.getElementById("moonHalo"),
      moonBody: document.getElementById("moonBody"),
      cloudsGroup: document.getElementById("cloudsGroup"),
      dovesGroup: document.getElementById("dovesGroup"),
      hillFarPath: document.getElementById("hillFarPath"),
      hillNearPath: document.getElementById("hillNearPath"),
      hillNearClipPath: document.getElementById("hillNearClipPath"),
      crossHalo: document.getElementById("crossHalo"),
      crossHaloStop: document.getElementById("crossHaloStop"),
      crossShadowPoly: document.getElementById("crossShadowPoly"),
      shadowBlurNode: document.getElementById("shadowBlurNode"),
      crossRimPath: document.getElementById("crossRimPath"),
      crossSilhouettePath: document.getElementById("crossSilhouettePath"),
      phaseChip: document.getElementById("skyPhaseChip"),
      phaseIcon: document.getElementById("skyPhaseIcon"),
      phaseLabel: document.getElementById("skyPhaseLabel"),
    };

    const KEYFRAMES = [
      { t: 0.00, top: [56, 74, 122], mid: [218, 140, 122], low: [250, 198, 134], hGlow: [251, 176, 92], hAlpha: 0.44, far: [74, 65, 102], near: [44, 37, 64], cross: [26, 21, 40], cloud: [255, 224, 194] },
      { t: 0.08, top: [78, 132, 198], mid: [176, 206, 236], low: [248, 234, 202], hGlow: [253, 218, 138], hAlpha: 0.30, far: [94, 118, 152], near: [53, 70, 102], cross: [25, 36, 58], cloud: [255, 250, 242] },
      { t: 0.25, top: [64, 134, 214], mid: [158, 204, 246], low: [244, 240, 226], hGlow: [255, 242, 196], hAlpha: 0.18, far: [96, 128, 162], near: [54, 77, 110], cross: [24, 36, 58], cloud: [255, 255, 255] },
      { t: 0.42, top: [62, 92, 152], mid: [222, 146, 108], low: [248, 196, 120], hGlow: [249, 154, 68], hAlpha: 0.46, far: [80, 66, 98], near: [46, 37, 62], cross: [24, 18, 36], cloud: [255, 212, 174] },
      { t: 0.50, top: [30, 42, 86], mid: [162, 76, 102], low: [234, 126, 82], hGlow: [239, 104, 68], hAlpha: 0.48, far: [50, 38, 70], near: [29, 22, 44], cross: [15, 11, 26], cloud: [224, 142, 132] },
      { t: 0.58, top: [15, 24, 54], mid: [35, 48, 90], low: [72, 62, 106], hGlow: [120, 116, 180], hAlpha: 0.20, far: [28, 35, 64], near: [17, 22, 42], cross: [9, 13, 26], cloud: [96, 106, 146] },
      { t: 0.75, top: [8, 14, 34], mid: [18, 32, 66], low: [36, 56, 102], hGlow: [147, 197, 253], hAlpha: 0.18, far: [26, 40, 72], near: [20, 32, 58], cross: [7, 12, 24], cloud: [78, 96, 138] },
      { t: 0.92, top: [18, 28, 64], mid: [48, 56, 102], low: [108, 82, 118], hGlow: [214, 142, 118], hAlpha: 0.26, far: [36, 40, 72], near: [22, 24, 46], cross: [12, 14, 28], cloud: [142, 126, 152] },
      { t: 1.00, top: [56, 74, 122], mid: [218, 140, 122], low: [250, 198, 134], hGlow: [251, 176, 92], hAlpha: 0.44, far: [74, 65, 102], near: [44, 37, 64], cross: [26, 21, 40], cloud: [255, 224, 194] },
    ];

    function clamp(v, lo, hi) {
      return Math.max(lo, Math.min(hi, v));
    }

    function smoothstep(edge0, edge1, x) {
      const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
      return u * u * (3 - 2 * u);
    }

    function lerp(a, b, f) {
      return a + (b - a) * f;
    }

    function lerpRgb(c1, c2, f) {
      return `rgb(${Math.round(lerp(c1[0], c2[0], f))}, ${Math.round(lerp(c1[1], c2[1], f))}, ${Math.round(lerp(c1[2], c2[2], f))})`;
    }

    function samplePalette(t) {
      let i = 0;
      while (i < KEYFRAMES.length - 2 && t >= KEYFRAMES[i + 1].t) i += 1;
      const a = KEYFRAMES[i];
      const b = KEYFRAMES[i + 1];
      const f = clamp((t - a.t) / Math.max(b.t - a.t, 0.0001), 0, 1);
      return {
        top: lerpRgb(a.top, b.top, f),
        mid: lerpRgb(a.mid, b.mid, f),
        low: lerpRgb(a.low, b.low, f),
        hGlow: lerpRgb(a.hGlow, b.hGlow, f),
        hAlpha: lerp(a.hAlpha, b.hAlpha, f),
        far: lerpRgb(a.far, b.far, f),
        near: lerpRgb(a.near, b.near, f),
        cross: lerpRgb(a.cross, b.cross, f),
        cloud: lerpRgb(a.cloud, b.cloud, f),
      };
    }

    // Deterministic pseudo-random starfield & cloud seeds
    function seededRand(seed) {
      let s = seed >>> 0;
      return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
    }

    const rand = seededRand(20261225);
    const starSeeds = Array.from({ length: 62 }, (_, idx) => ({
      rx: 0.02 + rand() * 0.96,
      ry: 0.03 + Math.pow(rand(), 1.15) * 0.68,
      size: idx < 8 ? 1.8 + rand() * 1.4 : 0.8 + rand() * 1.35,
      sparkle: idx < 8,
      speed: 1.2 + rand() * 2.4,
      phase: rand() * Math.PI * 2,
      baseAlpha: idx < 8 ? 0.95 : 0.55 + rand() * 0.4,
    }));

    const cloudSeeds = [
      { baseX: 0.14, ry: 0.21, scale: 1.08, speed: 0.0045 },
      { baseX: 0.56, ry: 0.15, scale: 0.88, speed: 0.0032 },
      { baseX: 0.82, ry: 0.28, scale: 0.76, speed: 0.0055 },
    ];

    const starNodes = [];
    const cloudNodes = [];

    let geom = {
      W: 1440,
      H: 900,
      horizonY: 700,
      crestY: 648,
      crossX: 1220,
      crossBaseY: 653,
      crossH: 188,
      postW: 12,
      barW: 120,
      barH: 11,
      localVerts: [],
    };

    function createSvgEl(tag, attrs = {}) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      return node;
    }

    function buildCrossPath(cx, baseY, verts, offsetX = 0, offsetY = 0) {
      return (
        verts
          .map(
            ([u, h], idx) =>
              `${idx === 0 ? "M" : "L"} ${(cx + u + offsetX).toFixed(1)} ${(baseY - h + offsetY).toFixed(1)}`
          )
          .join(" ") + " Z"
      );
    }

    function rebuildSceneGeometry() {
      const W = Math.max(window.innerWidth || 1440, 360);
      const H = Math.max(window.innerHeight || 900, 520);

      const crossH = clamp(H * 0.23, 120, 205);
      const postW = Math.max(8, Math.round(crossH * 0.068));
      const barW = crossH * 0.64;
      const barH = Math.max(7, Math.round(crossH * 0.062));

      // Place Calvary Hill & Cross cleanly so the entire cross is always visible inside viewport
      let crossX;
      if (W >= 1280) {
        // Sits gracefully in the open sky on the right side of the centered workspace
        crossX = Math.min(W - barW * 0.5 - 34, Math.max(W * 0.87, W / 2 + 520 + 68));
      } else if (W >= 760) {
        crossX = Math.min(W - barW * 0.5 - 26, W * 0.82);
      } else {
        crossX = Math.min(W - barW * 0.5 - 20, W * 0.78);
      }

      const horizonY = H * 0.79;
      const crestY = H * 0.725;
      const crossBaseY = crestY + 6;

      const pw = postW / 2;
      const bw = barW / 2;
      const barCenterH = crossH * 0.70;
      const hb0 = barCenterH - barH / 2;
      const hb1 = barCenterH + barH / 2;

      const localVerts = [
        [-pw, 0],
        [-pw, hb0],
        [-bw, hb0],
        [-bw, hb1],
        [-pw, hb1],
        [-pw, crossH],
        [pw, crossH],
        [pw, hb1],
        [bw, hb1],
        [bw, hb0],
        [pw, hb0],
        [pw, 0],
      ];

      geom = { W, H, horizonY, crestY, crossX, crossBaseY, crossH, postW, barW, barH, localVerts };

      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      els.bgRect.setAttribute("width", W);
      els.bgRect.setAttribute("height", H);

      // Far rolling mountain ridge
      const farPath =
        `M 0 ${(H * 0.84).toFixed(1)} ` +
        `Q ${(W * 0.22).toFixed(1)} ${(H * 0.74).toFixed(1)} ${(W * 0.45).toFixed(1)} ${(H * 0.79).toFixed(1)} ` +
        `T ${(W * 0.84).toFixed(1)} ${(H * 0.76).toFixed(1)} ` +
        `Q ${(W * 0.94).toFixed(1)} ${(H * 0.75).toFixed(1)} ${W.toFixed(1)} ${(H * 0.79).toFixed(1)} ` +
        `L ${W.toFixed(1)} ${H.toFixed(1)} L 0 ${H.toFixed(1)} Z`;
      els.hillFarPath.setAttribute("d", farPath);

      // Foreground Calvary Hill peaking smoothly directly under the Cross
      const hillLeftX = Math.max(0, crossX - Math.min(W * 0.34, 380));
      const hillRightX = Math.min(W, crossX + Math.min(W * 0.22, 260));
      const nearPath =
        `M 0 ${(H * 0.90).toFixed(1)} ` +
        `Q ${(hillLeftX * 0.5).toFixed(1)} ${(H * 0.855).toFixed(1)} ${hillLeftX.toFixed(1)} ${(H * 0.875).toFixed(1)} ` +
        `C ${(hillLeftX + (crossX - hillLeftX) * 0.46).toFixed(1)} ${(H * 0.875).toFixed(1)} ${(crossX - (crossX - hillLeftX) * 0.36).toFixed(1)} ${crestY.toFixed(1)} ${crossX.toFixed(1)} ${crestY.toFixed(1)} ` +
        `C ${(crossX + (hillRightX - crossX) * 0.42).toFixed(1)} ${crestY.toFixed(1)} ${(hillRightX - (hillRightX - crossX) * 0.28).toFixed(1)} ${(H * 0.84).toFixed(1)} ${W.toFixed(1)} ${(H * 0.855).toFixed(1)} ` +
        `L ${W.toFixed(1)} ${H.toFixed(1)} L 0 ${H.toFixed(1)} Z`;

      els.hillNearPath.setAttribute("d", nearPath);
      els.hillNearClipPath.setAttribute("d", nearPath);

      // Cross silhouette & halo position
      els.crossSilhouettePath.setAttribute("d", buildCrossPath(crossX, crossBaseY, localVerts));
      els.crossHalo.setAttribute("cx", crossX.toFixed(1));
      els.crossHalo.setAttribute("cy", (crossBaseY - crossH * 0.62).toFixed(1));
      els.crossHalo.setAttribute("r", (crossH * 0.95).toFixed(1));

      // Horizon atmospheric bloom
      els.horizonGlow.setAttribute("cy", (horizonY + 20).toFixed(1));
      els.horizonGlow.setAttribute("rx", (W * 0.48).toFixed(1));
      els.horizonGlow.setAttribute("ry", (H * 0.30).toFixed(1));

      // Build stars
      els.starFieldGroup.innerHTML = "";
      starNodes.length = 0;
      for (const s of starSeeds) {
        const sx = s.rx * W;
        const sy = s.ry * H;
        let node;
        if (s.sparkle) {
          const r = s.size * 2.4;
          const rIn = s.size * 0.55;
          const d = `M ${sx} ${sy - r} Q ${sx + rIn} ${sy - rIn} ${sx + r} ${sy} Q ${sx + rIn} ${sy + rIn} ${sx} ${sy + r} Q ${sx - rIn} ${sy + rIn} ${sx - r} ${sy} Q ${sx - rIn} ${sy - rIn} ${sx} ${sy - r} Z`;
          node = createSvgEl("path", { d, fill: "#fffbeb" });
        } else {
          node = createSvgEl("circle", {
            cx: sx.toFixed(1),
            cy: sy.toFixed(1),
            r: s.size.toFixed(2),
            fill: "#f8fafc",
          });
        }
        els.starFieldGroup.appendChild(node);
        starNodes.push({ node, seed: s });
      }

      // Build soft drifting clouds
      els.cloudsGroup.innerHTML = "";
      cloudNodes.length = 0;
      for (const c of cloudSeeds) {
        const g = createSvgEl("g");
        const p = createSvgEl("path", {
          d: "M -62 12 C -62 -2 -48 -10 -34 -8 C -26 -24 -2 -28 14 -16 C 28 -22 48 -14 52 2 C 64 4 68 16 58 22 L -56 22 C -66 20 -68 14 -62 12 Z",
          fill: "#ffffff",
          opacity: "0.42",
        });
        g.appendChild(p);
        els.cloudsGroup.appendChild(g);
        cloudNodes.push({ g, path: p, seed: c });
      }

      // Build two subtle distant doves near upper-right horizon
      els.dovesGroup.innerHTML = "";
      const dx1 = crossX - Math.min(180, W * 0.16);
      const dy1 = crossBaseY - crossH * 1.15;
      els.dovesGroup.appendChild(
        createSvgEl("path", {
          d: `M ${dx1} ${dy1} Q ${dx1 + 10} ${dy1 - 9} ${dx1 + 20} ${dy1 - 1} Q ${dx1 + 30} ${dy1 - 10} ${dx1 + 40} ${dy1 - 1}`,
        })
      );
      els.dovesGroup.appendChild(
        createSvgEl("path", {
          d: `M ${dx1 + 46} ${dy1 - 24} Q ${dx1 + 54} ${dy1 - 31} ${dx1 + 61} ${dy1 - 25} Q ${dx1 + 68} ${dy1 - 32} ${dx1 + 75} ${dy1 - 25}`,
        })
      );
    }

    let paused = false;
    let accumElapsedMs = 0;
    let lastFrameTs = performance.now();
    let lastPhaseLabel = "";

    function updateSceneFrame(nowTs) {
      const dt = Math.min(nowTs - lastFrameTs, 250);
      lastFrameTs = nowTs;
      if (!paused) {
        accumElapsedMs += dt;
      }

      const nowSec = accumElapsedMs / 1000;
      const t = ((accumElapsedMs / CYCLE_MS) + INITIAL_PHASE) % 1;
      const phi = t * Math.PI * 2;
      const { W, H, horizonY, crossX, crossBaseY, crossH, localVerts } = geom;

      // 1. Sky & Hill palette interpolation
      const pal = samplePalette(t);
      els.stopTop.setAttribute("stop-color", pal.top);
      els.stopMid.setAttribute("stop-color", pal.mid);
      els.stopLow.setAttribute("stop-color", pal.low);
      els.horizonGlowColor.setAttribute("stop-color", pal.hGlow);
      els.horizonGlowColor.setAttribute("stop-opacity", pal.hAlpha.toFixed(3));
      els.hillFarPath.setAttribute("fill", pal.far);
      els.hillNearPath.setAttribute("fill", pal.near);
      els.crossSilhouettePath.setAttribute("fill", pal.cross);

      // 2. Sun & Moon orbital trajectories (both rise East/left -> apex -> set West/right)
      const arcCx = W * 0.5;
      const arcRx = W * 0.49;
      const arcRy = H * 0.62;

      const sunElev = Math.sin(phi);
      const sunX = arcCx - Math.cos(phi) * arcRx;
      const sunY = horizonY - sunElev * arcRy;
      const sunVis = smoothstep(-0.14, 0.04, sunElev);

      els.sunGroup.setAttribute("opacity", sunVis.toFixed(3));
      if (sunVis > 0.005) {
        const lowFactor = 1 - smoothstep(0.0, 0.42, Math.max(0, sunElev));
        const sunRadius = lerp(24, 33, lowFactor);
        els.sunDisc.setAttribute("cx", sunX.toFixed(1));
        els.sunDisc.setAttribute("cy", sunY.toFixed(1));
        els.sunDisc.setAttribute("r", sunRadius.toFixed(1));
        els.sunDisc.setAttribute("fill", lerpRgb([255, 251, 224], [255, 212, 130], lowFactor));

        els.sunHalo.setAttribute("cx", sunX.toFixed(1));
        els.sunHalo.setAttribute("cy", sunY.toFixed(1));
        els.sunHalo.setAttribute("r", lerp(135, 190, lowFactor).toFixed(1));
        els.sunGlowMid.setAttribute("stop-color", lerpRgb([253, 224, 130], [249, 136, 72], lowFactor));
        els.horizonGlow.setAttribute("cx", sunX.toFixed(1));
      }

      const moonElev = -Math.sin(phi);
      const moonX = arcCx + Math.cos(phi) * arcRx;
      const moonY = horizonY - moonElev * (arcRy * 0.94);
      const moonVis = smoothstep(-0.12, 0.06, moonElev);

      els.moonGroup.setAttribute("opacity", moonVis.toFixed(3));
      if (moonVis > 0.005) {
        els.moonHalo.setAttribute("cx", moonX.toFixed(1));
        els.moonHalo.setAttribute("cy", moonY.toFixed(1));
        els.moonBody.setAttribute("transform", `translate(${moonX.toFixed(1)}, ${moonY.toFixed(1)})`);
        if (sunVis <= 0.01) {
          els.horizonGlow.setAttribute("cx", moonX.toFixed(1));
        }
      }

      // 3. Twinkling Starfield during dusk/night/pre-dawn
      const nightIn = smoothstep(0.49, 0.60, t);
      const nightOut = 1 - smoothstep(0.90, 0.99, t);
      const starFieldAlpha = t >= 0.49 ? nightIn * nightOut : 0;
      els.starFieldGroup.setAttribute("opacity", starFieldAlpha.toFixed(3));
      if (starFieldAlpha > 0.01) {
        for (const item of starNodes) {
          const twinkle = 0.32 + 0.68 * (0.5 + 0.5 * Math.sin(nowSec * item.seed.speed + item.seed.phase));
          item.node.setAttribute("opacity", (item.seed.baseAlpha * twinkle).toFixed(3));
        }
      }

      // 4. Drifting Clouds & Doves
      const cloudOpacity = lerp(0.24, 0.62, smoothstep(-0.1, 0.25, sunElev));
      els.cloudsGroup.setAttribute("opacity", cloudOpacity.toFixed(3));
      for (const c of cloudNodes) {
        const cx = (((c.seed.baseX + nowSec * c.seed.speed) % 1.24) - 0.12) * W;
        const cy = c.seed.ry * H;
        c.g.setAttribute("transform", `translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) scale(${c.seed.scale})`);
        c.path.setAttribute("fill", pal.cloud);
      }

      const doveAlpha = smoothstep(-0.05, 0.15, sunElev) * 0.34;
      els.dovesGroup.setAttribute("opacity", doveAlpha.toFixed(3));
      const doveBob = Math.sin(nowSec * 1.4) * 3.5;
      els.dovesGroup.setAttribute("transform", `translate(0, ${doveBob.toFixed(2)})`);

      // 5. Physically Coherent Cross Shadow & Rim Highlight (driven by Sun by day, Moon by night)
      const useSun = sunElev >= -0.02;
      const lightX = useSun ? sunX : moonX;
      const lightY = useSun ? sunY : moonY;
      const lightElev = useSun ? sunElev : moonElev;

      const shadowAlpha = useSun
        ? smoothstep(-0.02, 0.10, sunElev) * lerp(0.32, 0.46, smoothstep(0.05, 0.75, sunElev))
        : smoothstep(0.02, 0.16, moonElev) * 0.34;

      if (shadowAlpha > 0.005) {
        const dx = crossX - lightX;
        const dy = Math.max(crossBaseY - lightY, 64);
        const leanX = clamp((dx / dy) * 0.96, -2.55, 2.55);
        const dropY = 0.25 + (1 - clamp(lightElev, 0, 1)) * 0.17;

        const pts = localVerts
          .map(([u, h]) => {
            const sx = crossX + u + h * leanX;
            const curveDrop = Math.pow(Math.abs(h * leanX) / Math.max(crossH, 1), 1.25) * 18;
            const sy = crossBaseY + h * dropY + curveDrop;
            return `${sx.toFixed(1)},${sy.toFixed(1)}`;
          })
          .join(" ");

        els.crossShadowPoly.setAttribute("points", pts);
        els.crossShadowPoly.setAttribute("opacity", shadowAlpha.toFixed(3));
        const blurAmt = lerp(4.2, 1.8, clamp(lightElev, 0, 1));
        els.shadowBlurNode.setAttribute("stdDeviation", blurAmt.toFixed(2));
      } else {
        els.crossShadowPoly.setAttribute("opacity", "0");
      }

      // Directional Cross Rim Light + Backlight Halo
      const rimShiftX = lightX < crossX ? -1.8 : 1.8;
      const rimShiftY = -0.8;
      els.crossRimPath.setAttribute(
        "d",
        buildCrossPath(crossX, crossBaseY, localVerts, rimShiftX, rimShiftY)
      );
      els.crossRimPath.setAttribute("fill", useSun ? "#fde68a" : "#bfdbfe");
      els.crossRimPath.setAttribute(
        "opacity",
        (useSun ? smoothstep(-0.02, 0.15, sunElev) * 0.42 : smoothstep(0.02, 0.2, moonElev) * 0.34).toFixed(3)
      );

      // Halo intensifies warmly when Sun passes close behind the Cross
      const distToCross = Math.hypot(lightX - crossX, lightY - (crossBaseY - crossH * 0.6));
      const proximityBoost = 1 - smoothstep(60, 420, distToCross);
      const haloOpacity = useSun
        ? smoothstep(-0.04, 0.12, sunElev) * (0.18 + proximityBoost * 0.45)
        : smoothstep(0.02, 0.2, moonElev) * (0.14 + proximityBoost * 0.22);
      els.crossHaloStop.setAttribute("stop-color", useSun ? "#fde68a" : "#93c5fd");
      els.crossHalo.setAttribute("opacity", haloOpacity.toFixed(3));

      // 6. Update subtle phase indicator chip
      let phaseIcon = "☀";
      let phaseText = "晴昼";
      if (t < 0.08 || t >= 0.94) {
        phaseIcon = "🌅";
        phaseText = "晨曦";
      } else if (t < 0.40) {
        phaseIcon = "☀";
        phaseText = "晴昼";
      } else if (t < 0.54) {
        phaseIcon = "🌇";
        phaseText = "暮光";
      } else {
        phaseIcon = "🌙";
        phaseText = "星夜";
      }
      const nextLabel = paused ? `${phaseText} · 已暂停` : phaseText;
      if (nextLabel !== lastPhaseLabel) {
        lastPhaseLabel = nextLabel;
        if (els.phaseIcon) els.phaseIcon.textContent = phaseIcon;
        if (els.phaseLabel) els.phaseLabel.textContent = nextLabel;
      }

      requestAnimationFrame(updateSceneFrame);
    }

    if (els.phaseChip) {
      els.phaseChip.addEventListener("click", () => {
        paused = !paused;
        lastPhaseLabel = "";
      });
    }

    rebuildSceneGeometry();
    window.addEventListener("resize", rebuildSceneGeometry);
    requestAnimationFrame(updateSceneFrame);
  })();

  // Init
  placeVerseBanner(false);
  syncAttendLayoutUI();
  loadPublicVerses();

  const initialKey = new URLSearchParams(window.location.search).get("key");
  if (initialKey) {
    document.getElementById("keyInput").value = initialKey.toUpperCase();
    loadCourseByKey(initialKey);
  } else {
    document.getElementById("keyInput").focus();
  }
})();
