/* GraceAttend Static GitHub Pages Interactive Showcase */
(() => {
  const SAMPLE_VERSES = [
    { category: "安慰", reference: "诗篇 23:1", text: "耶和华是我的牧者，我必不至缺乏。" },
    { category: "安慰", reference: "马太福音 11:28", text: "凡劳苦担重担的人，可以到我这里来，我就使你们得安息。" },
    { category: "爱心", reference: "哥林多前书 16:14", text: "凡你们所作的，都要凭爱心而作。" },
    { category: "信心", reference: "希伯来书 11:1", text: "信就是所望之事的实底，是未见之事的确据。" },
    { category: "力量", reference: "腓立比书 4:13", text: "我靠着那加给我力量的，凡事都能作。" },
    { category: "盼望", reference: "罗马书 15:13", text: "但愿使人有盼望的神，因信将诸般的喜乐平安充满你们的心。" },
  ];

  const demoState = {
    activeTab: "attend",
    attendLayout: "double",
    adminLayout: "grid",
    activeJsonFile: "course",
    verseIdx: 0,
    members: [
      { id: 1, name: "林恩典", code: "Y01", note: "组长", statuses: ["normal"] },
      { id: 2, name: "苏平安", code: "Y02", note: "司琴", statuses: ["normal"] },
      { id: 3, name: "陈喜乐", code: "Y03", note: "招待", statuses: ["late"] },
      { id: 4, name: "周盼望", code: "Y04", note: "", statuses: ["late", "early_leave"] },
      { id: 5, name: "许温柔", code: "Y05", note: "", statuses: ["normal"] },
      { id: 6, name: "陆信实", code: "Y06", note: "", statuses: ["absent"] },
      { id: 7, name: "顾良善", code: "Y07", note: "新朋友", statuses: ["early_leave"] },
      { id: 8, name: "沈忍耐", code: "Y08", note: "", statuses: ["absent"] },
    ],
    courses: [
      {
        id: 1,
        title: "周日小组聚会（演示）",
        group: "青年团契",
        key: "GR7K9M2P",
        status: "in_progress",
        start: "2026-12-20 09:00:00",
        end: "2026-12-20 11:00:00",
      },
      {
        id: 2,
        title: "周三晚间查经班",
        group: "慕道班",
        key: "FA8N3Q4K",
        status: "not_started",
        start: "2026-12-23 19:00:00",
        end: "2026-12-23 20:30:00",
      },
      {
        id: 3,
        title: "上周诗班排练",
        group: "圣咏诗班",
        key: "CH5M2W9R",
        status: "ended",
        start: "2026-12-13 14:00:00",
        end: "2026-12-13 16:00:00",
      },
    ],
  };

  function showToast(msg) {
    const el = document.getElementById("toastBox");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  function nowFormatted() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function computeNextStatuses(cur, clicked) {
    const set = new Set(cur || []);
    if (clicked === "absent") return ["absent"];
    if (clicked === "normal") return set.size === 1 && set.has("normal") ? ["absent"] : ["normal"];
    set.delete("normal");
    set.delete("absent");
    if (set.has(clicked)) set.delete(clicked);
    else set.add(clicked);
    const out = [];
    if (set.has("late")) out.push("late");
    if (set.has("early_leave")) out.push("early_leave");
    return out.length ? out : ["absent"];
  }

  function getSummary() {
    let normal = 0, lateOnly = 0, earlyOnly = 0, both = 0, absent = 0;
    for (const m of demoState.members) {
      const s = new Set(m.statuses);
      if (s.has("normal")) normal++;
      else if (s.has("late") && s.has("early_leave")) both++;
      else if (s.has("late")) lateOnly++;
      else if (s.has("early_leave")) earlyOnly++;
      else absent++;
    }
    const total = demoState.members.length;
    const attended = normal + lateOnly + earlyOnly + both;
    return {
      total,
      attended,
      rate: total ? Math.round((attended / total) * 100) : 0,
      normal,
      lateOnly,
      earlyOnly,
      both,
      absent,
    };
  }

  function renderVerse() {
    const v = SAMPLE_VERSES[demoState.verseIdx % SAMPLE_VERSES.length];
    document.getElementById("demoVerseText").textContent = v.text;
    document.getElementById("demoVerseCat").textContent = v.category;
    document.getElementById("demoVerseRef").textContent = `—— ${v.reference}`;
  }

  function renderPieAndLegend() {
    const s = getSummary();
    const slices = [
      { label: "正常", count: s.normal, color: "#059669" },
      { label: "仅迟到", count: s.lateOnly, color: "#d97706" },
      { label: "仅早退", count: s.earlyOnly, color: "#7c3aed" },
      { label: "迟到+早退", count: s.both, color: "#a21caf" },
      { label: "缺勤", count: s.absent, color: "#e11d48" },
    ];

    const r = 50;
    const c = 2 * Math.PI * r;
    let acc = 0;
    const circles = slices
      .filter((x) => x.count > 0)
      .map((x) => {
        const len = (x.count / s.total) * c;
        const off = -acc;
        acc += len;
        return `<circle class="pie-slice" cx="71" cy="71" r="${r}" stroke="${x.color}" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"></circle>`;
      })
      .join("");

    document.getElementById("demoPieWrap").innerHTML = `
      <svg class="pie-svg" viewBox="0 0 142 142">
        <circle class="pie-track" cx="71" cy="71" r="${r}"></circle>
        ${circles}
      </svg>
      <div class="pie-center">
        <div class="pie-rate">${s.rate}%</div>
        <div class="pie-sub">出勤 ${s.attended}/${s.total}</div>
      </div>
    `;

    document.getElementById("demoLegendGrid").innerHTML = slices
      .map((x) => {
        const pct = s.total ? Math.round((x.count / s.total) * 100) : 0;
        return `
        <div class="legend-item">
          <span style="display:inline-flex; align-items:center; gap:6px;">
            <span class="legend-dot" style="background:${x.color};"></span>
            ${x.label}
          </span>
          <strong class="mono">${x.count} <span style="color:var(--ink-faint); font-weight:500;">${pct}%</span></strong>
        </div>
      `;
      })
      .join("");
  }

  function avatarTone(statuses) {
    if (statuses.includes("normal")) return "avatar-normal";
    if (statuses.includes("absent")) return "avatar-absent";
    if (statuses.includes("early_leave")) return "avatar-early_leave";
    if (statuses.includes("late")) return "avatar-late";
    return "";
  }

  function renderMembers() {
    const grid = document.getElementById("demoMembersGrid");
    grid.classList.toggle("single", demoState.attendLayout === "single");
    const labels = { normal: "正常", late: "迟到", early_leave: "早退", absent: "缺勤" };

    grid.innerHTML = demoState.members
      .map((m) => {
        const set = new Set(m.statuses);
        const badges = m.statuses
          .map((st) => `<span class="badge badge-${st}">${labels[st]}</span>`)
          .join(" ");
        const pill = (flag) =>
          `<button type="button" class="status-pill ${set.has(flag) ? `active-${flag}` : ""}" data-demo-mid="${m.id}" data-demo-flag="${flag}">${labels[flag]}</button>`;
        return `
        <div class="member-tile">
          <div style="display:flex; align-items:center; gap:10px;">
            <div class="avatar ${avatarTone(m.statuses)}">${m.name.slice(0, 1)}</div>
            <div>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <strong>${m.name}</strong>
                <span class="mono" style="font-size:11.5px; color:var(--ink-muted);">${m.code}</span>
                ${badges}
              </div>
              <div style="font-size:11.5px; color:var(--ink-muted);">${m.note || "点击右侧切换签到状态"}</div>
            </div>
          </div>
          <div class="status-selector">
            ${pill("normal")}
            ${pill("late")}
            ${pill("early_leave")}
            ${pill("absent")}
          </div>
        </div>
      `;
      })
      .join("");

    grid.querySelectorAll("[data-demo-mid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mid = Number(btn.dataset.demoMid);
        const flag = btn.dataset.demoFlag;
        const target = demoState.members.find((x) => x.id === mid);
        if (!target) return;
        target.statuses = computeNextStatuses(target.statuses, flag);
        renderPieAndLegend();
        renderMembers();
        renderJsonPreview();
      });
    });
  }

  function renderAdminCourses() {
    const grid = document.getElementById("demoCoursesGrid");
    grid.classList.toggle("list", demoState.adminLayout === "list");
    const statusMap = { not_started: "未开始", in_progress: "进行中", ended: "已结束" };

    const cLive = demoState.courses.filter((c) => c.status === "in_progress").length;
    const cWait = demoState.courses.filter((c) => c.status === "not_started").length;
    const cEnd = demoState.courses.filter((c) => c.status === "ended").length;
    document.getElementById("demoAdminCounts").textContent =
      `全部 ${demoState.courses.length} · 进行中 ${cLive} · 未开始 ${cWait} · 已结束 ${cEnd}`;

    grid.innerHTML = demoState.courses
      .map(
        (c) => `
      <div class="demo-course-card">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
          <div>
            <strong style="font-size:15px;">${c.title}</strong>
            <div style="font-size:12px; color:var(--ink-muted); margin-top:2px;">分组：${c.group} · <span class="key-chip" style="padding:1px 7px; font-size:11px;">${c.key}</span></div>
          </div>
          <span class="badge badge-${c.status}">${c.status === "in_progress" ? '<span class="live-dot"></span>' : ""}${statusMap[c.status]}</span>
        </div>
        <div class="mono" style="font-size:12px; color:var(--ink-secondary); background:var(--surface-subtle); padding:8px 10px; border-radius:8px; border:1px solid var(--border);">
          允许签入：${c.start} &nbsp;→&nbsp; 自动终止：${c.end}
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${c.status !== "in_progress" ? `<button class="btn btn-primary btn-sm" data-sim-start="${c.id}" type="button">手动允许签入</button>` : ""}
          ${c.status !== "ended" ? `<button class="btn btn-sm" data-sim-end="${c.id}" type="button">手动终止</button>` : ""}
        </div>
      </div>
    `
      )
      .join("");

    grid.querySelectorAll("[data-sim-start]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const c = demoState.courses.find((x) => x.id === Number(btn.dataset.simStart));
        if (!c) return;
        c.status = "in_progress";
        c.start = nowFormatted();
        renderAdminCourses();
        showToast(`「${c.title}」已手动允许签入，签入时间已同步更新`);
      });
    });

    grid.querySelectorAll("[data-sim-end]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const c = demoState.courses.find((x) => x.id === Number(btn.dataset.simEnd));
        if (!c) return;
        c.status = "ended";
        c.end = nowFormatted();
        renderAdminCourses();
        showToast(`「${c.title}」已手动终止，终止时间已同步更新`);
      });
    });
  }

  function renderJsonPreview() {
    const file = demoState.activeJsonFile;
    let obj;
    if (file === "course") {
      const records = {};
      for (const m of demoState.members) {
        records[String(m.id)] = {
          member_id: m.id,
          statuses: m.statuses,
          updated_by: m.statuses[0] === "absent" ? "system" : "attend",
          checked_in_at: "2026-12-20T09:05:12",
        };
      }
      obj = {
        id: 1,
        title: "周日小组聚会（演示）",
        group_id: 1,
        checkin_key: "GR7K9M2P",
        checkin_start_time: "2026-12-20T09:00:00",
        auto_end_time: "2026-12-20T11:00:00",
        defaults_initialized: true,
        attendance_records: records,
      };
    } else if (file === "group") {
      obj = {
        id: 1,
        name: "青年团契",
        description: "周日小组示例名单",
        members: demoState.members.map((m) => ({
          id: m.id,
          group_id: 1,
          name: m.name,
          member_code: m.code,
          note: m.note,
        })),
      };
    } else {
      obj = {
        admin_access: "localhost",
        attend_access: "lan",
        updated_at: "2026-12-20T09:00:00",
      };
    }
    document.getElementById("demoJsonPreview").textContent = JSON.stringify(obj, null, 2);
  }

  // Event bindings
  document.querySelectorAll("[data-demo-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.demoTab;
      demoState.activeTab = t;
      document.querySelectorAll("[data-demo-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("demo-pane-attend").classList.toggle("hidden", t !== "attend");
      document.getElementById("demo-pane-admin").classList.toggle("hidden", t !== "admin");
      document.getElementById("demo-pane-json").classList.toggle("hidden", t !== "json");
      const urlMap = {
        attend: "http://192.168.5.9:8000/attend?key=GR7K9M2P",
        admin: "http://127.0.0.1:8000/admin",
        json: "Data/courses/course_1.json (UTF-8 Plain JSON)",
      };
      document.getElementById("demoUrlBar").textContent = urlMap[t];
      if (t === "json") renderJsonPreview();
    });
  });

  document.querySelectorAll("[data-json-file]").forEach((btn) => {
    btn.addEventListener("click", () => {
      demoState.activeJsonFile = btn.dataset.jsonFile;
      document.querySelectorAll("[data-json-file]").forEach((b) => b.classList.toggle("active", b === btn));
      renderJsonPreview();
    });
  });

  document.getElementById("demoLayoutToggleBtn").addEventListener("click", () => {
    demoState.attendLayout = demoState.attendLayout === "double" ? "single" : "double";
    renderMembers();
  });

  document.getElementById("demoResetAbsentBtn").addEventListener("click", () => {
    demoState.members.forEach((m) => (m.statuses = ["absent"]));
    renderPieAndLegend();
    renderMembers();
    renderJsonPreview();
    showToast("演示名单已全部归位缺勤");
  });

  document.getElementById("demoAdminLayoutBtn").addEventListener("click", () => {
    demoState.adminLayout = demoState.adminLayout === "grid" ? "list" : "grid";
    renderAdminCourses();
  });

  document.getElementById("demoVersePrev").addEventListener("click", () => {
    demoState.verseIdx = (demoState.verseIdx - 1 + SAMPLE_VERSES.length) % SAMPLE_VERSES.length;
    renderVerse();
  });

  document.getElementById("demoVerseNext").addEventListener("click", () => {
    demoState.verseIdx = (demoState.verseIdx + 1) % SAMPLE_VERSES.length;
    renderVerse();
  });

  function execCopyFallback(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  function flashButtonCopied(btn) {
    if (!btn) return;
    if (!btn.dataset.origHtml) {
      btn.dataset.origHtml = btn.innerHTML;
    }
    btn.textContent = "✓ 已复制";
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    }, 1800);
  }

  function selectElementText(el) {
    if (!el) return;
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      // ignore selection error
    }
  }

  async function copyTextSafe(text, successMsg, triggerBtn = null, fallbackSelectEl = null) {
    // 1. Try modern Clipboard API in secure context first
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        flashButtonCopied(triggerBtn);
        showToast(successMsg);
        return true;
      } catch {
        // Fall through to synchronous execCommand fallback
      }
    }

    // 2. Fallback via hidden textarea + execCommand
    if (execCopyFallback(text)) {
      flashButtonCopied(triggerBtn);
      showToast(successMsg);
      return true;
    }

    // 3. Honest fallback if browser / embedded webview blocks clipboard writes
    if (fallbackSelectEl) {
      fallbackSelectEl.scrollIntoView({ behavior: "smooth", block: "center" });
      selectElementText(fallbackSelectEl);
    }
    showToast("当前浏览器拦截了自动复制，已为你选中内容，请按 Ctrl+C 复制");
    return false;
  }

  const copyHeroCmdBtn = document.getElementById("copyHeroCmdBtn");
  copyHeroCmdBtn?.addEventListener("click", () => {
    const cmd = "git clone https://github.com/sueenthear/GraceAttend.git && cd GraceAttend && uv sync && uv run graceattend";
    copyTextSafe(cmd, "已复制一键启动命令", copyHeroCmdBtn);
  });

  function handleCopyAgentPrompt(btn) {
    const promptEl = document.getElementById("agentDeployPromptText");
    if (!promptEl) return;
    copyTextSafe(
      promptEl.textContent.trim(),
      "已复制 Agent 一键部署提示词，直接粘贴给 AI 助手即可",
      btn,
      promptEl
    );
  }

  const copyAgentPromptBtn = document.getElementById("copyAgentPromptBtn");
  const copyAgentPromptHeroBtn = document.getElementById("copyAgentPromptHeroBtn");
  copyAgentPromptBtn?.addEventListener("click", () => handleCopyAgentPrompt(copyAgentPromptBtn));
  copyAgentPromptHeroBtn?.addEventListener("click", () => handleCopyAgentPrompt(copyAgentPromptHeroBtn));

  // Init
  renderVerse();
  renderPieAndLegend();
  renderMembers();
  renderAdminCourses();
  renderJsonPreview();
  setInterval(() => {
    demoState.verseIdx = (demoState.verseIdx + 1) % SAMPLE_VERSES.length;
    renderVerse();
  }, 7000);
})();
