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
    layout: loadSavedAttendLayout(),
    busyMembers: new Set(),
    pollTimer: null,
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
    const pAbsent = ((s.absent_marked_count || 0) / total) * 100;
    return `
      <div class="progress-bar">
        <div class="progress-seg progress-seg-normal" style="width:${pNormal}%"></div>
        <div class="progress-seg progress-seg-late" style="width:${pLate}%"></div>
        <div class="progress-seg progress-seg-early" style="width:${pEarly}%"></div>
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
    if (clickedFlag === "normal") {
      if (set.size === 1 && set.has("normal")) return ["absent"];
      return ["normal"];
    }
    set.delete("normal");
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
        const label = { normal: "正常", late: "迟到", early_leave: "早退", absent: "缺勤" }[s] || s;
        return `<span class="badge badge-${s}">${label}</span>`;
      })
      .join(" ");
  }

  function showKeyGate() {
    state.currentKey = "";
    state.courseData = null;
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    document.getElementById("keyGateSection").classList.remove("hidden");
    document.getElementById("attendWorkspace").classList.add("hidden");
    document.getElementById("headerCourseActions").classList.add("hidden");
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
      document.getElementById("headerKeyBadge").textContent = data.checkin_key;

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
      banner.innerHTML = `<span>本课程签到已于 ${formatDateTime(d.auto_end_time)} 终止，当前仅支持查看签到结果。</span>`;
    } else {
      banner.className = "banner hidden";
      banner.innerHTML = "";
    }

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
      {
        key: "late_early",
        label: "迟到+早退",
        count: s.late_and_early_leave_count || 0,
        color: "#a21caf",
      },
      { key: "absent", label: "缺勤", count: s.absent_marked_count || 0, color: "#e11d48" },
    ];
    if ((s.unmarked_count || 0) > 0) {
      slices.push({
        key: "unmarked",
        label: "未开始/未签",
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
        <div class="pie-sub">出勤 ${attended}/${total}</div>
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
      if (state.filter === "unmarked") return !m.marked;
      if (state.filter === "normal") return m.statuses.includes("normal");
      if (state.filter === "late") return m.statuses.includes("late");
      if (state.filter === "early_leave") return m.statuses.includes("early_leave");
      if (state.filter === "absent") return m.statuses.includes("absent");
      return true;
    });

    const listEl = document.getElementById("memberList");
    const emptyEl = document.getElementById("memberListEmpty");
    syncAttendLayoutUI();

    if (!filtered.length) {
      listEl.innerHTML = "";
      emptyEl.textContent = d.members.length ? "没有符合筛选条件的成员" : "该分组暂无成员";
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
                <span class="member-name">${escapeHtml(m.name)}</span>
                ${m.member_code ? `<span class="mono" style="font-size:12px; color:var(--ink-muted);">${escapeHtml(m.member_code)}</span>` : ""}
                ${renderStatusBadges(m)}
              </div>
              <div class="member-sub">
                ${m.member_note ? escapeHtml(m.member_note) : (m.marked ? "已记录签到" : "点击右侧状态签到")}${timeStr}
              </div>
            </div>
          </div>

          <div class="status-selector">
            ${pill("normal", "正常")}
            ${pill("late", "迟到")}
            ${pill("early_leave", "早退")}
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

    // Retrigger subtle slide-fade transition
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
