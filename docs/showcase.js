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
    hideCheckedIn: false,
    hideOnLeave: false,
    verseIdx: 0,
    annotations: "@陆信实 家里临时有事提前请假一次\n@陈喜乐 路上堵车晚到 10 分钟，已入座",
    adviceIsAnon: true,
    members: [
      { id: 1, name: "林恩典", code: "Y01", note: "组长", statuses: ["normal"] },
      { id: 2, name: "苏平安", code: "Y02", note: "司琴", statuses: ["normal"] },
      { id: 3, name: "陈喜乐", code: "Y03", note: "招待", statuses: ["late"] },
      { id: 4, name: "周盼望", code: "Y04", note: "", statuses: ["late", "early_leave"] },
      { id: 5, name: "许温柔", code: "Y05", note: "", statuses: ["normal"] },
      { id: 6, name: "陆信实", code: "Y06", note: "", statuses: ["leave"] },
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
        hasNotes: true,
        start: "2026-12-25 09:00:00",
        end: "2026-12-25 11:00:00",
      },
      {
        id: 2,
        title: "周三晚间查经班",
        group: "慕道班",
        key: "FA8N3Q4K",
        status: "not_started",
        hasNotes: false,
        start: "2026-12-28 19:00:00",
        end: "2026-12-28 20:30:00",
      },
      {
        id: 3,
        title: "上周诗班排练",
        group: "圣咏诗班",
        key: "CH5M2W9R",
        status: "ended",
        hasNotes: true,
        start: "2026-12-18 14:00:00",
        end: "2026-12-18 16:00:00",
      },
    ],
    advices: [
      {
        id: 2,
        is_anonymous: false,
        author_name: "林恩典",
        category: "签到体验",
        content: "签到页新增隐藏已签到和已请假后，点名核对缺勤名单非常快！",
        status: "adopted",
        status_label: "已采纳",
        created_at: "2026-12-25 09:12:30",
      },
      {
        id: 1,
        is_anonymous: true,
        author_name: "",
        category: "聚会安排",
        content: "建议主日签到提前 10 分钟开放，方便早到的朋友先签入。",
        status: "pending",
        status_label: "待查看",
        created_at: "2026-12-24 20:45:10",
      },
    ],
  };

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

  function showToast(msg) {
    const el = document.getElementById("toastBox");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2500);
  }

  function nowFormatted() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function computeNextStatuses(cur, clicked) {
    const set = new Set(cur || []);
    if (clicked === "absent") return ["absent"];
    if (clicked === "normal" || clicked === "leave") {
      return set.size === 1 && set.has(clicked) ? ["absent"] : [clicked];
    }
    set.delete("normal");
    set.delete("leave");
    set.delete("absent");
    if (set.has(clicked)) set.delete(clicked);
    else set.add(clicked);
    const out = [];
    if (set.has("late")) out.push("late");
    if (set.has("early_leave")) out.push("early_leave");
    return out.length ? out : ["absent"];
  }

  function getSummary() {
    let normal = 0, lateOnly = 0, earlyOnly = 0, both = 0, leave = 0, absent = 0;
    for (const m of demoState.members) {
      const s = new Set(m.statuses);
      if (s.has("normal")) normal++;
      else if (s.has("late") && s.has("early_leave")) both++;
      else if (s.has("late")) lateOnly++;
      else if (s.has("early_leave")) earlyOnly++;
      else if (s.has("leave")) leave++;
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
      leave,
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
      { label: "请假", count: s.leave, color: "#0284c7" },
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
        <div class="pie-sub">实到 ${s.attended}/${s.total}</div>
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
    if (statuses.includes("leave")) return "avatar-leave";
    if (statuses.includes("absent")) return "avatar-absent";
    if (statuses.includes("early_leave")) return "avatar-early_leave";
    if (statuses.includes("late")) return "avatar-late";
    return "";
  }

  function renderAnnotations() {
    const inputEl = document.getElementById("demoAnnInput");
    const previewEl = document.getElementById("demoAnnPreview");
    if (inputEl && inputEl.value !== demoState.annotations) {
      inputEl.value = demoState.annotations;
    }
    const raw = demoState.annotations || "";
    if (!raw.trim()) {
      previewEl.innerHTML = `<span style="color:var(--ink-faint);">暂无批注，点击上方成员的「+ 批注」试试看</span>`;
      return;
    }
    const names = demoState.members.map((m) => m.name).sort((a, b) => b.length - a.length);
    const pattern = new RegExp(`(@?(?:${names.map(escapeRegExp).join("|")}))`, "g");
    previewEl.innerHTML = escapeHtml(raw).replace(
      pattern,
      `<mark class="mention-highlight">$1</mark>`
    );
  }

  function isCheckedIn(m) {
    return m.statuses.includes("normal") || m.statuses.includes("late") || m.statuses.includes("early_leave");
  }

  function renderMembers() {
    const grid = document.getElementById("demoMembersGrid");
    grid.classList.toggle("single", demoState.attendLayout === "single");
    const labels = { normal: "正常", late: "迟到", early_leave: "早退", leave: "请假", absent: "缺勤" };

    const visible = demoState.members.filter((m) => {
      if (demoState.hideCheckedIn && isCheckedIn(m)) return false;
      if (demoState.hideOnLeave && m.statuses.includes("leave")) return false;
      return true;
    });

    document.getElementById("demoVisibleCount").textContent =
      `显示 ${visible.length} / ${demoState.members.length} 人`;

    if (!visible.length) {
      grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:24px; color:var(--ink-muted); font-size:13px;">当前隐藏筛选下无显示成员，取消勾选即可查看全部</div>`;
      return;
    }

    grid.innerHTML = visible
      .map((m) => {
        const set = new Set(m.statuses);
        const badges = m.statuses
          .map((st) => `<span class="badge badge-${st}">${labels[st]}</span>`)
          .join(" ");
        const pill = (flag) =>
          `<button type="button" class="status-pill ${set.has(flag) ? `active-${flag}` : ""}" data-demo-mid="${m.id}" data-demo-flag="${flag}">${labels[flag]}</button>`;
        return `
        <div class="member-tile">
          <div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">
            <div class="avatar ${avatarTone(m.statuses)}">${m.name.slice(0, 1)}</div>
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:5px; flex-wrap:nowrap; min-height:22px;">
                <strong style="white-space:nowrap;">${m.name}</strong>
                <span class="mono" style="font-size:11px; color:var(--ink-muted);">${m.code}</span>
                <button type="button" class="demo-annotate-btn" data-demo-mention="${m.name}">+ 批注</button>
                <span style="display:inline-flex; gap:4px; flex-shrink:0;">${badges}</span>
              </div>
              <div style="font-size:11.5px; color:var(--ink-muted);">${m.note || "悬停空心框选，点击切换状态"}</div>
            </div>
          </div>
          <div class="status-selector">
            ${pill("normal")}
            ${pill("late")}
            ${pill("early_leave")}
            ${pill("leave")}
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

    grid.querySelectorAll("[data-demo-mention]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.demoMention;
        const prefix = demoState.annotations && !demoState.annotations.endsWith("\n") ? "\n" : "";
        demoState.annotations = `${demoState.annotations}${prefix}@${name} `;
        renderAnnotations();
        renderJsonPreview();
        const ta = document.getElementById("demoAnnInput");
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        showToast(`已将「${name}」插入课程批注并高亮`);
      });
    });
  }

  function renderAdviceFeed() {
    document.getElementById("demoAdviceCountBadge").textContent = `共 ${demoState.advices.length} 条建议`;
    document.getElementById("demoAdviceFeed").innerHTML = demoState.advices
      .map(
        (a) => `
      <div class="advice-feed-item ${a.status === "adopted" ? "adopted" : ""}">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="badge ${a.status === "adopted" ? "badge-normal" : "badge-late"}">${escapeHtml(a.status_label)}</span>
            <span class="badge badge-not_started">${escapeHtml(a.category)}</span>
            <span class="badge ${a.is_anonymous ? "badge-ended" : "badge-leave"}">${a.is_anonymous ? "匿名" : `实名：${escapeHtml(a.author_name)}`}</span>
          </div>
          <span class="mono" style="font-size:11.2px; color:var(--ink-muted);">${a.created_at}</span>
        </div>
        <div style="font-size:13.2px; color:var(--ink); line-height:1.6;">${escapeHtml(a.content)}</div>
      </div>
    `
      )
      .join("");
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
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:15px;">${c.title}</strong>
              ${c.hasNotes ? `<span class="badge badge-gold">含批注</span>` : ""}
            </div>
            <div style="font-size:12px; color:var(--ink-muted); margin-top:3px;">分组：${c.group} · <span class="key-chip" style="padding:1px 7px; font-size:11px;">${c.key}</span></div>
          </div>
          <span class="badge badge-${c.status}">${c.status === "in_progress" ? '<span class="live-dot"></span>' : ""}${statusMap[c.status]}</span>
        </div>
        <div class="mono" style="font-size:12px; color:var(--ink-secondary); background:var(--surface-subtle); padding:8px 10px; border-radius:8px; border:1px solid var(--border);">
          允许签入：${c.start} &nbsp;→&nbsp; 自动终止：${c.end}
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          ${c.status !== "in_progress" ? `<button class="btn btn-primary btn-sm" data-sim-start="${c.id}" type="button">手动允许签入</button>` : ""}
          ${c.status !== "ended" ? `<button class="btn btn-sm" data-sim-end="${c.id}" type="button">手动终止</button>` : ""}
          <button class="btn btn-gold btn-sm" data-sim-ann="${c.id}" type="button">独立批注窗口</button>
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

    grid.querySelectorAll("[data-sim-ann]").forEach((btn) => {
      btn.addEventListener("click", () => {
        showToast("实际部署后点击「批注」将弹出独立高亮查看与编辑窗口");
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
          checked_in_at: "2026-12-25T09:05:12",
        };
      }
      obj = {
        id: 1,
        title: "周日小组聚会（演示）",
        group_id: 1,
        checkin_key: "GR7K9M2P",
        checkin_start_time: "2026-12-25T09:00:00",
        auto_end_time: "2026-12-25T11:00:00",
        defaults_initialized: true,
        annotations: demoState.annotations,
        annotations_updated_at: "2026-12-25T09:14:20",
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
    } else if (file === "advices") {
      obj = {
        next_id: demoState.advices.length + 1,
        items: demoState.advices,
      };
    } else {
      obj = {
        admin_access: "localhost",
        attend_access: "lan",
        admin_token: "Admin123",
        updated_at: "2026-12-25T09:00:00",
      };
    }
    document.getElementById("demoJsonPreview").textContent = JSON.stringify(obj, null, 2);
  }

  // ==================== MINI LIVING DAY/NIGHT SKY DEMO ====================
  (function initMiniSkyDemo() {
    const svg = document.getElementById("demoSkySvg");
    if (!svg) return;
    const SVG_NS = "http://www.w3.org/2000/svg";
    let speedMult = 4; // 4x preview = 30s loop on showcase; toggleable to 1x (120s real)
    let elapsedMs = 0;
    let lastTs = performance.now();

    const starsGroup = document.getElementById("demoStarsGroup");
    const starSeeds = Array.from({ length: 34 }, (_, i) => ({
      x: 24 + ((i * 197 + 53) % 952),
      y: 12 + ((i * 89 + 19) % 104),
      r: i < 6 ? 1.8 : 1.0 + (i % 3) * 0.35,
      speed: 1.5 + (i % 5) * 0.5,
      phase: i * 0.9,
    }));
    const starNodes = starSeeds.map((s) => {
      const c = document.createElementNS(SVG_NS, "circle");
      c.setAttribute("cx", s.x);
      c.setAttribute("cy", s.y);
      c.setAttribute("r", s.r);
      c.setAttribute("fill", "#fffbeb");
      starsGroup.appendChild(c);
      return { node: c, seed: s };
    });

    const crossVerts = [
      [-3, 0], [-3, 39], [-26, 39], [-26, 45], [-3, 45], [-3, 66],
      [3, 66], [3, 45], [26, 45], [26, 39], [3, 39], [3, 0],
    ];
    const crossX = 835;
    const crossBaseY = 116;

    const frames = [
      { t: 0.00, top: [56, 74, 122], mid: [218, 140, 122], low: [250, 198, 134], far: [74, 65, 102], near: [44, 37, 64] },
      { t: 0.12, top: [72, 134, 206], mid: [168, 206, 242], low: [246, 236, 212], far: [94, 122, 156], near: [54, 74, 108] },
      { t: 0.25, top: [64, 134, 214], mid: [158, 204, 246], low: [244, 240, 226], far: [96, 128, 162], near: [54, 77, 110] },
      { t: 0.46, top: [42, 60, 114], mid: [204, 106, 102], low: [244, 158, 98], far: [64, 50, 82], near: [36, 28, 52] },
      { t: 0.60, top: [12, 20, 48], mid: [26, 38, 76], low: [52, 54, 92], far: [24, 32, 60], near: [16, 22, 42] },
      { t: 0.75, top: [8, 14, 34], mid: [18, 32, 66], low: [36, 56, 102], far: [26, 40, 72], near: [20, 32, 58] },
      { t: 0.92, top: [20, 30, 68], mid: [62, 62, 104], low: [126, 92, 118], far: [40, 42, 74], near: [24, 26, 48] },
      { t: 1.00, top: [56, 74, 122], mid: [218, 140, 122], low: [250, 198, 134], far: [74, 65, 102], near: [44, 37, 64] },
    ];

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const lerp = (a, b, f) => a + (b - a) * f;
    const lrgb = (a, b, f) => `rgb(${Math.round(lerp(a[0], b[0], f))},${Math.round(lerp(a[1], b[1], f))},${Math.round(lerp(a[2], b[2], f))})`;
    const smooth = (e0, e1, x) => {
      const u = clamp((x - e0) / (e1 - e0), 0, 1);
      return u * u * (3 - 2 * u);
    };

    const speedBtn = document.getElementById("demoSkySpeedBtn");
    speedBtn?.addEventListener("click", () => {
      speedMult = speedMult === 4 ? 1 : 4;
      speedBtn.textContent =
        speedMult === 4 ? "当前 4× 速览（真实为 2 分钟/周期）" : "当前 1× 真实速度（2 分钟/周期）";
    });

    function tick(now) {
      const dt = Math.min(now - lastTs, 200);
      lastTs = now;
      elapsedMs += dt * speedMult;
      const t = ((elapsedMs / 120000) + 0.04) % 1;
      const phi = t * Math.PI * 2;

      let i = 0;
      while (i < frames.length - 2 && t >= frames[i + 1].t) i++;
      const a = frames[i], b = frames[i + 1];
      const f = clamp((t - a.t) / Math.max(b.t - a.t, 0.001), 0, 1);

      document.getElementById("demoSkyTop").setAttribute("stop-color", lrgb(a.top, b.top, f));
      document.getElementById("demoSkyMid").setAttribute("stop-color", lrgb(a.mid, b.mid, f));
      document.getElementById("demoSkyLow").setAttribute("stop-color", lrgb(a.low, b.low, f));
      document.getElementById("demoHillFar").setAttribute("fill", lrgb(a.far, b.far, f));
      document.getElementById("demoHillNear").setAttribute("fill", lrgb(a.near, b.near, f));

      const sunElev = Math.sin(phi);
      const sunX = 500 - Math.cos(phi) * 475;
      const sunY = 148 - sunElev * 116;
      const sunVis = smooth(-0.14, 0.06, sunElev);
      document.getElementById("demoSunGroup").setAttribute("opacity", sunVis.toFixed(3));
      document.getElementById("demoSunHalo").setAttribute("cx", sunX.toFixed(1));
      document.getElementById("demoSunHalo").setAttribute("cy", sunY.toFixed(1));
      document.getElementById("demoSunDisc").setAttribute("cx", sunX.toFixed(1));
      document.getElementById("demoSunDisc").setAttribute("cy", sunY.toFixed(1));

      const moonElev = -Math.sin(phi);
      const moonX = 500 + Math.cos(phi) * 475;
      const moonY = 148 - moonElev * 110;
      const moonVis = smooth(-0.12, 0.08, moonElev);
      document.getElementById("demoMoonGroup").setAttribute("opacity", moonVis.toFixed(3));
      document.getElementById("demoMoonHalo").setAttribute("cx", moonX.toFixed(1));
      document.getElementById("demoMoonHalo").setAttribute("cy", moonY.toFixed(1));
      document.getElementById("demoMoonBody").setAttribute("transform", `translate(${moonX.toFixed(1)},${moonY.toFixed(1)})`);

      const starAlpha = t >= 0.48 ? smooth(0.48, 0.60, t) * (1 - smooth(0.90, 0.99, t)) : 0;
      starsGroup.setAttribute("opacity", starAlpha.toFixed(3));
      if (starAlpha > 0.02) {
        const sec = now / 1000;
        for (const st of starNodes) {
          st.node.setAttribute("opacity", (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(sec * st.seed.speed + st.seed.phase))).toFixed(2));
        }
      }

      const useSun = sunElev >= -0.02;
      const lx = useSun ? sunX : moonX;
      const ly = useSun ? sunY : moonY;
      const le = useSun ? sunElev : moonElev;
      const sAlpha = useSun ? smooth(-0.02, 0.1, sunElev) * 0.42 : smooth(0.02, 0.16, moonElev) * 0.30;
      const shadowPoly = document.getElementById("demoCrossShadow");
      if (sAlpha > 0.01) {
        const leanX = clamp(((crossX - lx) / Math.max(crossBaseY - ly, 36)) * 0.72, -2.2, 2.2);
        const dropY = 0.28 + (1 - clamp(le, 0, 1)) * 0.18;
        shadowPoly.setAttribute(
          "points",
          crossVerts
            .map(([u, h]) => `${(crossX + u + h * leanX).toFixed(1)},${(crossBaseY + h * dropY).toFixed(1)}`)
            .join(" ")
        );
        shadowPoly.setAttribute("opacity", sAlpha.toFixed(3));
      } else {
        shadowPoly.setAttribute("opacity", "0");
      }

      const iconEl = document.getElementById("demoSkyIcon");
      const phaseEl = document.getElementById("demoSkyPhase");
      if (t < 0.08 || t >= 0.94) {
        iconEl.textContent = "🌅";
        phaseEl.textContent = "晨曦 · 日升东方，十字架投影向右延伸";
      } else if (t < 0.40) {
        iconEl.textContent = "☀";
        phaseEl.textContent = "晴昼 · 太阳升至高空，投影收拢于山丘";
      } else if (t < 0.54) {
        iconEl.textContent = "🌇";
        phaseEl.textContent = "暮光 · 日落西垂，投影翻转拉向左侧山坡";
      } else {
        iconEl.textContent = "🌙";
        phaseEl.textContent = "星夜 · 弯月升起，星辰闪耀与月影轻落";
      }

      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  })();

  // Event bindings
  document.querySelectorAll("[data-demo-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.demoTab;
      demoState.activeTab = t;
      document.querySelectorAll("[data-demo-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("demo-pane-attend").classList.toggle("hidden", t !== "attend");
      document.getElementById("demo-pane-advice").classList.toggle("hidden", t !== "advice");
      document.getElementById("demo-pane-admin").classList.toggle("hidden", t !== "admin");
      document.getElementById("demo-pane-json").classList.toggle("hidden", t !== "json");
      const urlMap = {
        attend: "http://192.168.5.9:8000/attend?key=GR7K9M2P",
        advice: "http://192.168.5.9:8000/advice",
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

  document.getElementById("demoHideCheckedIn").addEventListener("change", (e) => {
    demoState.hideCheckedIn = e.target.checked;
    renderMembers();
  });

  document.getElementById("demoHideOnLeave").addEventListener("change", (e) => {
    demoState.hideOnLeave = e.target.checked;
    renderMembers();
  });

  document.getElementById("demoAnnInput").addEventListener("input", (e) => {
    demoState.annotations = e.target.value;
    renderAnnotations();
    renderJsonPreview();
  });

  document.querySelectorAll("[data-demo-anon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      demoState.adviceIsAnon = btn.dataset.demoAnon === "true";
      document.querySelectorAll("[data-demo-anon]").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("demoAdviceName").classList.toggle("hidden", demoState.adviceIsAnon);
    });
  });

  document.getElementById("demoAdviceSubmitBtn").addEventListener("click", () => {
    const contentEl = document.getElementById("demoAdviceContent");
    const nameEl = document.getElementById("demoAdviceName");
    const catEl = document.getElementById("demoAdviceCat");
    const content = contentEl.value.trim();
    const author = nameEl.value.trim();
    if (!demoState.adviceIsAnon && !author) {
      showToast("实名提交请填写您的姓名");
      nameEl.focus();
      return;
    }
    if (!content) {
      showToast("请先输入建议内容");
      contentEl.focus();
      return;
    }
    demoState.advices.unshift({
      id: demoState.advices.length + 1,
      is_anonymous: demoState.adviceIsAnon,
      author_name: demoState.adviceIsAnon ? "" : author,
      category: catEl.value,
      content,
      status: "pending",
      status_label: "待查看",
      created_at: nowFormatted(),
    });
    contentEl.value = "";
    nameEl.value = "";
    renderAdviceFeed();
    renderJsonPreview();
    showToast("建议已提交至演示建议箱，并同步更新 Data/advices.json");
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
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        flashButtonCopied(triggerBtn);
        showToast(successMsg);
        return true;
      } catch {
        // Fall through
      }
    }
    if (execCopyFallback(text)) {
      flashButtonCopied(triggerBtn);
      showToast(successMsg);
      return true;
    }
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
  renderAnnotations();
  renderAdviceFeed();
  renderAdminCourses();
  renderJsonPreview();
  setInterval(() => {
    demoState.verseIdx = (demoState.verseIdx + 1) % SAMPLE_VERSES.length;
    renderVerse();
  }, 7000);
})();
