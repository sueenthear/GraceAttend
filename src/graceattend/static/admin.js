/* GraceAttend Admin SPA Logic */
(() => {
  const STORAGE_LAN_IP_KEY = "graceattend_selected_lan_ip";
  const STORAGE_COURSE_LAYOUT_KEY = "graceattend_course_layout";

  function loadSavedCourseLayout() {
    try {
      const v = localStorage.getItem(STORAGE_COURSE_LAYOUT_KEY);
      return v === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  }

  const state = {
    authenticated: false,
    booted: false,
    activeTab: "courses",
    courseLayout: loadSavedCourseLayout(),
    courseAutoRefresh: true,
    autoRefreshCountdown: 10,
    overviewGroupId: "",
    overviewTimePreset: "all",
    overviewStartTime: "",
    overviewEndTime: "",
    overviewDetailDim: "course", // "course" | "group" | "member"
    overviewDetailSort: "time_desc",
    overviewCourseStatus: "",
    overviewExpandedMembers: new Set(),
    overviewData: null,
    settingsData: null,
    storageData: null,
    updateData: null,
    versesData: null,
    versesPage: 1,
    versesPageSize: 20,
    activeSettingsPane: "connection",
    storageCategoryFilter: "",
    jsonPreviewText: "",
    lanInterfaces: [],
    selectedLanIp: "",
    lanBaseAttendUrl: `${window.location.origin}/attend`,
    lanBaseAdviceUrl: `${window.location.origin}/advice`,
    groups: [],
    selectedGroupId: null,
    selectedGroupDetail: null,
    selectedMemberIds: new Set(),
    courseFilterStatus: "",
    courses: [],
    courseCounts: { all: 0, not_started: 0, in_progress: 0, ended: 0 },
    attendanceCourseId: null,
    attendanceDetail: null,
    standaloneAnnCourseId: null,
    standaloneAnnDetail: null,
    standaloneAnnDirty: false,
    advices: [],
    adviceCounts: { all: 0, pending: 0, reviewed: 0, adopted: 0 },
    adviceFilterStatus: "",
    adviceFilterAnonymous: "",
  };

  function showAuthOverlay(errorMsg = "") {
    state.authenticated = false;
    document.getElementById("adminAuthOverlay").classList.remove("hidden");
    document.getElementById("adminLogoutBtn").classList.add("hidden");
    const errEl = document.getElementById("adminLoginError");
    if (errorMsg) {
      errEl.textContent = errorMsg;
      errEl.classList.remove("hidden");
    } else {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }
    setTimeout(() => {
      const inp = document.getElementById("adminTokenLoginInput");
      if (inp) inp.focus();
    }, 30);
  }

  function hideAuthOverlay() {
    state.authenticated = true;
    document.getElementById("adminAuthOverlay").classList.add("hidden");
    document.getElementById("adminLogoutBtn").classList.remove("hidden");
    document.getElementById("adminLoginError").classList.add("hidden");
  }

  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function api(url, options = {}) {
    const opts = {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    };
    if (opts.body && typeof opts.body !== "string") {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.startsWith("/api/auth/")) {
      showAuthOverlay(data.detail || "登录会话已过期或 Token 已变更，请重新输入管理员 Token");
      throw new Error(data.detail || "请先通过管理员 Token 鉴权");
    }
    if (!res.ok) {
      const msg = Array.isArray(data.detail)
        ? data.detail.map((d) => d.msg).join("; ")
        : data.detail || `请求失败 (${res.status})`;
      throw new Error(msg);
    }
    return data;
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

  function toDatetimeLocalValue(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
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
      <div class="progress-bar" title="正常 ${s.normal_count} · 迟到 ${s.late_total_count} · 早退 ${s.early_leave_total_count} · 请假 ${s.leave_count || 0} · 缺勤 ${s.absent_marked_count} · 未签 ${s.unmarked_count}">
        <div class="progress-seg progress-seg-normal" style="width:${pNormal}%"></div>
        <div class="progress-seg progress-seg-late" style="width:${pLate}%"></div>
        <div class="progress-seg progress-seg-early" style="width:${pEarly}%"></div>
        <div class="progress-seg progress-seg-leave" style="width:${pLeave}%"></div>
        <div class="progress-seg progress-seg-absent" style="width:${pAbsent}%"></div>
      </div>
    `;
  }

  async function copyText(text, label = "内容") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}：${text}`, "success");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(`已复制${label}：${text}`, "success");
    }
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function computeNextStatuses(currentStatuses, clickedFlag, defaultToAbsent = false) {
    const set = new Set(currentStatuses || []);
    if (clickedFlag === "absent") {
      if (defaultToAbsent) return ["absent"];
      if (set.size === 1 && set.has("absent")) return [];
      return ["absent"];
    }
    if (clickedFlag === "normal" || clickedFlag === "leave") {
      if (set.size === 1 && set.has(clickedFlag)) return defaultToAbsent ? ["absent"] : [];
      return [clickedFlag];
    }
    set.delete("normal");
    set.delete("leave");
    set.delete("absent");
    if (set.has(clickedFlag)) set.delete(clickedFlag);
    else set.add(clickedFlag);
    const ordered = [];
    if (set.has("late")) ordered.push("late");
    if (set.has("early_leave")) ordered.push("early_leave");
    if (ordered.length === 0 && defaultToAbsent) return ["absent"];
    return ordered;
  }

  function renderStatusBadges(entry) {
    if (!entry.marked || !entry.statuses.length) {
      return `<span class="badge badge-unmarked">未签到</span>`;
    }
    return entry.statuses
      .map((s) => {
        const label = { normal: "正常", late: "迟到", early_leave: "早退", leave: "请假", absent: "缺勤" }[s] || s;
        return `<span class="badge badge-${s}">${label}</span>`;
      })
      .join(" ");
  }

  function escapeRegExp(str) {
    return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlightAnnotationsHtml(text, names = []) {
    const raw = String(text || "");
    if (!raw.trim()) {
      return `<span style="color:var(--ink-faint); font-style:italic;">暂无批注内容</span>`;
    }
    const uniqueNames = Array.from(new Set(names.map((n) => String(n || "").trim()).filter(Boolean)))
      .sort((a, b) => b.length - a.length);
    if (!uniqueNames.length) {
      return escapeHtml(raw);
    }
    const tokens = [];
    for (const name of uniqueNames) {
      tokens.push(`@${escapeRegExp(name)}`);
      tokens.push(escapeRegExp(name));
    }
    const re = new RegExp(`(${tokens.join("|")})`, "g");
    const parts = raw.split(re);
    const nameSet = new Set(uniqueNames);
    return parts
      .map((part) => {
        if (!part) return "";
        const stripped = part.startsWith("@") ? part.slice(1) : part;
        if (nameSet.has(stripped)) {
          return `<span class="mention-highlight">${escapeHtml(part)}</span>`;
        }
        return escapeHtml(part);
      })
      .join("");
  }

  function setLanDropdownOpen(open) {
    const switcher = document.getElementById("lanSwitcher");
    const menu = document.getElementById("lanDropdownMenu");
    const toggle = document.getElementById("lanDropdownToggle");
    switcher.classList.toggle("open", open);
    menu.classList.toggle("hidden", !open);
    toggle.setAttribute("aria-expanded", String(open));
  }

  function applySelectedLanInterface(iface, persist = true) {
    state.selectedLanIp = iface.ip;
    state.lanBaseAttendUrl = iface.url;
    state.lanBaseAdviceUrl = iface.url.replace(/\/attend\/?$/, "/advice");
    document.getElementById("lanAdapterTag").textContent = iface.name || "局域网";
    document.getElementById("lanUrlText").textContent = iface.url;
    const advUrlEl = document.getElementById("adviceLanUrlText");
    if (advUrlEl) advUrlEl.textContent = state.lanBaseAdviceUrl;
    if (persist) {
      try {
        localStorage.setItem(STORAGE_LAN_IP_KEY, iface.ip);
      } catch {
        // ignore storage errors
      }
    }
    renderLanDropdownOptions();
    renderCourses();
  }

  function renderLanDropdownOptions() {
    const listEl = document.getElementById("lanOptionsList");
    const titleEl = document.getElementById("lanDropdownTitle");
    const items = state.lanInterfaces;
    titleEl.textContent = `切换局域网 IP（共 ${items.length} 个）`;

    listEl.innerHTML = items
      .map((item) => {
        const isActive = item.ip === state.selectedLanIp;
        return `
        <button type="button" class="lan-option ${isActive ? "active" : ""}" data-select-lan-ip="${escapeHtml(item.ip)}">
          <div>
            <div class="lan-option-name">
              <span>${escapeHtml(item.name)}</span>
              ${item.is_recommended ? `<span class="badge badge-normal" style="font-size:10.5px; padding:1px 6px;">推荐</span>` : ""}
            </div>
            <div class="lan-option-url">${escapeHtml(item.url)}</div>
          </div>
          ${
            isActive
              ? `<svg class="icon" style="color:var(--accent);" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>`
              : `<span style="font-size:11.5px; color:var(--ink-faint);">选择</span>`
          }
        </button>
      `;
      })
      .join("");

    listEl.querySelectorAll("[data-select-lan-ip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const picked = state.lanInterfaces.find((x) => x.ip === btn.dataset.selectLanIp);
        if (!picked) return;
        applySelectedLanInterface(picked, true);
        setLanDropdownOpen(false);
        showToast(`已切换局域网地址为：${picked.name} (${picked.ip})`, "success");
      });
    });
  }

  async function loadSystemInfo(silent = true) {
    try {
      const info = await api("/api/system/info");
      const interfaces =
        info.lan_interfaces && info.lan_interfaces.length > 0
          ? info.lan_interfaces
          : (info.attend_urls || [`${window.location.origin}/attend`]).map((url, idx) => ({
              ip: url,
              name: idx === 0 ? "局域网" : `接口 ${idx + 1}`,
              url,
              is_recommended: idx === 0,
            }));

      state.lanInterfaces = interfaces;

      let savedIp = "";
      try {
        savedIp = localStorage.getItem(STORAGE_LAN_IP_KEY) || "";
      } catch {
        savedIp = "";
      }

      const preferred =
        interfaces.find((x) => x.ip === state.selectedLanIp) ||
        interfaces.find((x) => x.ip === savedIp) ||
        interfaces[0];

      applySelectedLanInterface(preferred, false);
      if (info.settings) {
        updateTopbarSecurityBadge(info.settings);
      }
      if (!silent) {
        showToast(`已刷新本机网卡，共发现 ${interfaces.length} 个可用 IP`, "success");
      }
    } catch {
      document.getElementById("lanUrlText").textContent = state.lanBaseAttendUrl;
    }
  }

  function startClock() {
    const update = () => {
      document.getElementById("serverClock").textContent = formatDateTime(toDatetimeLocalValue(new Date()));
    };
    update();
    setInterval(update, 1000);
  }

  document.querySelectorAll(".nav-tab[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      if (!tab) return;
      state.activeTab = tab;
      document
        .querySelectorAll(".nav-tab[data-tab]")
        .forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
      document.getElementById("tab-overview").classList.toggle("hidden", tab !== "overview");
      document.getElementById("tab-courses").classList.toggle("hidden", tab !== "courses");
      document.getElementById("tab-groups").classList.toggle("hidden", tab !== "groups");
      document.getElementById("tab-advices").classList.toggle("hidden", tab !== "advices");
      document.getElementById("tab-settings").classList.toggle("hidden", tab !== "settings");
      state.autoRefreshCountdown = 10;
      updateAutoRefreshPill();
      if (tab === "overview") loadOverview();
      if (tab === "courses") loadCourses();
      if (tab === "groups") loadGroups();
      if (tab === "advices") loadAdvices();
      if (tab === "settings") loadSettingsAndStorage();
    });
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.classList.add("hidden");
    });
  });

  document.getElementById("copyLanUrlBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    copyText(state.lanBaseAttendUrl, "局域网签到地址");
  });

  document.getElementById("lanDropdownToggle").addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = document.getElementById("lanSwitcher").classList.contains("open");
    setLanDropdownOpen(!isOpen);
  });

  document.getElementById("refreshLanIpsBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    loadSystemInfo(false);
  });

  function closeAllCourseMenus() {
    document.querySelectorAll(".more-menu-dropdown:not(.hidden)").forEach((el) => {
      el.classList.add("hidden");
    });
    document.querySelectorAll(".course-row.menu-open, .course-card.menu-open").forEach((el) => {
      el.classList.remove("menu-open");
    });
  }

  document.addEventListener("click", (e) => {
    const switcher = document.getElementById("lanSwitcher");
    if (switcher && !switcher.contains(e.target)) {
      setLanDropdownOpen(false);
    }
    if (!e.target.closest(".more-menu-wrap")) {
      closeAllCourseMenus();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllCourseMenus();
      setLanDropdownOpen(false);
    }
  });

  // ==================== GROUPS & MEMBERS ====================
  async function loadGroups() {
    const search = document.getElementById("groupSearchInput").value.trim();
    const qs = search ? `?search=${encodeURIComponent(search)}` : "";
    try {
      state.groups = await api(`/api/groups${qs}`);
      renderGroupsList();
      if (state.selectedGroupId) {
        const stillExists = state.groups.some((g) => g.id === state.selectedGroupId);
        if (stillExists) {
          await loadGroupDetail(state.selectedGroupId);
        } else {
          state.selectedGroupId = null;
          state.selectedGroupDetail = null;
          renderSelectedGroup();
        }
      } else if (state.groups.length > 0 && state.activeTab === "groups") {
        await loadGroupDetail(state.groups[0].id);
      } else {
        renderSelectedGroup();
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderGroupsList() {
    const listEl = document.getElementById("groupsList");
    const emptyEl = document.getElementById("groupsEmpty");
    if (!state.groups.length) {
      listEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");
    listEl.innerHTML = state.groups
      .map(
        (g) => `
      <div class="group-item ${g.id === state.selectedGroupId ? "active" : ""}" data-group-id="${g.id}">
        <div class="group-item-head">
          <span class="group-item-name">${escapeHtml(g.name)}</span>
          <span class="badge badge-unmarked tabular">${g.member_count} 人</span>
        </div>
        ${g.description ? `<div class="group-item-desc">${escapeHtml(g.description)}</div>` : ""}
        <div class="group-item-meta">
          <span>关联课程 · ${g.course_count}</span>
          <span class="mono" style="font-size:11px;">ID #${g.id}</span>
        </div>
      </div>
    `
      )
      .join("");

    listEl.querySelectorAll(".group-item").forEach((el) => {
      el.addEventListener("click", () => loadGroupDetail(Number(el.dataset.groupId)));
    });
  }

  async function loadGroupDetail(groupId) {
    state.selectedGroupId = groupId;
    state.selectedMemberIds.clear();
    renderGroupsList();
    try {
      state.selectedGroupDetail = await api(`/api/groups/${groupId}`);
      renderSelectedGroup();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderSelectedGroup() {
    const g = state.selectedGroupDetail;
    const titleEl = document.getElementById("selectedGroupTitle");
    const descEl = document.getElementById("selectedGroupDesc");
    const tbody = document.getElementById("membersTableBody");
    const emptyEl = document.getElementById("membersEmpty");
    const searchInput = document.getElementById("memberSearchInput");
    const selectAll = document.getElementById("selectAllMembers");

    const actionIds = [
      "editSelectedGroupBtn",
      "deleteSelectedGroupBtn",
      "batchImportMembersBtn",
      "newMemberBtn",
    ];

    if (!g) {
      titleEl.textContent = "请选择一个分组";
      descEl.textContent = "选择左侧分组后可管理成员或批量导入";
      actionIds.forEach((id) => (document.getElementById(id).disabled = true));
      searchInput.disabled = true;
      tbody.innerHTML = "";
      emptyEl.textContent = "请先选择或创建分组";
      emptyEl.classList.remove("hidden");
      updateBatchDeleteButton();
      return;
    }

    titleEl.textContent = `${g.name}（${g.members.length} 人）`;
    descEl.textContent = g.description || "暂无分组描述";
    actionIds.forEach((id) => (document.getElementById(id).disabled = false));
    searchInput.disabled = false;

    const kw = searchInput.value.trim().toLowerCase();
    const filtered = g.members.filter(
      (m) =>
        !kw ||
        m.name.toLowerCase().includes(kw) ||
        m.member_code.toLowerCase().includes(kw) ||
        m.note.toLowerCase().includes(kw)
    );

    if (!filtered.length) {
      tbody.innerHTML = "";
      emptyEl.textContent = g.members.length ? "没有匹配的成员" : "该分组暂无成员，点击「+ 添加成员」或「批量导入」";
      emptyEl.classList.remove("hidden");
      selectAll.checked = false;
      updateBatchDeleteButton();
      return;
    }

    emptyEl.classList.add("hidden");
    tbody.innerHTML = filtered
      .map(
        (m) => `
      <tr>
        <td><input type="checkbox" class="member-checkbox" data-member-id="${m.id}" ${state.selectedMemberIds.has(m.id) ? "checked" : ""} /></td>
        <td>
          <div class="member-cell">
            <div class="avatar">${escapeHtml(avatarInitial(m.name))}</div>
            <strong>${escapeHtml(m.name)}</strong>
          </div>
        </td>
        <td class="mono" style="color:var(--ink-secondary);">${escapeHtml(m.member_code || "-")}</td>
        <td style="color:var(--ink-muted);">${escapeHtml(m.note || "-")}</td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-sm" data-edit-member="${m.id}" type="button">编辑</button>
            <button class="btn btn-danger btn-sm" data-delete-member="${m.id}" type="button">删除</button>
          </div>
        </td>
      </tr>
    `
      )
      .join("");

    tbody.querySelectorAll(".member-checkbox").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = Number(cb.dataset.memberId);
        if (cb.checked) state.selectedMemberIds.add(id);
        else state.selectedMemberIds.delete(id);
        updateBatchDeleteButton();
      });
    });

    tbody.querySelectorAll("[data-edit-member]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = g.members.find((x) => x.id === Number(btn.dataset.editMember));
        if (!m) return;
        document.getElementById("memberModalTitle").textContent = "编辑成员";
        document.getElementById("memberFormId").value = m.id;
        document.getElementById("memberNameInput").value = m.name;
        document.getElementById("memberCodeInput").value = m.member_code;
        document.getElementById("memberNoteInput").value = m.note;
        openModal("memberModal");
      });
    });

    tbody.querySelectorAll("[data-delete-member]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.deleteMember);
        const m = g.members.find((x) => x.id === id);
        if (!confirm(`确定删除成员「${m?.name || id}」？`)) return;
        try {
          await api(`/api/groups/${g.id}/members/${id}`, { method: "DELETE" });
          showToast("已删除成员", "success");
          await loadGroups();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    selectAll.checked = filtered.length > 0 && filtered.every((m) => state.selectedMemberIds.has(m.id));
    updateBatchDeleteButton();
  }

  function updateBatchDeleteButton() {
    const count = state.selectedMemberIds.size;
    const btn = document.getElementById("batchDeleteMembersBtn");
    document.getElementById("selectedMemberCount").textContent = count;
    btn.classList.toggle("hidden", count === 0);
  }

  document.getElementById("selectAllMembers").addEventListener("change", (e) => {
    document.querySelectorAll(".member-checkbox").forEach((cb) => {
      cb.checked = e.target.checked;
      const id = Number(cb.dataset.memberId);
      if (e.target.checked) state.selectedMemberIds.add(id);
      else state.selectedMemberIds.delete(id);
    });
    updateBatchDeleteButton();
  });

  document.getElementById("groupSearchInput").addEventListener("input", () => loadGroups());
  document.getElementById("memberSearchInput").addEventListener("input", () => renderSelectedGroup());

  document.getElementById("newGroupBtn").addEventListener("click", () => {
    document.getElementById("groupModalTitle").textContent = "新建分组";
    document.getElementById("groupFormId").value = "";
    document.getElementById("groupNameInput").value = "";
    document.getElementById("groupDescInput").value = "";
    openModal("groupModal");
  });

  document.getElementById("editSelectedGroupBtn").addEventListener("click", () => {
    const g = state.selectedGroupDetail;
    if (!g) return;
    document.getElementById("groupModalTitle").textContent = "编辑分组";
    document.getElementById("groupFormId").value = g.id;
    document.getElementById("groupNameInput").value = g.name;
    document.getElementById("groupDescInput").value = g.description;
    openModal("groupModal");
  });

  document.getElementById("deleteSelectedGroupBtn").addEventListener("click", async () => {
    const g = state.selectedGroupDetail;
    if (!g) return;
    let force = false;
    if (g.course_count > 0) {
      if (!confirm(`分组「${g.name}」下有 ${g.course_count} 个关联课程，删除将同时清除关联课程与签到记录，确认继续？`)) {
        return;
      }
      force = true;
    } else if (!confirm(`确定删除分组「${g.name}」及其所有成员？`)) {
      return;
    }
    try {
      await api(`/api/groups/${g.id}?force=${force}`, { method: "DELETE" });
      showToast("分组已删除", "success");
      state.selectedGroupId = null;
      state.selectedGroupDetail = null;
      await loadGroups();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("groupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("groupFormId").value;
    const payload = {
      name: document.getElementById("groupNameInput").value,
      description: document.getElementById("groupDescInput").value,
    };
    try {
      if (id) {
        await api(`/api/groups/${id}`, { method: "PUT", body: payload });
        showToast("分组已更新", "success");
      } else {
        const created = await api("/api/groups", { method: "POST", body: payload });
        state.selectedGroupId = created.id;
        showToast("分组创建成功", "success");
      }
      closeModal("groupModal");
      await loadGroups();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("newMemberBtn").addEventListener("click", () => {
    document.getElementById("memberModalTitle").textContent = "添加成员";
    document.getElementById("memberFormId").value = "";
    document.getElementById("memberNameInput").value = "";
    document.getElementById("memberCodeInput").value = "";
    document.getElementById("memberNoteInput").value = "";
    openModal("memberModal");
  });

  document.getElementById("memberForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.selectedGroupId) return;
    const memberId = document.getElementById("memberFormId").value;
    const payload = {
      name: document.getElementById("memberNameInput").value,
      member_code: document.getElementById("memberCodeInput").value,
      note: document.getElementById("memberNoteInput").value,
    };
    try {
      if (memberId) {
        await api(`/api/groups/${state.selectedGroupId}/members/${memberId}`, {
          method: "PUT",
          body: payload,
        });
        showToast("成员信息已更新", "success");
      } else {
        await api(`/api/groups/${state.selectedGroupId}/members`, {
          method: "POST",
          body: payload,
        });
        showToast("成员已添加", "success");
      }
      closeModal("memberModal");
      await loadGroups();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("batchImportMembersBtn").addEventListener("click", () => {
    document.getElementById("batchMemberTextarea").value = "";
    openModal("batchMemberModal");
  });

  document.getElementById("batchMemberForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.selectedGroupId) return;
    const raw = document.getElementById("batchMemberTextarea").value;
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) {
      showToast("请输入至少一行成员信息", "error");
      return;
    }
    const members = lines.map((line) => {
      const parts = line.split(/[,\t，]+/).map((p) => p.trim());
      if (parts.length === 1 && /\s+/.test(line)) {
        const sp = line.split(/\s+/);
        return { name: sp[0], member_code: sp[1] || "", note: sp.slice(2).join(" ") };
      }
      return { name: parts[0], member_code: parts[1] || "", note: parts.slice(2).join(" ") };
    });

    try {
      const res = await api(`/api/groups/${state.selectedGroupId}/members/batch`, {
        method: "POST",
        body: { members, on_duplicate: "skip" },
      });
      showToast(`批量导入完成：新增 ${res.created_count} 人，跳过重复 ${res.skipped_count} 人`, "success");
      closeModal("batchMemberModal");
      await loadGroups();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("batchDeleteMembersBtn").addEventListener("click", async () => {
    if (!state.selectedGroupId || !state.selectedMemberIds.size) return;
    if (!confirm(`确定批量删除选中的 ${state.selectedMemberIds.size} 名成员？`)) return;
    try {
      const res = await api(`/api/groups/${state.selectedGroupId}/members/batch-delete`, {
        method: "POST",
        body: { member_ids: Array.from(state.selectedMemberIds) },
      });
      showToast(`已删除 ${res.deleted_count} 名成员`, "success");
      state.selectedMemberIds.clear();
      await loadGroups();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // ==================== COURSES ====================
  async function loadCourses() {
    const params = new URLSearchParams();
    if (state.courseFilterStatus) params.set("status", state.courseFilterStatus);
    const kw = document.getElementById("courseSearchInput").value.trim();
    if (kw) params.set("search", kw);

    try {
      const data = await api(`/api/courses?${params.toString()}`);
      state.courses = data.items;
      state.courseCounts = data.counts;
      renderCourseCounts();
      renderCourses();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderCourseCounts() {
    const c = state.courseCounts;
    for (const k of ["all", "not_started", "in_progress", "ended"]) {
      const val = c[k] ?? 0;
      const el = document.getElementById(`count-${k}`);
      if (el) el.textContent = val;
      const kpi = document.getElementById(`kpi-${k}`);
      if (kpi) kpi.textContent = val;
    }
  }

  function syncCourseLayoutUI() {
    document.querySelectorAll("[data-course-layout]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.courseLayout === state.courseLayout);
    });
    const container = document.getElementById("coursesContainer");
    if (container) {
      container.className = state.courseLayout === "list" ? "course-list" : "course-grid";
    }
  }

  function renderCourses() {
    const container = document.getElementById("coursesContainer");
    const emptyEl = document.getElementById("coursesEmpty");
    syncCourseLayoutUI();

    if (!state.courses.length) {
      container.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    const isList = state.courseLayout === "list";

    container.innerHTML = state.courses
      .map((c) => {
        const s = c.attendance_summary;
        const shareUrl = `${state.lanBaseAttendUrl}?key=${encodeURIComponent(c.checkin_key)}`;
        const liveDot = c.status === "in_progress" ? `<span class="live-dot"></span>` : "";
        const hasNotes = Boolean((c.annotations || "").trim());
        const noteBadge = hasNotes
          ? `<button type="button" class="badge note-badge-btn" data-open-ann="${c.id}" title="在独立窗口中查看或编辑本节课程批注">含批注</button>`
          : "";

        const noteButton = `
          <button class="btn btn-sm note-btn-pill ${hasNotes ? "has-notes" : ""}" data-open-ann="${c.id}" type="button" title="${hasNotes ? "查看/编辑本节课程批注（已有内容）" : "为本节课程添加批注"}">
            ${hasNotes ? `<span class="note-dot"></span>` : ""}批注
          </button>
        `;

        const moreMenuList = `
          <div class="more-menu-wrap">
            <button class="btn btn-sm more-menu-btn" data-more-toggle="${c.id}" type="button" aria-haspopup="true" aria-expanded="false" title="更多操作">
              <svg class="icon icon-sm" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" fill="currentColor"></circle><circle cx="12" cy="12" r="1.6" fill="currentColor"></circle><circle cx="19" cy="12" r="1.6" fill="currentColor"></circle></svg>
            </button>
            <div class="more-menu-dropdown hidden" data-more-menu="${c.id}" role="menu">
              ${
                c.status !== "in_progress"
                  ? `<button class="more-menu-item item-success" data-manual-start="${c.id}" type="button">手动允许签入</button>`
                  : `<button class="more-menu-item" data-manual-start="${c.id}" type="button">重置签入时间</button>`
              }
              ${
                c.status !== "ended"
                  ? `<button class="more-menu-item item-danger" data-manual-end="${c.id}" type="button">手动终止签到</button>`
                  : ""
              }
              <div class="more-menu-divider"></div>
              <button class="more-menu-item" data-open-ann="${c.id}" type="button">查看 / 编辑批注</button>
              <button class="more-menu-item" data-copy-key="${escapeHtml(c.checkin_key)}" type="button">复制签到 Key</button>
              <button class="more-menu-item" data-copy-url="${escapeHtml(shareUrl)}" type="button">复制签到链接</button>
              <div class="more-menu-divider"></div>
              <button class="more-menu-item" data-edit-course="${c.id}" type="button">编辑课程</button>
              <button class="more-menu-item item-danger" data-delete-course="${c.id}" type="button">删除课程</button>
            </div>
          </div>
        `;

        if (isList) {
          return `
          <article class="course-row status-${c.status}">
            <div class="course-row-main">
              <div class="course-row-title-line">
                <span class="course-row-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</span>
                <span class="badge badge-${c.status}" style="flex-shrink:0;">${liveDot}${escapeHtml(c.status_label)}</span>
                ${noteBadge}
              </div>
              <div class="course-meta">
                <span class="badge badge-unmarked">${escapeHtml(c.group_name)}</span>
                ${c.description ? `<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(c.description)}</span>` : ""}
              </div>
            </div>

            <div class="course-row-key">
              <span class="key-chip">${escapeHtml(c.checkin_key)}</span>
              <button class="btn icon-btn-sm" data-copy-key="${escapeHtml(c.checkin_key)}" type="button" title="复制签到 Key">
                <svg class="icon icon-sm" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
              </button>
              <button class="btn icon-btn-sm" data-copy-url="${escapeHtml(shareUrl)}" type="button" title="复制局域网签到链接">
                <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
              </button>
            </div>

            <div class="course-row-time">
              <div><span style="color:var(--ink-faint);">起</span> ${formatDateTime(c.checkin_start_time)}</div>
              <div><span style="color:var(--ink-faint);">止</span> ${formatDateTime(c.auto_end_time)}</div>
            </div>

            <div class="course-row-stats">
              ${renderProgressBar(s)}
              <div class="row-stats-nums" title="正常 ${s.normal_count} · 迟到 ${s.late_total_count} · 早退 ${s.early_leave_total_count} · 请假 ${s.leave_count || 0} · 缺勤 ${s.absent_marked_count}">
                <span style="color:var(--normal);">正常 ${s.normal_count}</span>
                <span style="color:var(--late);">迟到 ${s.late_total_count}</span>
                <span style="color:var(--early);">早退 ${s.early_leave_total_count}</span>
                <span style="color:var(--leave);">请假 ${s.leave_count || 0}</span>
                <span style="color:var(--absent);">缺勤 ${s.absent_marked_count}</span>
              </div>
            </div>

            <div class="course-row-actions">
              <button class="btn btn-accent btn-sm" data-view-att="${c.id}" type="button">签到详情</button>
              ${noteButton}
              ${moreMenuList}
            </div>
          </article>
        `;
        }

        const primaryCardBtn =
          c.status !== "in_progress"
            ? `<button class="btn btn-success btn-sm" data-manual-start="${c.id}" type="button">允许签入</button>`
            : `<button class="btn btn-danger-solid btn-sm" data-manual-end="${c.id}" type="button">手动终止</button>`;

        return `
        <article class="course-card status-${c.status}">
          <div class="course-card-top">
            <div style="min-width:0;">
              <h3 class="course-title">${escapeHtml(c.title)}</h3>
              <div class="course-meta">
                <span class="badge badge-unmarked">${escapeHtml(c.group_name)}</span>
                ${noteBadge}
                ${c.description ? `<span>${escapeHtml(c.description)}</span>` : ""}
              </div>
            </div>
            <span class="badge badge-${c.status}" style="flex-shrink:0;">${liveDot}${escapeHtml(c.status_label)}</span>
          </div>

          <div class="key-ticket">
            <div style="display:flex; align-items:center; gap:8px;">
              <span style="font-size:11.5px; font-weight:600; color:var(--ink-muted);">签到 KEY</span>
              <span class="key-chip">${escapeHtml(c.checkin_key)}</span>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-sm" data-copy-key="${escapeHtml(c.checkin_key)}" type="button">复制 Key</button>
              <button class="btn btn-sm" data-copy-url="${escapeHtml(shareUrl)}" type="button">复制链接</button>
            </div>
          </div>

          <div class="time-box">
            <div>
              <div class="time-box-label">允许签入时间</div>
              <div class="time-box-val">${formatDateTime(c.checkin_start_time)}</div>
            </div>
            <div class="time-arrow">→</div>
            <div>
              <div class="time-box-label">自动终止时间</div>
              <div class="time-box-val">${formatDateTime(c.auto_end_time)}</div>
            </div>
          </div>

          <div style="display:flex; flex-direction:column; gap:8px;">
            ${renderProgressBar(s)}
            <div class="mini-summary tabular">
              <span class="badge badge-unmarked">共 ${s.total_members} 人</span>
              <span class="badge badge-normal">正常 ${s.normal_count}</span>
              <span class="badge badge-late">迟到 ${s.late_total_count}</span>
              <span class="badge badge-early_leave">早退 ${s.early_leave_total_count}</span>
              <span class="badge badge-leave">请假 ${s.leave_count || 0}</span>
              <span class="badge badge-absent">缺勤 ${s.absent_marked_count}</span>
              ${s.unmarked_count > 0 ? `<span class="badge badge-unmarked">未签 ${s.unmarked_count}</span>` : ""}
            </div>
          </div>

          <div class="course-actions">
            ${primaryCardBtn}
            <button class="btn btn-accent btn-sm" data-view-att="${c.id}" type="button">签到详情</button>
            ${noteButton}
            <div style="margin-left:auto;">${moreMenuList}</div>
          </div>
        </article>
      `;
      })
      .join("");

    container.querySelectorAll("[data-more-toggle]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const cid = btn.dataset.moreToggle;
        const menu = container.querySelector(`[data-more-menu="${cid}"]`);
        const host = btn.closest(".course-row, .course-card");
        const wasOpen = menu && !menu.classList.contains("hidden");
        closeAllCourseMenus();
        if (menu && !wasOpen) {
          menu.classList.remove("hidden");
          if (host) host.classList.add("menu-open");
        }
      });
    });

    container.querySelectorAll("[data-copy-key]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        copyText(btn.dataset.copyKey, "签到 Key");
      });
    });
    container.querySelectorAll("[data-copy-url]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        copyText(btn.dataset.copyUrl, "局域网签到链接");
      });
    });
    container.querySelectorAll("[data-manual-start]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        handleManualStart(Number(btn.dataset.manualStart));
      });
    });
    container.querySelectorAll("[data-manual-end]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        handleManualEnd(Number(btn.dataset.manualEnd));
      });
    });
    container.querySelectorAll("[data-view-att]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        openAttendanceModal(Number(btn.dataset.viewAtt));
      });
    });
    container.querySelectorAll("[data-open-ann]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        openCourseAnnotationsModal(Number(btn.dataset.openAnn));
      });
    });
    container.querySelectorAll("[data-edit-course]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        openEditCourseModal(Number(btn.dataset.editCourse));
      });
    });
    container.querySelectorAll("[data-delete-course]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllCourseMenus();
        handleDeleteCourse(Number(btn.dataset.deleteCourse));
      });
    });
  }

  async function handleManualStart(courseId) {
    try {
      const updated = await api(`/api/courses/${courseId}/start`, { method: "POST", body: {} });
      showToast(
        `已手动允许签入，允许签入时间已更新为 ${formatDateTime(updated.checkin_start_time)}`,
        "success"
      );
      await loadCourses();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handleManualEnd(courseId) {
    if (!confirm("确认立即手动终止该课程的签到？自动终止时间将更新为当前时间。")) return;
    try {
      const updated = await api(`/api/courses/${courseId}/end`, { method: "POST" });
      showToast(
        `已手动终止签到，终止时间已更新为 ${formatDateTime(updated.auto_end_time)}`,
        "success"
      );
      await loadCourses();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handleDeleteCourse(courseId) {
    const c = state.courses.find((x) => x.id === courseId);
    if (!confirm(`确定删除课程「${c?.title || courseId}」及其所有签到记录？`)) return;
    try {
      await api(`/api/courses/${courseId}`, { method: "DELETE" });
      showToast("课程已删除", "success");
      await loadCourses();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function populateGroupSelect(selectedId = null) {
    const groups = await api("/api/groups");
    state.groups = groups;
    const select = document.getElementById("courseGroupSelect");
    if (!groups.length) {
      select.innerHTML = `<option value="">请先创建分组</option>`;
      return false;
    }
    select.innerHTML = groups
      .map(
        (g) =>
          `<option value="${g.id}" ${g.id === selectedId ? "selected" : ""}>${escapeHtml(g.name)} (${g.member_count}人)</option>`
      )
      .join("");
    return true;
  }

  function applyQuickCourseTime(preset) {
    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);
    if (preset === "now-30") end.setMinutes(end.getMinutes() + 30);
    else if (preset === "now-60") end.setMinutes(end.getMinutes() + 60);
    else if (preset === "now-120") end.setMinutes(end.getMinutes() + 120);
    else if (preset === "plus10-60") {
      start.setMinutes(start.getMinutes() + 10);
      end.setMinutes(end.getMinutes() + 70);
    }
    document.getElementById("courseStartInput").value = toDatetimeLocalValue(start);
    document.getElementById("courseEndInput").value = toDatetimeLocalValue(end);
  }

  document.querySelectorAll("[data-quick-time]").forEach((btn) => {
    btn.addEventListener("click", () => applyQuickCourseTime(btn.dataset.quickTime));
  });

  document.getElementById("newCourseBtn").addEventListener("click", async () => {
    const hasGroups = await populateGroupSelect();
    if (!hasGroups) {
      showToast("请先在「分组管理」中创建至少一个分组", "error");
      return;
    }
    document.getElementById("courseModalTitle").textContent = "新建课程";
    document.getElementById("courseFormId").value = "";
    document.getElementById("courseTitleInput").value = "";
    document.getElementById("courseDescInput").value = "";
    applyQuickCourseTime("now-60");
    openModal("courseModal");
  });

  async function openEditCourseModal(courseId) {
    const c = state.courses.find((x) => x.id === courseId);
    if (!c) return;
    await populateGroupSelect(c.group_id);
    document.getElementById("courseModalTitle").textContent = `编辑课程 · Key ${c.checkin_key}`;
    document.getElementById("courseFormId").value = c.id;
    document.getElementById("courseTitleInput").value = c.title;
    document.getElementById("courseDescInput").value = c.description;
    document.getElementById("courseStartInput").value = c.checkin_start_time.slice(0, 19);
    document.getElementById("courseEndInput").value = c.auto_end_time.slice(0, 19);
    openModal("courseModal");
  }

  document.getElementById("courseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("courseFormId").value;
    const payload = {
      title: document.getElementById("courseTitleInput").value,
      group_id: Number(document.getElementById("courseGroupSelect").value),
      checkin_start_time: document.getElementById("courseStartInput").value,
      auto_end_time: document.getElementById("courseEndInput").value,
      description: document.getElementById("courseDescInput").value,
    };
    try {
      if (id) {
        await api(`/api/courses/${id}`, { method: "PUT", body: payload });
        showToast("课程已更新", "success");
      } else {
        const created = await api("/api/courses", { method: "POST", body: payload });
        showToast(`课程创建成功！签到 Key：${created.checkin_key}`, "success");
      }
      closeModal("courseModal");
      await loadCourses();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.querySelectorAll("#courseStatusFilters .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.courseFilterStatus = btn.dataset.status;
      document
        .querySelectorAll("#courseStatusFilters .filter-pill")
        .forEach((b) => b.classList.toggle("active", b === btn));
      loadCourses();
    });
  });

  document.getElementById("courseSearchInput").addEventListener("input", () => loadCourses());
  document.getElementById("refreshCoursesBtn").addEventListener("click", () => {
    state.autoRefreshCountdown = 10;
    updateAutoRefreshPill();
    loadCourses();
  });

  document.querySelectorAll("[data-course-layout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.courseLayout = btn.dataset.courseLayout === "list" ? "list" : "grid";
      try {
        localStorage.setItem(STORAGE_COURSE_LAYOUT_KEY, state.courseLayout);
      } catch {
        // ignore storage errors
      }
      renderCourses();
    });
  });

  syncCourseLayoutUI();

  // ==================== ATTENDANCE DETAIL MODAL ====================
  async function openAttendanceModal(courseId) {
    state.attendanceCourseId = courseId;
    document.getElementById("attSearchInput").value = "";
    openModal("attendanceModal");
    await refreshAttendanceDetail();
  }

  async function refreshAttendanceDetail() {
    if (!state.attendanceCourseId) return;
    try {
      state.attendanceDetail = await api(`/api/courses/${state.attendanceCourseId}/attendance`);
      renderAttendanceDetail();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderAttendanceDetail() {
    const d = state.attendanceDetail;
    if (!d) return;
    const c = d.course;
    const s = c.attendance_summary;

    document.getElementById("attModalTitle").textContent = `${c.title} · 签到详情`;
    document.getElementById("attModalSubtitle").textContent =
      `分组：${c.group_name} · Key：${c.checkin_key} · 状态：${c.status_label} · ${formatDateTime(c.checkin_start_time)} → ${formatDateTime(c.auto_end_time)}`;

    const openAnnBtn = document.getElementById("attOpenAnnotationsBtn");
    if (openAnnBtn) {
      const hasNotes = Boolean((c.annotations || "").trim());
      openAnnBtn.classList.toggle("has-notes", hasNotes);
      openAnnBtn.innerHTML = `
        <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
        ${hasNotes ? '<span class="note-dot"></span>课程批注' : "课程批注"}
      `;
    }

    document.getElementById("attSummaryGrid").innerHTML = `
      <div class="stat-box"><div class="stat-label">总人数</div><div class="stat-value">${s.total_members}</div></div>
      <div class="stat-box"><div class="stat-label">正常</div><div class="stat-value" style="color:var(--normal);">${s.normal_count}</div></div>
      <div class="stat-box"><div class="stat-label">迟到(含共选)</div><div class="stat-value" style="color:var(--late);">${s.late_total_count}</div></div>
      <div class="stat-box"><div class="stat-label">早退(含共选)</div><div class="stat-value" style="color:var(--early);">${s.early_leave_total_count}</div></div>
      <div class="stat-box"><div class="stat-label">请假</div><div class="stat-value" style="color:var(--leave);">${s.leave_count || 0}</div></div>
      <div class="stat-box"><div class="stat-label">已标缺勤</div><div class="stat-value" style="color:var(--absent);">${s.absent_marked_count}</div></div>
      <div class="stat-box"><div class="stat-label">未签到</div><div class="stat-value" style="color:var(--ink-muted);">${s.unmarked_count}</div></div>
    `;
    document.getElementById("attProgressWrap").innerHTML = renderProgressBar(s);

    const kw = document.getElementById("attSearchInput").value.trim().toLowerCase();
    const entries = d.entries.filter(
      (e) => !kw || e.name.toLowerCase().includes(kw) || e.member_code.toLowerCase().includes(kw)
    );

    const tbody = document.getElementById("attTableBody");
    if (!entries.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-state">暂无匹配成员</td></tr>`;
      return;
    }

    tbody.innerHTML = entries
      .map((entry) => {
        const set = new Set(entry.statuses);
        const pill = (flag, label) =>
          `<button type="button" class="status-pill ${set.has(flag) ? `active-${flag}` : ""}" data-att-member="${entry.member_id}" data-att-flag="${flag}">${label}</button>`;
        return `
        <tr>
          <td>
            <div class="member-cell">
              <div class="avatar ${avatarToneClass(entry.statuses)}">${escapeHtml(avatarInitial(entry.name))}</div>
              <strong>${escapeHtml(entry.name)}</strong>
              <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 7px; font-size:11.2px; color:var(--gold-deep);" data-att-mention="${escapeHtml(entry.name)}" title="在独立批注窗口中插入该成员姓名">+ 批注</button>
            </div>
          </td>
          <td class="mono" style="color:var(--ink-secondary);">${escapeHtml(entry.member_code || "-")}</td>
          <td>${renderStatusBadges(entry)}</td>
          <td class="mono" style="font-size:12px; color:var(--ink-muted);">${formatDateTime(entry.checked_in_at)}</td>
          <td>
            <div class="status-selector">
              ${pill("normal", "正常")}
              ${pill("late", "迟到")}
              ${pill("early_leave", "早退")}
              ${pill("leave", "请假")}
              ${pill("absent", "缺勤")}
            </div>
          </td>
        </tr>
      `;
      })
      .join("");

    tbody.querySelectorAll("[data-att-mention]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openCourseAnnotationsModal(c.id, btn.dataset.attMention);
      });
    });

    tbody.querySelectorAll("[data-att-member]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const memberId = Number(btn.dataset.attMember);
        const flag = btn.dataset.attFlag;
        const entry = d.entries.find((e) => e.member_id === memberId);
        if (!entry) return;
        const nextStatuses = computeNextStatuses(
          entry.statuses,
          flag,
          c.status !== "not_started"
        );
        try {
          if (nextStatuses.length === 0) {
            state.attendanceDetail = await api(
              `/api/courses/${c.id}/attendance/${memberId}`,
              { method: "DELETE" }
            );
          } else {
            state.attendanceDetail = await api(
              `/api/courses/${c.id}/attendance/${memberId}`,
              { method: "PUT", body: { statuses: nextStatuses, note: entry.note || "" } }
            );
          }
          renderAttendanceDetail();
          loadCourses();
          if (state.activeTab === "overview") loadOverview(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  document.getElementById("attOpenAnnotationsBtn").addEventListener("click", () => {
    if (state.attendanceCourseId) {
      openCourseAnnotationsModal(state.attendanceCourseId);
    }
  });

  document.getElementById("attSearchInput").addEventListener("input", () => renderAttendanceDetail());
  document.getElementById("attRefreshBtn").addEventListener("click", () => refreshAttendanceDetail());

  // ==================== STANDALONE COURSE ANNOTATIONS MODAL ====================
  async function openCourseAnnotationsModal(courseId, prefillMemberName = "") {
    state.standaloneAnnCourseId = courseId;
    state.standaloneAnnDirty = false;
    openModal("courseAnnotationsModal");
    await refreshStandaloneAnnotations(true);
    if (prefillMemberName) {
      insertMemberIntoStandaloneAnn(prefillMemberName);
    }
  }

  async function refreshStandaloneAnnotations(forceSync = false) {
    if (!state.standaloneAnnCourseId) return;
    try {
      state.standaloneAnnDetail = await api(`/api/courses/${state.standaloneAnnCourseId}/attendance`);
      renderStandaloneAnnotations(forceSync);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderStandaloneAnnPreview() {
    const d = state.standaloneAnnDetail;
    const inputEl = document.getElementById("standaloneAnnInput");
    const previewEl = document.getElementById("standaloneAnnPreview");
    if (!inputEl || !previewEl) return;
    const names = d ? (d.entries || []).map((e) => e.name) : [];
    previewEl.innerHTML = highlightAnnotationsHtml(inputEl.value, names);
  }

  function insertMemberIntoStandaloneAnn(memberName) {
    const input = document.getElementById("standaloneAnnInput");
    if (!input) return;
    const prefix = input.value && !input.value.endsWith("\n") && !input.value.endsWith(" ") ? "\n" : "";
    input.value = `${input.value}${prefix}@${memberName} `;
    state.standaloneAnnDirty = true;
    renderStandaloneAnnPreview();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function renderStandaloneAnnotations(forceSync = false) {
    const d = state.standaloneAnnDetail;
    if (!d) return;
    const c = d.course;

    document.getElementById("standaloneAnnTitle").textContent = `${c.title} · 课程批注`;
    document.getElementById("standaloneAnnSubtitle").textContent =
      `分组：${c.group_name} · Key：${c.checkin_key} · 状态：${c.status_label}`;
    document.getElementById("standaloneAnnUpdatedAt").textContent = c.annotations_updated_at
      ? `最后更新：${formatDateTime(c.annotations_updated_at)}`
      : (c.annotations || "").trim()
      ? "已记录批注"
      : "暂无批注";

    const inputEl = document.getElementById("standaloneAnnInput");
    if (inputEl && (forceSync || !state.standaloneAnnDirty)) {
      inputEl.value = c.annotations || "";
      state.standaloneAnnDirty = false;
    }

    const chipsEl = document.getElementById("standaloneAnnMemberChips");
    if (chipsEl) {
      const entries = d.entries || [];
      chipsEl.innerHTML = entries.length
        ? entries
            .map(
              (e) =>
                `<button type="button" class="ann-member-chip" data-standalone-mention="${escapeHtml(e.name)}">+ ${escapeHtml(e.name)}</button>`
            )
            .join("")
        : `<span style="font-size:12px; color:var(--ink-faint);">该分组暂无成员</span>`;

      chipsEl.querySelectorAll("[data-standalone-mention]").forEach((btn) => {
        btn.addEventListener("click", () => {
          insertMemberIntoStandaloneAnn(btn.dataset.standaloneMention);
        });
      });
    }

    renderStandaloneAnnPreview();
  }

  async function saveStandaloneAnnotations() {
    if (!state.standaloneAnnCourseId) return;
    const btn = document.getElementById("saveStandaloneAnnBtn");
    const content = document.getElementById("standaloneAnnInput").value;
    btn.disabled = true;
    btn.textContent = "保存中...";
    try {
      const res = await api(`/api/courses/${state.standaloneAnnCourseId}/annotations`, {
        method: "PUT",
        body: { annotations: content },
      });
      if (state.standaloneAnnDetail?.course) {
        state.standaloneAnnDetail.course.annotations = res.annotations;
        state.standaloneAnnDetail.course.annotations_updated_at = res.annotations_updated_at;
      }
      if (state.attendanceDetail?.course && state.attendanceCourseId === state.standaloneAnnCourseId) {
        state.attendanceDetail.course.annotations = res.annotations;
        state.attendanceDetail.course.annotations_updated_at = res.annotations_updated_at;
        renderAttendanceDetail();
      }
      state.standaloneAnnDirty = false;
      renderStandaloneAnnotations(true);
      loadCourses();
      if (state.activeTab === "overview") loadOverview(true);
      showToast("课程批注已保存", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "保存批注";
    }
  }

  document.getElementById("standaloneAnnInput").addEventListener("input", () => {
    state.standaloneAnnDirty = true;
    renderStandaloneAnnPreview();
  });
  document.getElementById("standaloneAnnInput").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key.toLowerCase() === "s")) {
      e.preventDefault();
      saveStandaloneAnnotations();
    }
  });
  document.getElementById("saveStandaloneAnnBtn").addEventListener("click", () => saveStandaloneAnnotations());
  document.getElementById("refreshStandaloneAnnBtn").addEventListener("click", () => refreshStandaloneAnnotations(true));

  document.getElementById("attMarkUnmarkedAbsentBtn").addEventListener("click", async () => {
    if (!state.attendanceCourseId) return;
    if (!confirm("确定将当前课程中所有「未签到」成员批量标记为「缺勤」？")) return;
    try {
      state.attendanceDetail = await api(
        `/api/courses/${state.attendanceCourseId}/attendance/batch`,
        { method: "POST", body: { records: [], mark_unmarked_absent: true } }
      );
      showToast("已将未签到成员批量标记为缺勤", "success");
      renderAttendanceDetail();
      loadCourses();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("attExportCsvBtn").addEventListener("click", () => {
    const d = state.attendanceDetail;
    if (!d) return;
    const header = ["姓名", "编号", "签到状态", "签到时间", "备注"];
    const rows = d.entries.map((e) => [
      e.name,
      e.member_code,
      e.marked ? e.status_labels.join("+") : "未签到",
      e.checked_in_at ? formatDateTime(e.checked_in_at) : "",
      e.note || "",
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${d.course.title}_${d.course.checkin_key}_attendance.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // ==================== OVERVIEW DASHBOARD ====================
  const OV_SORT_OPTIONS = {
    course: [
      { value: "time_desc", label: "按开课时间（新 → 旧）" },
      { value: "time_asc", label: "按开课时间（旧 → 新）" },
      { value: "rate_asc", label: "按出勤率（低 → 高）" },
      { value: "rate_desc", label: "按出勤率（高 → 低）" },
      { value: "absent_desc", label: "按缺勤人数（高 → 低）" },
    ],
    group: [
      { value: "rate_desc", label: "按出勤率（高 → 低）" },
      { value: "rate_asc", label: "按出勤率（低 → 高）" },
      { value: "absent_desc", label: "按缺勤人次（高 → 低）" },
      { value: "courses_desc", label: "按课程数（多 → 少）" },
      { value: "members_desc", label: "按成员数（多 → 少）" },
    ],
    member: [
      { value: "absent_desc", label: "按缺勤次数（高 → 低）" },
      { value: "leave_desc", label: "按请假次数（高 → 低）" },
      { value: "late_desc", label: "按迟到次数（高 → 低）" },
      { value: "early_desc", label: "按早退次数（高 → 低）" },
      { value: "rate_asc", label: "按出勤率（低 → 高）" },
      { value: "rate_desc", label: "按出勤率（高 → 低）" },
    ],
  };

  function syncOverviewSortSelect() {
    const sel = document.getElementById("ovDetailSortSelect");
    const statusSel = document.getElementById("ovCourseStatusSelect");
    const searchInput = document.getElementById("ovDetailSearchInput");
    const opts = OV_SORT_OPTIONS[state.overviewDetailDim] || OV_SORT_OPTIONS.course;
    if (!opts.some((o) => o.value === state.overviewDetailSort)) {
      state.overviewDetailSort = opts[0].value;
    }
    sel.innerHTML = opts
      .map(
        (o) =>
          `<option value="${o.value}" ${o.value === state.overviewDetailSort ? "selected" : ""}>${o.label}</option>`
      )
      .join("");

    statusSel.classList.toggle("hidden", state.overviewDetailDim !== "course");
    searchInput.placeholder =
      state.overviewDetailDim === "course"
        ? "搜索课程名 / 分组 / Key..."
        : state.overviewDetailDim === "group"
        ? "搜索分组名称..."
        : "搜索成员姓名 / 编号 / 分组...";
  }

  function applyOverviewTimePreset(preset) {
    state.overviewTimePreset = preset;
    const now = new Date();
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0);
    const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);

    let startStr = "";
    let endStr = "";
    if (preset === "today") {
      startStr = toDatetimeLocalValue(startOfDay(now));
      endStr = toDatetimeLocalValue(endOfDay(now));
    } else if (preset === "7d") {
      const s = new Date(now);
      s.setDate(s.getDate() - 6);
      startStr = toDatetimeLocalValue(startOfDay(s));
      endStr = toDatetimeLocalValue(endOfDay(now));
    } else if (preset === "30d") {
      const s = new Date(now);
      s.setDate(s.getDate() - 29);
      startStr = toDatetimeLocalValue(startOfDay(s));
      endStr = toDatetimeLocalValue(endOfDay(now));
    } else if (preset === "month") {
      const first = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      const last = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      startStr = toDatetimeLocalValue(first);
      endStr = toDatetimeLocalValue(last);
    }

    state.overviewStartTime = startStr;
    state.overviewEndTime = endStr;
    document.getElementById("ovStartTimeInput").value = startStr;
    document.getElementById("ovEndTimeInput").value = endStr;
    document.querySelectorAll("#ovTimePresets .filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.timePreset === preset);
    });
  }

  function syncOverviewGroupOptions() {
    const sel = document.getElementById("overviewGroupFilter");
    if (!sel) return;
    const currentVal = state.overviewGroupId;
    sel.innerHTML =
      `<option value="">全部分组（${state.groups.length}）</option>` +
      state.groups
        .map(
          (g) =>
            `<option value="${g.id}" ${String(g.id) === String(currentVal) ? "selected" : ""}>${escapeHtml(g.name)} (${g.member_count}人)</option>`
        )
        .join("");
  }

  function updateOverviewScopeTag() {
    const tag = document.getElementById("ovActiveScopeTag");
    if (!tag) return;
    const presetLabels = {
      all: "全部时间",
      today: "今天",
      "7d": "近 7 天",
      "30d": "近 30 天",
      month: "本月",
      custom: "自定义区间",
    };
    let timeText = presetLabels[state.overviewTimePreset] || "全部时间";
    if (state.overviewStartTime || state.overviewEndTime) {
      const s = state.overviewStartTime ? formatDateTime(state.overviewStartTime).slice(0, 16) : "最早";
      const e = state.overviewEndTime ? formatDateTime(state.overviewEndTime).slice(0, 16) : "至今";
      timeText = `${s} ~ ${e}`;
    }
    const groupObj = state.groups.find((g) => String(g.id) === String(state.overviewGroupId));
    const groupText = groupObj ? groupObj.name : "全部分组";
    tag.textContent = `当前分区：${timeText} · ${groupText}`;
  }

  async function loadOverview(silent = true) {
    try {
      if (!state.groups.length) {
        state.groups = await api("/api/groups");
      }
      syncOverviewGroupOptions();
      syncOverviewSortSelect();
      updateOverviewScopeTag();

      const params = new URLSearchParams();
      if (state.overviewGroupId) params.set("group_id", state.overviewGroupId);
      if (state.overviewStartTime) params.set("start_time", state.overviewStartTime);
      if (state.overviewEndTime) params.set("end_time", state.overviewEndTime);
      const qs = params.toString() ? `?${params.toString()}` : "";

      state.overviewData = await api(`/api/system/overview${qs}`);
      renderOverview();
      if (!silent) showToast("数据总览已按当前分区刷新", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function rateBadgeHtml(rate, denominator) {
    if (!denominator) return `<span class="badge badge-unmarked">-</span>`;
    if (rate >= 90) return `<span class="badge badge-normal">${rate}%</span>`;
    if (rate >= 70) return `<span class="badge badge-late">${rate}%</span>`;
    return `<span class="badge badge-absent">${rate}%</span>`;
  }

  function renderOverview() {
    const d = state.overviewData;
    if (!d) return;
    const t = d.totals;

    document.getElementById("overviewUpdatedAt").textContent =
      `更新于 ${formatDateTime(d.server_time).slice(11)} · 10s 自动同步`;

    document.getElementById("ov-kpi-rate").textContent = `${t.overall_attendance_rate}%`;
    document.getElementById("ov-kpi-rate-sub").textContent =
      `实到 ${t.attended_total} / 应到 ${t.total_slots} 人次 · 正常率 ${t.overall_normal_rate}%`;

    document.getElementById("ov-kpi-members").textContent = `${t.members_count} 人`;
    document.getElementById("ov-kpi-groups-sub").textContent = `共 ${t.groups_count} 个分组`;

    document.getElementById("ov-kpi-courses").textContent =
      `${t.started_courses_count} / ${t.courses_total}`;
    document.getElementById("ov-kpi-courses-sub").textContent =
      `进行中 ${t.courses_in_progress} · 未开始 ${t.courses_not_started} · 已结束 ${t.courses_ended}`;

    document.getElementById("ov-kpi-absent").textContent = `${t.absent_marked_count}`;
    document.getElementById("ov-kpi-anomaly-sub").textContent =
      `请假 ${t.leave_count || 0} · 迟到 ${t.late_total_count} · 早退 ${t.early_leave_total_count} · 迟到+早退 ${t.late_and_early_leave_count}`;

    document.getElementById("ovPieScopeBadge").textContent =
      t.started_courses_count > 0 ? `分区内已开 ${t.started_courses_count} 门课程` : "分区内暂无已开课程";

    // Render SVG Donut Pie Chart
    const total = t.total_slots || 0;
    const slices = [
      { label: "正常", count: t.normal_count || 0, color: "#059669" },
      { label: "仅迟到", count: t.late_only_count || 0, color: "#d97706" },
      { label: "仅早退", count: t.early_leave_only_count || 0, color: "#7c3aed" },
      { label: "迟到+早退", count: t.late_and_early_leave_count || 0, color: "#a21caf" },
      { label: "请假", count: t.leave_count || 0, color: "#0284c7" },
      { label: "缺勤", count: t.absent_marked_count || 0, color: "#e11d48" },
    ];
    if ((t.unmarked_count || 0) > 0) {
      slices.push({ label: "未标记", count: t.unmarked_count, color: "#cbd5e1" });
    }

    const r = 56;
    const circumference = 2 * Math.PI * r;
    let acc = 0;
    const circles =
      total > 0
        ? slices
            .filter((s) => s.count > 0)
            .map((s) => {
              const seg = (s.count / total) * circumference;
              const offset = -acc;
              acc += seg;
              return `<circle class="pie-slice" cx="76" cy="76" r="${r}" stroke="${s.color}" stroke-dasharray="${seg.toFixed(2)} ${(circumference - seg).toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>`;
            })
            .join("")
        : "";

    document.getElementById("ovPieWrap").innerHTML = `
      <svg class="pie-svg" viewBox="0 0 152 152" role="img" aria-label="全局签到分布饼图">
        <circle class="pie-track" cx="76" cy="76" r="${r}"></circle>
        ${circles}
      </svg>
      <div class="pie-center">
        <div class="pie-rate">${t.overall_attendance_rate}%</div>
        <div class="pie-sub">总出勤率</div>
      </div>
    `;

    document.getElementById("ovPieLegend").innerHTML = slices
      .map((s) => {
        const pct = total > 0 ? ((s.count / total) * 100).toFixed(1) : "0.0";
        return `
        <div class="ov-legend-row">
          <div class="ov-legend-left">
            <span class="ov-dot" style="background:${s.color};"></span>
            <span>${s.label}</span>
          </div>
          <div class="mono" style="font-weight:700;">
            ${s.count} <span style="color:var(--ink-faint); font-weight:500;">(${pct}%)</span>
          </div>
        </div>
      `;
      })
      .join("");

    // Render Group Comparison Bars
    const barsEl = document.getElementById("ovGroupBars");
    const barsEmpty = document.getElementById("ovGroupBarsEmpty");
    if (!d.group_stats.length) {
      barsEl.innerHTML = "";
      barsEmpty.classList.remove("hidden");
    } else {
      barsEmpty.classList.add("hidden");
      barsEl.innerHTML = d.group_stats
        .map((g) => {
          const fakeSummary = {
            total_members: g.total_slots,
            normal_count: g.normal_count,
            late_only_count: g.late_only_count,
            early_leave_only_count: g.early_leave_only_count,
            late_and_early_leave_count: g.late_and_early_leave_count,
            late_total_count: g.late_total_count,
            early_leave_total_count: g.early_leave_total_count,
            leave_count: g.leave_count || 0,
            absent_marked_count: g.absent_count,
            unmarked_count: 0,
          };
          return `
          <div class="group-bar-item" data-ov-pick-group="${g.group_id}" title="点击筛选该分组数据">
            <div class="group-bar-head">
              <div>
                <strong>${escapeHtml(g.group_name)}</strong>
                <span style="font-size:12px; color:var(--ink-muted); margin-left:6px;">${g.member_count} 人 · ${g.started_course_count}/${g.course_count} 课</span>
              </div>
              <strong class="mono" style="color:var(--normal);">${g.attendance_rate}%</strong>
            </div>
            ${renderProgressBar(fakeSummary)}
            <div class="group-bar-meta tabular">
              <span>正常 ${g.normal_count}</span>
              <span>迟到 ${g.late_total_count}</span>
              <span>早退 ${g.early_leave_total_count}</span>
              <span>请假 ${g.leave_count || 0}</span>
              <span>缺勤 ${g.absent_count}</span>
            </div>
          </div>
        `;
        })
        .join("");

      barsEl.querySelectorAll("[data-ov-pick-group]").forEach((el) => {
        el.addEventListener("click", () => {
          const gid = el.dataset.ovPickGroup;
          state.overviewGroupId = state.overviewGroupId === gid ? "" : gid;
          document.getElementById("overviewGroupFilter").value = state.overviewGroupId;
          loadOverview(true);
        });
      });
    }

    // Update dimension tab counts
    const coursesArr = d.course_details || d.recent_courses || [];
    document.getElementById("ovDimCount-course").textContent = coursesArr.length;
    document.getElementById("ovDimCount-group").textContent = d.group_stats.length;
    document.getElementById("ovDimCount-member").textContent = d.member_ranking.length;

    renderOverviewDetails();
  }

  function getFilteredOverviewDetailRows() {
    const d = state.overviewData;
    if (!d) return [];
    const kw = document.getElementById("ovDetailSearchInput").value.trim().toLowerCase();
    const dim = state.overviewDetailDim;
    const sortBy = state.overviewDetailSort;

    if (dim === "course") {
      let list = (d.course_details || d.recent_courses || []).filter((c) => {
        if (state.overviewCourseStatus && c.status !== state.overviewCourseStatus) return false;
        if (!kw) return true;
        return (
          c.title.toLowerCase().includes(kw) ||
          c.group_name.toLowerCase().includes(kw) ||
          c.checkin_key.toLowerCase().includes(kw)
        );
      });
      const sorters = {
        time_desc: (a, b) => b.checkin_start_time.localeCompare(a.checkin_start_time),
        time_asc: (a, b) => a.checkin_start_time.localeCompare(b.checkin_start_time),
        rate_asc: (a, b) => a.attendance_rate - b.attendance_rate || b.absent_count - a.absent_count,
        rate_desc: (a, b) => b.attendance_rate - a.attendance_rate || b.normal_count - a.normal_count,
        absent_desc: (a, b) => b.absent_count - a.absent_count || a.attendance_rate - b.attendance_rate,
      };
      return list.slice().sort(sorters[sortBy] || sorters.time_desc);
    }

    if (dim === "group") {
      let list = (d.group_stats || []).filter(
        (g) => !kw || g.group_name.toLowerCase().includes(kw)
      );
      const sorters = {
        rate_desc: (a, b) => b.attendance_rate - a.attendance_rate || b.normal_count - a.normal_count,
        rate_asc: (a, b) => a.attendance_rate - b.attendance_rate || b.absent_count - a.absent_count,
        absent_desc: (a, b) => b.absent_count - a.absent_count || a.attendance_rate - b.attendance_rate,
        courses_desc: (a, b) => b.course_count - a.course_count || b.member_count - a.member_count,
        members_desc: (a, b) => b.member_count - a.member_count || b.course_count - a.course_count,
      };
      return list.slice().sort(sorters[sortBy] || sorters.rate_desc);
    }

    // member
    let list = (d.member_ranking || []).filter(
      (m) =>
        !kw ||
        m.name.toLowerCase().includes(kw) ||
        m.member_code.toLowerCase().includes(kw) ||
        m.group_name.toLowerCase().includes(kw)
    );
    const sorters = {
      absent_desc: (a, b) => b.absent_count - a.absent_count || a.attendance_rate - b.attendance_rate,
      leave_desc: (a, b) => (b.leave_count || 0) - (a.leave_count || 0) || b.absent_count - a.absent_count,
      late_desc: (a, b) => b.late_count - a.late_count || b.absent_count - a.absent_count,
      early_desc: (a, b) => b.early_leave_count - a.early_leave_count || b.absent_count - a.absent_count,
      rate_asc: (a, b) => a.attendance_rate - b.attendance_rate || b.absent_count - a.absent_count,
      rate_desc: (a, b) => b.attendance_rate - a.attendance_rate || b.normal_count - a.normal_count,
    };
    return list.slice().sort(sorters[sortBy] || sorters.absent_desc);
  }

  function renderOverviewDetails() {
    const thead = document.getElementById("ovDetailTableHead");
    const tbody = document.getElementById("ovDetailTableBody");
    const emptyEl = document.getElementById("ovDetailEmpty");
    const dim = state.overviewDetailDim;
    const rows = getFilteredOverviewDetailRows();

    if (dim === "course") {
      thead.innerHTML = `
        <tr>
          <th>课程名称</th>
          <th>所属分组</th>
          <th>状态</th>
          <th>签入时间窗口</th>
          <th style="min-width:170px;">签到分布</th>
          <th>正常 / 迟到 / 早退 / 请假 / 缺勤</th>
          <th>出勤率</th>
          <th style="width:96px;">操作</th>
        </tr>
      `;
    } else if (dim === "group") {
      thead.innerHTML = `
        <tr>
          <th>分组名称</th>
          <th>成员数</th>
          <th>已开 / 总课程</th>
          <th>总人次</th>
          <th style="min-width:160px;">签到分布</th>
          <th>正常 / 迟到 / 早退 / 请假 / 缺勤</th>
          <th>正常率</th>
          <th>出勤率</th>
          <th style="width:105px;">操作</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th>成员</th>
          <th>编号</th>
          <th>所属分组</th>
          <th>已开课次</th>
          <th>正常</th>
          <th>迟到</th>
          <th>早退</th>
          <th>请假</th>
          <th>缺勤</th>
          <th>出勤率</th>
          <th style="width:105px;">逐课明细</th>
        </tr>
      `;
    }

    if (!rows.length) {
      tbody.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");

    if (dim === "course") {
      tbody.innerHTML = rows
        .map((c) => {
          const fakeSummary = {
            total_members: c.total_members,
            normal_count: c.normal_count,
            late_only_count: c.late_only_count,
            early_leave_only_count: c.early_leave_only_count,
            late_and_early_leave_count: c.late_and_early_leave_count,
            late_total_count: c.late_total_count,
            early_leave_total_count: c.early_leave_total_count,
            leave_count: c.leave_count || 0,
            absent_marked_count: c.absent_count,
            unmarked_count: c.unmarked_count,
          };
          const liveDot = c.status === "in_progress" ? `<span class="live-dot"></span>` : "";
          return `
          <tr class="tabular">
            <td>
              <strong>${escapeHtml(c.title)}</strong>
              ${c.has_annotations ? `<button type="button" class="badge note-badge-btn" style="margin-left:5px; font-size:10.5px;" data-ov-open-ann="${c.course_id}" title="在独立窗口中查看课程批注">含批注</button>` : ""}
              <div class="mono" style="font-size:11.5px; color:var(--ink-faint);">Key: ${escapeHtml(c.checkin_key)}</div>
            </td>
            <td>${escapeHtml(c.group_name)}</td>
            <td><span class="badge badge-${c.status}">${liveDot}${escapeHtml(c.status_label)}</span></td>
            <td class="mono" style="font-size:11.8px; color:var(--ink-muted);">
              <div>${formatDateTime(c.checkin_start_time)}</div>
              <div>→ ${formatDateTime(c.auto_end_time)}</div>
            </td>
            <td>${renderProgressBar(fakeSummary)}</td>
            <td class="mono" style="font-size:12px;">
              <span style="color:var(--normal); font-weight:600;">${c.normal_count}</span> /
              <span style="color:var(--late); font-weight:600;">${c.late_total_count}</span> /
              <span style="color:var(--early); font-weight:600;">${c.early_leave_total_count}</span> /
              <span style="color:var(--leave); font-weight:600;">${c.leave_count || 0}</span> /
              <span style="color:var(--absent); font-weight:600;">${c.absent_count}</span>
            </td>
            <td>${c.status === "not_started" ? '<span class="badge badge-unmarked">未开始</span>' : rateBadgeHtml(c.attendance_rate, c.total_members)}</td>
            <td>
              <div style="display:flex; gap:5px; white-space:nowrap;">
                <button class="btn btn-sm" data-ov-view-course="${c.course_id}" type="button">详情</button>
                <button class="btn btn-sm note-btn-pill ${c.has_annotations ? "has-notes" : ""}" data-ov-open-ann="${c.course_id}" type="button">批注</button>
              </div>
            </td>
          </tr>
        `;
        })
        .join("");

      tbody.querySelectorAll("[data-ov-view-course]").forEach((btn) => {
        btn.addEventListener("click", () => openAttendanceModal(Number(btn.dataset.ovViewCourse)));
      });
      tbody.querySelectorAll("[data-ov-open-ann]").forEach((btn) => {
        btn.addEventListener("click", () => openCourseAnnotationsModal(Number(btn.dataset.ovOpenAnn)));
      });
      return;
    }

    if (dim === "group") {
      tbody.innerHTML = rows
        .map((g) => {
          const fakeSummary = {
            total_members: g.total_slots,
            normal_count: g.normal_count,
            late_only_count: g.late_only_count,
            early_leave_only_count: g.early_leave_only_count,
            late_and_early_leave_count: g.late_and_early_leave_count,
            late_total_count: g.late_total_count,
            early_leave_total_count: g.early_leave_total_count,
            leave_count: g.leave_count || 0,
            absent_marked_count: g.absent_count,
            unmarked_count: 0,
          };
          const isScoped = String(state.overviewGroupId) === String(g.group_id);
          return `
          <tr class="tabular">
            <td><strong>${escapeHtml(g.group_name)}</strong></td>
            <td class="mono">${g.member_count}</td>
            <td class="mono">${g.started_course_count} / ${g.course_count}</td>
            <td class="mono">${g.total_slots}</td>
            <td>${renderProgressBar(fakeSummary)}</td>
            <td class="mono" style="font-size:12px;">
              <span style="color:var(--normal); font-weight:600;">${g.normal_count}</span> /
              <span style="color:var(--late); font-weight:600;">${g.late_total_count}</span> /
              <span style="color:var(--early); font-weight:600;">${g.early_leave_total_count}</span> /
              <span style="color:var(--leave); font-weight:600;">${g.leave_count || 0}</span> /
              <span style="color:var(--absent); font-weight:600;">${g.absent_count}</span>
            </td>
            <td class="mono">${g.total_slots ? `${g.normal_rate}%` : "-"}</td>
            <td>${rateBadgeHtml(g.attendance_rate, g.total_slots)}</td>
            <td>
              <button class="btn btn-sm ${isScoped ? "btn-accent" : ""}" data-ov-filter-group="${g.group_id}" type="button">
                ${isScoped ? "取消筛选" : "仅看该组"}
              </button>
            </td>
          </tr>
        `;
        })
        .join("");

      tbody.querySelectorAll("[data-ov-filter-group]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const gid = btn.dataset.ovFilterGroup;
          state.overviewGroupId = String(state.overviewGroupId) === gid ? "" : gid;
          document.getElementById("overviewGroupFilter").value = state.overviewGroupId;
          loadOverview(true);
        });
      });
      return;
    }

    // Member dimension (with expandable per-course breakdown)
    tbody.innerHTML = rows
      .map((m) => {
        const expanded = state.overviewExpandedMembers.has(m.member_id);
        const expandRow =
          expanded && m.course_records && m.course_records.length
            ? `
            <tr class="member-expand-row">
              <td colspan="11">
                <div style="font-size:12px; font-weight:600; color:var(--ink-muted); margin-bottom:8px;">
                  「${escapeHtml(m.name)}」在当前统计分区内的逐课签到记录（共 ${m.course_records.length} 门）：
                </div>
                <div class="member-course-chips">
                  ${m.course_records
                    .map(
                      (rec) => `
                    <div class="member-course-chip">
                      <div>
                        <div style="font-weight:600; font-size:12.8px;">${escapeHtml(rec.course_title)}</div>
                        <div class="mono" style="font-size:11.2px; color:var(--ink-muted);">${formatDateTime(rec.checkin_start_time)}</div>
                      </div>
                      <div style="display:flex; gap:4px; flex-wrap:wrap;">
                        ${rec.statuses
                          .map((st, idx) => `<span class="badge badge-${st}">${escapeHtml(rec.status_labels[idx] || st)}</span>`)
                          .join("")}
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>
              </td>
            </tr>
          `
            : expanded
            ? `<tr class="member-expand-row"><td colspan="11" style="color:var(--ink-muted); font-size:12.5px;">该成员在当前统计分区内暂无已开课程记录</td></tr>`
            : "";

        return `
        <tr class="tabular">
          <td>
            <div class="member-cell">
              <div class="avatar">${escapeHtml(avatarInitial(m.name))}</div>
              <strong>${escapeHtml(m.name)}</strong>
            </div>
          </td>
          <td class="mono" style="color:var(--ink-secondary);">${escapeHtml(m.member_code || "-")}</td>
          <td>${escapeHtml(m.group_name)}</td>
          <td class="mono">${m.courses_count}</td>
          <td class="mono" style="color:var(--normal); font-weight:600;">${m.normal_count}</td>
          <td class="mono" style="color:var(--late); font-weight:600;">${m.late_count}</td>
          <td class="mono" style="color:var(--early); font-weight:600;">${m.early_leave_count}</td>
          <td class="mono" style="color:var(--leave); font-weight:600;">${m.leave_count || 0}</td>
          <td class="mono" style="color:var(--absent); font-weight:600;">${m.absent_count}</td>
          <td>${rateBadgeHtml(m.attendance_rate, m.courses_count)}</td>
          <td>
            <button class="btn btn-sm" data-ov-toggle-member="${m.member_id}" type="button">
              ${expanded ? "收起记录" : "逐课记录"}
            </button>
          </td>
        </tr>
        ${expandRow}
      `;
      })
      .join("");

    tbody.querySelectorAll("[data-ov-toggle-member]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mid = Number(btn.dataset.ovToggleMember);
        if (state.overviewExpandedMembers.has(mid)) state.overviewExpandedMembers.delete(mid);
        else state.overviewExpandedMembers.add(mid);
        renderOverviewDetails();
      });
    });
  }

  function exportOverviewDetailCsv() {
    const dim = state.overviewDetailDim;
    const rows = getFilteredOverviewDetailRows();
    if (!rows.length) {
      showToast("当前明细为空，无可导出数据", "error");
      return;
    }
    let header = [];
    let body = [];
    if (dim === "course") {
      header = ["课程名称", "签到Key", "所属分组", "状态", "允许签入时间", "自动终止时间", "总人数", "正常", "迟到", "早退", "迟到+早退", "请假", "缺勤", "正常率", "出勤率"];
      body = rows.map((c) => [
        c.title,
        c.checkin_key,
        c.group_name,
        c.status_label,
        formatDateTime(c.checkin_start_time),
        formatDateTime(c.auto_end_time),
        c.total_members,
        c.normal_count,
        c.late_total_count,
        c.early_leave_total_count,
        c.late_and_early_leave_count,
        c.leave_count || 0,
        c.absent_count,
        `${c.normal_rate}%`,
        `${c.attendance_rate}%`,
      ]);
    } else if (dim === "group") {
      header = ["分组名称", "成员数", "已开课程数", "总课程数", "统计总人次", "正常", "迟到", "早退", "迟到+早退", "请假", "缺勤", "正常率", "出勤率"];
      body = rows.map((g) => [
        g.group_name,
        g.member_count,
        g.started_course_count,
        g.course_count,
        g.total_slots,
        g.normal_count,
        g.late_total_count,
        g.early_leave_total_count,
        g.late_and_early_leave_count,
        g.leave_count || 0,
        g.absent_count,
        `${g.normal_rate}%`,
        `${g.attendance_rate}%`,
      ]);
    } else {
      header = ["姓名", "编号", "所属分组", "已开课次", "正常", "迟到", "早退", "迟到+早退", "请假", "缺勤", "正常率", "出勤率"];
      body = rows.map((m) => [
        m.name,
        m.member_code,
        m.group_name,
        m.courses_count,
        m.normal_count,
        m.late_count,
        m.early_leave_count,
        m.late_and_early_leave_count,
        m.leave_count || 0,
        m.absent_count,
        `${m.normal_rate}%`,
        `${m.attendance_rate}%`,
      ]);
    }

    const csv = [header, ...body]
      .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `GraceAttend_overview_${dim}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  document.getElementById("overviewGroupFilter").addEventListener("change", (e) => {
    state.overviewGroupId = e.target.value;
    loadOverview(true);
  });
  document.getElementById("refreshOverviewBtn").addEventListener("click", () => loadOverview(false));

  document.querySelectorAll("#ovTimePresets .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyOverviewTimePreset(btn.dataset.timePreset);
      loadOverview(true);
    });
  });

  document.getElementById("ovApplyRangeBtn").addEventListener("click", () => {
    const startVal = document.getElementById("ovStartTimeInput").value;
    const endVal = document.getElementById("ovEndTimeInput").value;
    if (startVal && endVal && endVal < startVal) {
      showToast("结束时间不能早于开始时间", "error");
      return;
    }
    state.overviewTimePreset = startVal || endVal ? "custom" : "all";
    state.overviewStartTime = startVal;
    state.overviewEndTime = endVal;
    document.querySelectorAll("#ovTimePresets .filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.timePreset === state.overviewTimePreset);
    });
    loadOverview(false);
  });

  document.getElementById("ovResetRangeBtn").addEventListener("click", () => {
    applyOverviewTimePreset("all");
    loadOverview(true);
  });

  document.querySelectorAll("#ovDetailDimensionTabs [data-ov-dim]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.overviewDetailDim = btn.dataset.ovDim;
      document.querySelectorAll("#ovDetailDimensionTabs [data-ov-dim]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      syncOverviewSortSelect();
      renderOverviewDetails();
    });
  });

  document.getElementById("ovDetailSearchInput").addEventListener("input", () => renderOverviewDetails());
  document.getElementById("ovCourseStatusSelect").addEventListener("change", (e) => {
    state.overviewCourseStatus = e.target.value;
    renderOverviewDetails();
  });
  document.getElementById("ovDetailSortSelect").addEventListener("change", (e) => {
    state.overviewDetailSort = e.target.value;
    renderOverviewDetails();
  });
  document.getElementById("ovExportCsvBtn").addEventListener("click", () => exportOverviewDetailCsv());

  syncOverviewSortSelect();

  // ==================== APP SETTINGS & STORAGE ====================
  function updateTopbarSecurityBadge(settings) {
    const textEl = document.getElementById("topbarSecurityText");
    const tagEl = document.getElementById("topbarSecurityTag");
    if (!textEl || !tagEl || !settings) return;
    if (settings.admin_access === "lan") {
      textEl.textContent = "局域网管理已开放";
      tagEl.style.background = "var(--late-soft)";
      tagEl.style.color = "var(--late-deep)";
      tagEl.style.borderColor = "var(--late-border)";
    } else {
      textEl.textContent = "仅本机管理";
      tagEl.style.background = "";
      tagEl.style.color = "";
      tagEl.style.borderColor = "";
    }
  }

  async function loadSettingsAndStorage(silent = true) {
    try {
      const [settingsRes, storageRes, updateRes, versesRes] = await Promise.all([
        api("/api/system/settings"),
        api("/api/system/storage"),
        api("/api/system/update/status?fetch=false"),
        api("/api/system/verses"),
      ]);
      state.settingsData = settingsRes;
      state.storageData = storageRes;
      state.updateData = updateRes;
      state.versesData = versesRes;
      updateTopbarSecurityBadge(settingsRes.settings);
      renderSettingsPanel();
      renderVersesPanel();
      renderUpdatePanel();
      renderStoragePanel();
      if (!silent) showToast("应用设置、金句库、版本与存储状态已刷新", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // ==================== VERSE LIBRARY MANAGEMENT ====================
  async function reloadVerses(silent = true) {
    try {
      state.versesData = await api("/api/system/verses");
      renderVersesPanel();
      if (!silent) showToast("金句库已更新", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderVersesPanel() {
    const v = state.versesData;
    if (!v) return;

    document.getElementById("versesCountBadge").textContent =
      `${v.active_count} / ${v.total_count} 条生效`;

    document.querySelectorAll("[data-verses-enabled]").forEach((btn) => {
      const val = btn.dataset.versesEnabled === "true";
      btn.className = "scope-btn";
      if (val === v.enabled) {
        btn.classList.add("active", val ? "active-lan" : "active-local");
      }
    });

    const intervalSel = document.getElementById("versesIntervalSelect");
    if (!Array.from(intervalSel.options).some((o) => Number(o.value) === v.interval_seconds)) {
      const opt = document.createElement("option");
      opt.value = String(v.interval_seconds);
      opt.textContent = `${v.interval_seconds} 秒`;
      intervalSel.appendChild(opt);
    }
    intervalSel.value = String(v.interval_seconds);

    document.querySelectorAll("[data-verses-shuffle]").forEach((btn) => {
      const val = btn.dataset.versesShuffle === "true";
      btn.className = "scope-btn";
      if (val === v.shuffle) {
        btn.classList.add("active", "active-local");
      }
    });

    // Category enable toggles
    const catWrap = document.getElementById("versesCategoryToggles");
    catWrap.innerHTML = (v.categories || [])
      .map(
        (c) => `
      <button type="button" class="verse-cat-chip ${c.enabled ? "enabled" : ""}" data-toggle-verse-cat="${escapeHtml(c.name)}">
        <span>${escapeHtml(c.name)}</span>
        <span class="mono" style="opacity:0.78;">${c.count}</span>
      </button>
    `
      )
      .join("");

    catWrap.querySelectorAll("[data-toggle-verse-cat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cat = btn.dataset.toggleVerseCat;
        const current = new Set(state.versesData.enabled_categories || []);
        if (current.has(cat)) current.delete(cat);
        else current.add(cat);
        try {
          state.versesData = await api("/api/system/verses/config", {
            method: "PUT",
            body: { enabled_categories: Array.from(current) },
          });
          renderVersesPanel();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    // Sync filter dropdown
    const catFilter = document.getElementById("versesCategoryFilter");
    const prevFilter = catFilter.value;
    catFilter.innerHTML =
      `<option value="">全部分类 (${v.total_count})</option>` +
      (v.categories || [])
        .map(
          (c) =>
            `<option value="${escapeHtml(c.name)}" ${c.name === prevFilter ? "selected" : ""}>${escapeHtml(c.name)} (${c.count})</option>`
        )
        .join("");

    renderVersesTable();
  }

  function renderVersesTable() {
    const v = state.versesData;
    if (!v) return;

    const kw = document.getElementById("versesSearchInput").value.trim().toLowerCase();
    const cat = document.getElementById("versesCategoryFilter").value;
    const filtered = (v.items || []).filter((it) => {
      if (cat && it.category !== cat) return false;
      if (!kw) return true;
      return (
        String(it.text || "").toLowerCase().includes(kw) ||
        String(it.reference || "").toLowerCase().includes(kw) ||
        String(it.category || "").toLowerCase().includes(kw)
      );
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / state.versesPageSize));
    if (state.versesPage > totalPages) state.versesPage = totalPages;
    if (state.versesPage < 1) state.versesPage = 1;

    const startIdx = (state.versesPage - 1) * state.versesPageSize;
    const pageItems = filtered.slice(startIdx, startIdx + state.versesPageSize);

    document.getElementById("versesPageInfo").textContent =
      `共 ${filtered.length} 条 · 第 ${state.versesPage} / ${totalPages} 页`;
    document.getElementById("versesPrevPageBtn").disabled = state.versesPage <= 1;
    document.getElementById("versesNextPageBtn").disabled = state.versesPage >= totalPages;

    const tbody = document.getElementById("versesTableBody");
    const emptyEl = document.getElementById("versesEmpty");
    if (!pageItems.length) {
      tbody.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    tbody.innerHTML = pageItems
      .map(
        (it) => `
      <tr>
        <td><span class="badge badge-not_started">${escapeHtml(it.category)}</span></td>
        <td class="mono" style="font-size:12.2px; color:var(--ink-secondary);">${escapeHtml(it.reference || "-")}</td>
        <td class="verse-text-cell">${escapeHtml(it.text)}</td>
        <td>
          <button type="button" class="badge ${it.enabled ? "badge-normal" : "badge-unmarked"}" style="cursor:pointer;" data-toggle-verse-id="${it.id}" title="点击切换该条金句启用状态">
            ${it.enabled ? "启用" : "停用"}
          </button>
        </td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-sm" data-edit-verse="${it.id}" type="button">编辑</button>
            <button class="btn btn-danger btn-sm" data-delete-verse="${it.id}" type="button">删除</button>
          </div>
        </td>
      </tr>
    `
      )
      .join("");

    tbody.querySelectorAll("[data-toggle-verse-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.toggleVerseId);
        const item = (state.versesData.items || []).find((x) => x.id === id);
        if (!item) return;
        try {
          await api(`/api/system/verses/${id}`, {
            method: "PUT",
            body: { enabled: !item.enabled },
          });
          await reloadVerses(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    tbody.querySelectorAll("[data-edit-verse]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = Number(btn.dataset.editVerse);
        const item = (state.versesData.items || []).find((x) => x.id === id);
        if (!item) return;
        document.getElementById("verseModalTitle").textContent = "编辑金句";
        document.getElementById("verseFormId").value = item.id;
        document.getElementById("verseCategoryInput").value = item.category;
        document.getElementById("verseRefInput").value = item.reference;
        document.getElementById("verseTextInput").value = item.text;
        openModal("verseModal");
      });
    });

    tbody.querySelectorAll("[data-delete-verse]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.deleteVerse);
        if (!confirm("确定删除这条金句？")) return;
        try {
          await api(`/api/system/verses/${id}`, { method: "DELETE" });
          showToast("金句已删除", "success");
          await reloadVerses(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function renderUpdatePanel() {
    const u = state.updateData;
    if (!u) return;

    const badge = document.getElementById("updStatusBadge");
    const badgeClassMap = {
      up_to_date: "badge-in_progress",
      update_available: "badge-not_started",
      ahead: "badge-late",
      diverged: "badge-absent",
      no_remote_branch: "badge-unmarked",
      no_remote: "badge-unmarked",
      not_git_repo: "badge-unmarked",
    };
    badge.className = `badge ${badgeClassMap[u.status_code] || "badge-unmarked"}`;
    badge.textContent = u.status_label || "未知";

    document.getElementById("updBranchBadge").textContent = u.branch ? `${u.remote_name}/${u.branch}` : "无分支";
    const wt = document.getElementById("updWorktreeBadge");
    wt.className = `badge ${u.working_tree_clean ? "badge-normal" : "badge-late"}`;
    wt.textContent = u.working_tree_clean ? "工作区干净" : `未提交改动 (${u.dirty_count})`;

    document.getElementById("updRemoteUrl").textContent = u.remote_url || "尚未配置 origin 远程仓库";

    const loc = u.local_commit;
    document.getElementById("updLocalHash").textContent = loc ? loc.short_hash : "-";
    document.getElementById("updLocalDate").textContent = loc ? loc.date.slice(0, 19) : "";
    document.getElementById("updLocalSubject").textContent = loc ? loc.subject : "暂无本地提交";

    const rem = u.remote_commit;
    document.getElementById("updRemoteHash").textContent = rem ? rem.short_hash : "-";
    document.getElementById("updRemoteDate").textContent = rem ? rem.date.slice(0, 19) : "";
    document.getElementById("updRemoteSubject").textContent = rem ? rem.subject : "点击「检查远程更新」获取";

    const pullBtn = document.getElementById("pullUpdateBtn");
    pullBtn.disabled = !(u.has_update && u.working_tree_clean && u.status_code === "update_available");

    const banner = document.getElementById("updBanner");
    if (u.fetch_error) {
      banner.className = "banner banner-muted";
      banner.textContent = `远程检查提示：${u.fetch_error}`;
    } else if (!u.working_tree_clean && u.has_update) {
      banner.className = "banner banner-info";
      banner.textContent = `检测到远程新版本，但本地存在 ${u.dirty_count} 项未提交改动，请先清理或提交本地改动后再拉取更新。`;
    } else {
      banner.className = "banner hidden";
      banner.textContent = "";
    }

    const incWrap = document.getElementById("updIncomingWrap");
    const incList = document.getElementById("updIncomingList");
    if (u.incoming_commits && u.incoming_commits.length > 0) {
      incWrap.classList.remove("hidden");
      incList.innerHTML = u.incoming_commits
        .map(
          (c) => `
        <div class="commit-item">
          <div>
            <span class="mono" style="font-weight:700; color:var(--accent); margin-right:8px;">${escapeHtml(c.short_hash)}</span>
            <span>${escapeHtml(c.subject)}</span>
          </div>
          <span class="mono" style="font-size:11.5px; color:var(--ink-muted);">${escapeHtml(c.date.slice(0, 19))}</span>
        </div>
      `
        )
        .join("");
    } else {
      incWrap.classList.add("hidden");
      incList.innerHTML = "";
    }
  }

  async function handleCheckRemoteUpdate() {
    const btn = document.getElementById("checkUpdateBtn");
    btn.disabled = true;
    btn.textContent = "正在检查...";
    try {
      const res = await api("/api/system/update/status?fetch=true");
      state.updateData = res;
      renderUpdatePanel();
      if (res.fetch_error) {
        showToast(`检查失败：${res.fetch_error}`, "error");
      } else if (res.has_update) {
        showToast(`发现远程新版本（落后 ${res.behind_count} 个提交）`, "success");
      } else {
        showToast(res.status_label, "success");
      }
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `<svg class="icon icon-sm" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg> 检查远程更新`;
    }
  }

  async function handlePullRemoteUpdate() {
    if (!confirm("确认从远程仓库拉取最新更新？若依赖有变更将自动执行 uv sync。")) return;
    const btn = document.getElementById("pullUpdateBtn");
    const logEl = document.getElementById("updOutputLog");
    btn.disabled = true;
    btn.textContent = "正在更新...";
    logEl.classList.add("hidden");
    try {
      const res = await api("/api/system/update/pull", { method: "POST" });
      state.updateData = res.status;
      renderUpdatePanel();
      if (res.output) {
        logEl.textContent = res.output;
        logEl.classList.remove("hidden");
      }
      showToast(res.message, "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.innerHTML = `<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg> 拉取并更新`;
      renderUpdatePanel();
    }
  }

  function renderSettingsPanel() {
    const d = state.settingsData;
    if (!d) return;
    const s = d.settings;
    const c = d.connection;

    document.getElementById("settingsBindBadge").textContent = `监听 ${c.bind_host}:${c.port}`;

    // /admin badge & buttons
    const adminBadge = document.getElementById("adminAccessStatusBadge");
    adminBadge.className = `badge ${s.admin_access === "lan" ? "badge-late" : "badge-not_started"}`;
    adminBadge.textContent = s.admin_access === "lan" ? "开放局域网" : "仅本机";
    document.getElementById("adminAccessHint").textContent =
      s.admin_access === "lan"
        ? "当前同局域网设备均可访问 /admin 管理后台与批量 API，请确保处于可信局域网环境。"
        : "仅允许本机 127.0.0.1 / localhost 访问管理端，局域网设备访问将被拒绝（403）。";

    document.querySelectorAll("[data-set-admin-access]").forEach((btn) => {
      const val = btn.dataset.setAdminAccess;
      btn.className = "scope-btn";
      if (val === s.admin_access) {
        btn.classList.add("active", val === "lan" ? "active-lan-warn" : "active-local");
      }
    });

    // /attend badge & buttons
    const attendBadge = document.getElementById("attendAccessStatusBadge");
    attendBadge.className = `badge ${s.attend_access === "lan" ? "badge-in_progress" : "badge-ended"}`;
    attendBadge.textContent = s.attend_access === "lan" ? "开放局域网" : "仅本机";
    document.getElementById("attendAccessHint").textContent =
      s.attend_access === "lan"
        ? "允许同局域网设备通过局域网 IP 访问 /attend 并输入课程 Key 完成签到。"
        : "已暂停局域网签到，当前仅本机可打开 /attend 签到页，局域网访问将返回 403。";

    document.querySelectorAll("[data-set-attend-access]").forEach((btn) => {
      const val = btn.dataset.setAttendAccess;
      btn.className = "scope-btn";
      if (val === s.attend_access) {
        btn.classList.add("active", val === "lan" ? "active-lan" : "active-local");
      }
    });

    // Admin Token status
    const tokenMaskedEl = document.getElementById("settingsTokenMasked");
    const tokenStatusBadge = document.getElementById("settingsTokenStatusBadge");
    if (tokenMaskedEl) tokenMaskedEl.textContent = s.admin_token_masked || "****";
    if (tokenStatusBadge) {
      if (s.using_default_token) {
        tokenStatusBadge.className = "badge badge-late";
        tokenStatusBadge.textContent = "默认 Token，建议修改";
      } else {
        tokenStatusBadge.className = "badge badge-normal";
        tokenStatusBadge.textContent = "已自定义 Token";
      }
    }

    // Endpoints table
    const rows = [
      {
        name: "本机回环 (Loopback)",
        ip: "127.0.0.1",
        attendUrl: c.local_attend_url,
        adviceUrl: c.local_advice_url || c.local_attend_url.replace(/\/attend$/, "/advice"),
        adminUrl: c.local_admin_url,
        isLocal: true,
        recommended: false,
      },
      ...(c.lan_interfaces || []).map((it) => ({
        name: it.name,
        ip: it.ip,
        attendUrl: it.attend_url,
        adviceUrl: it.advice_url || it.attend_url.replace(/\/attend$/, "/advice"),
        adminUrl: it.admin_url,
        isLocal: false,
        recommended: Boolean(it.is_recommended),
      })),
    ];

    const tbody = document.getElementById("settingsEndpointsBody");
    tbody.innerHTML = rows
      .map((row) => {
        const attendAllowed = row.isLocal || s.attend_access === "lan";
        const adminAllowed = row.isLocal || s.admin_access === "lan";
        return `
        <tr>
          <td>
            <strong>${escapeHtml(row.name)}</strong>
            ${row.recommended ? `<span class="badge badge-normal" style="margin-left:6px; font-size:10.5px;">推荐</span>` : ""}
          </td>
          <td class="mono">${escapeHtml(row.ip)}</td>
          <td>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="mono" style="font-size:12.2px; color:${attendAllowed ? "var(--ink)" : "var(--ink-faint)"};">${escapeHtml(row.attendUrl)}</span>
              ${
                attendAllowed
                  ? `<button class="btn btn-sm" data-settings-copy="${escapeHtml(row.attendUrl)}" data-copy-label="签到地址" type="button">复制</button>`
                  : `<span class="badge badge-unmarked">已限制仅本机</span>`
              }
            </div>
          </td>
          <td>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="mono" style="font-size:12.2px; color:${attendAllowed ? "var(--ink)" : "var(--ink-faint)"};">${escapeHtml(row.adviceUrl)}</span>
              ${
                attendAllowed
                  ? `<button class="btn btn-sm" data-settings-copy="${escapeHtml(row.adviceUrl)}" data-copy-label="建议箱地址" type="button">复制</button>`
                  : `<span class="badge badge-unmarked">已限制仅本机</span>`
              }
            </div>
          </td>
          <td>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="mono" style="font-size:12.2px; color:${adminAllowed ? "var(--ink)" : "var(--ink-faint)"};">${escapeHtml(row.adminUrl)}</span>
              ${
                adminAllowed
                  ? `<button class="btn btn-sm" data-settings-copy="${escapeHtml(row.adminUrl)}" data-copy-label="管理地址" type="button">复制</button>`
                  : `<span class="badge badge-unmarked">仅本机可访问</span>`
              }
            </div>
          </td>
        </tr>
      `;
      })
      .join("");

    tbody.querySelectorAll("[data-settings-copy]").forEach((btn) => {
      btn.addEventListener("click", () => copyText(btn.dataset.settingsCopy, btn.dataset.copyLabel));
    });
  }

  async function updateRouteAccess(patch) {
    if (patch.admin_access === "lan" && state.settingsData?.settings?.admin_access !== "lan") {
      if (!confirm("确认将 /admin 管理后台与管理 API 开放给局域网？访问时仍需通过管理员 Token 鉴权，请确保已修改默认 Token。")) {
        return;
      }
    }
    try {
      const updated = await api("/api/system/settings", { method: "PUT", body: patch });
      state.settingsData = updated;
      updateTopbarSecurityBadge(updated.settings);
      renderSettingsPanel();
      // Refresh storage list too because Data/settings.json was created/updated
      state.storageData = await api("/api/system/storage");
      renderStoragePanel();
      showToast("路由开放策略已更新并立即生效", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderStoragePanel() {
    const d = state.storageData;
    if (!d) return;
    const sum = d.summary;

    document.getElementById("storageDirHint").innerHTML =
      `数据目录：<code class="mono">${escapeHtml(d.data_dir)}</code> · ${escapeHtml(d.storage_format)}`;

    document.getElementById("st-total-size").textContent = sum.total_size_human;
    document.getElementById("st-total-files").textContent = `共 ${sum.total_files} 个明文 JSON 文件`;

    document.getElementById("st-groups-count").textContent = `${sum.groups_file_count} 个`;
    document.getElementById("st-groups-sub").textContent =
      `${sum.total_members} 名成员 · ${sum.groups_size_human}`;

    document.getElementById("st-courses-count").textContent = `${sum.courses_file_count} 个`;
    document.getElementById("st-courses-sub").textContent =
      `${sum.total_attendance_records} 条签到记录 · ${sum.courses_size_human}`;

    document.getElementById("st-disk-free").textContent = sum.disk_free_human;
    document.getElementById("st-disk-pct").textContent = `已用 ${sum.disk_used_percent}%`;
    document.getElementById("st-disk-bar-fill").style.width = `${Math.min(sum.disk_used_percent, 100)}%`;
    document.getElementById("st-disk-sub").textContent =
      `已用 ${sum.disk_used_human} / 共 ${sum.disk_total_human}`;

    const cat = state.storageCategoryFilter;
    const files = (d.files || []).filter((f) => !cat || f.category === cat);
    const tbody = document.getElementById("storageFilesBody");
    const emptyEl = document.getElementById("storageFilesEmpty");

    if (!files.length) {
      tbody.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    tbody.innerHTML = files
      .map((f) => {
        const badgeCls =
          f.category === "group"
            ? "badge-normal"
            : f.category === "course"
            ? "badge-not_started"
            : "badge-late";
        return `
        <tr class="tabular">
          <td class="mono" style="font-size:12.5px; font-weight:600;">${escapeHtml(f.relative_path)}</td>
          <td><span class="badge ${badgeCls}">${escapeHtml(f.category_label)}</span></td>
          <td><strong>${escapeHtml(f.label)}</strong></td>
          <td class="mono" style="font-size:12.2px; color:var(--ink-secondary);">${f.item_count} ${escapeHtml(f.item_unit)}</td>
          <td class="mono" style="font-size:12.2px;">${escapeHtml(f.size_human)}</td>
          <td class="mono" style="font-size:12px; color:var(--ink-muted);">${formatDateTime(f.modified_at)}</td>
          <td>
            <button class="btn btn-sm" data-preview-json="${escapeHtml(f.relative_path)}" type="button">查看明文</button>
          </td>
        </tr>
      `;
      })
      .join("");

    tbody.querySelectorAll("[data-preview-json]").forEach((btn) => {
      btn.addEventListener("click", () => openJsonPreview(btn.dataset.previewJson));
    });
  }

  async function openJsonPreview(relativePath) {
    try {
      const res = await api(`/api/system/storage/preview?path=${encodeURIComponent(relativePath)}`);
      state.jsonPreviewText = res.content;
      document.getElementById("jsonPreviewTitle").textContent = `Data/${res.relative_path}`;
      document.getElementById("jsonPreviewMeta").textContent =
        `大小：${res.size_human} · 最后修改：${formatDateTime(res.modified_at)}`;
      document.getElementById("jsonPreviewContent").textContent = res.content;
      openModal("jsonPreviewModal");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function switchSettingsPane(pane) {
    state.activeSettingsPane = pane;
    document.querySelectorAll("[data-settings-pane]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.settingsPane === pane);
    });
    ["connection", "verses", "update", "storage", "about"].forEach((key) => {
      const el = document.getElementById(`settings-pane-${key}`);
      if (el) el.classList.toggle("hidden", key !== pane);
    });
  }

  document.querySelectorAll("[data-settings-pane]").forEach((btn) => {
    btn.addEventListener("click", () => switchSettingsPane(btn.dataset.settingsPane));
  });

  document.querySelectorAll("[data-set-admin-access]").forEach((btn) => {
    btn.addEventListener("click", () => updateRouteAccess({ admin_access: btn.dataset.setAdminAccess }));
  });
  document.querySelectorAll("[data-set-attend-access]").forEach((btn) => {
    btn.addEventListener("click", () => updateRouteAccess({ attend_access: btn.dataset.setAttendAccess }));
  });
  document.getElementById("refreshSettingsBtn").addEventListener("click", () => loadSettingsAndStorage(false));
  document.getElementById("checkUpdateBtn").addEventListener("click", () => handleCheckRemoteUpdate());
  document.getElementById("pullUpdateBtn").addEventListener("click", () => handlePullRemoteUpdate());
  document.querySelectorAll("#storageFileFilters .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.storageCategoryFilter = btn.dataset.storageCat;
      document
        .querySelectorAll("#storageFileFilters .filter-pill")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderStoragePanel();
    });
  });
  document.getElementById("copyJsonPreviewBtn").addEventListener("click", () => {
    copyText(state.jsonPreviewText, "JSON 明文内容");
  });

  // Verse library event bindings
  document.querySelectorAll("[data-verses-enabled]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        state.versesData = await api("/api/system/verses/config", {
          method: "PUT",
          body: { enabled: btn.dataset.versesEnabled === "true" },
        });
        renderVersesPanel();
        showToast(
          state.versesData.enabled ? "已开启 /attend 滚动金句" : "已关闭 /attend 滚动金句",
          "success"
        );
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  document.getElementById("versesIntervalSelect").addEventListener("change", async (e) => {
    try {
      state.versesData = await api("/api/system/verses/config", {
        method: "PUT",
        body: { interval_seconds: Number(e.target.value) },
      });
      renderVersesPanel();
      showToast(`轮播间隔已更新为 ${e.target.value} 秒`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.querySelectorAll("[data-verses-shuffle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        state.versesData = await api("/api/system/verses/config", {
          method: "PUT",
          body: { shuffle: btn.dataset.versesShuffle === "true" },
        });
        renderVersesPanel();
        showToast(state.versesData.shuffle ? "已切换为随机轮播" : "已切换为顺序轮播", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  document.getElementById("versesSearchInput").addEventListener("input", () => {
    state.versesPage = 1;
    renderVersesTable();
  });
  document.getElementById("versesCategoryFilter").addEventListener("change", () => {
    state.versesPage = 1;
    renderVersesTable();
  });
  document.getElementById("versesPrevPageBtn").addEventListener("click", () => {
    state.versesPage -= 1;
    renderVersesTable();
  });
  document.getElementById("versesNextPageBtn").addEventListener("click", () => {
    state.versesPage += 1;
    renderVersesTable();
  });

  document.getElementById("newVerseBtn").addEventListener("click", () => {
    document.getElementById("verseModalTitle").textContent = "新增金句";
    document.getElementById("verseFormId").value = "";
    document.getElementById("verseCategoryInput").value = "安慰";
    document.getElementById("verseRefInput").value = "";
    document.getElementById("verseTextInput").value = "";
    openModal("verseModal");
  });

  document.getElementById("verseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("verseFormId").value;
    const payload = {
      category: document.getElementById("verseCategoryInput").value,
      reference: document.getElementById("verseRefInput").value,
      text: document.getElementById("verseTextInput").value,
    };
    try {
      if (id) {
        await api(`/api/system/verses/${id}`, { method: "PUT", body: payload });
        showToast("金句已更新", "success");
      } else {
        await api("/api/system/verses", { method: "POST", body: payload });
        showToast("金句已添加", "success");
      }
      closeModal("verseModal");
      await reloadVerses(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("batchVersesBtn").addEventListener("click", () => {
    document.getElementById("batchVerseTextarea").value = "";
    openModal("batchVerseModal");
  });

  document.getElementById("batchVerseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const lines = document
      .getElementById("batchVerseTextarea")
      .value.split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      showToast("请输入至少一行金句", "error");
      return;
    }
    const items = lines.map((line) => {
      const parts = line.split(/[|\t｜]+/).map((p) => p.trim());
      if (parts.length >= 3) {
        return { category: parts[0] || "综合", reference: parts[1], text: parts.slice(2).join(" ") };
      }
      if (parts.length === 2) {
        return { category: "综合", reference: parts[0], text: parts[1] };
      }
      return { category: "综合", reference: "", text: parts[0] };
    });
    try {
      const res = await api("/api/system/verses/batch", { method: "POST", body: { items } });
      showToast(`批量导入成功，新增 ${res.created_count} 条金句`, "success");
      closeModal("batchVerseModal");
      await reloadVerses(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("resetVersesBtn").addEventListener("click", async () => {
    if (!confirm("确认恢复默认 200 条金句库？自定义的增删改动将被重置。")) return;
    try {
      state.versesData = await api("/api/system/verses/reset", { method: "POST" });
      state.versesPage = 1;
      renderVersesPanel();
      showToast("已恢复默认 200 条金句库", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // ==================== ADVICES MANAGEMENT ====================
  function updateAdvicePendingBadge(pendingCount) {
    const badge = document.getElementById("advicesPendingBadge");
    if (!badge) return;
    if (pendingCount > 0) {
      badge.textContent = pendingCount > 99 ? "99+" : String(pendingCount);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  async function loadAdvices(silent = true) {
    const params = new URLSearchParams();
    if (state.adviceFilterStatus) params.set("status", state.adviceFilterStatus);
    if (state.adviceFilterAnonymous) params.set("anonymous", state.adviceFilterAnonymous);
    const kw = document.getElementById("adviceSearchInput")?.value.trim();
    if (kw) params.set("search", kw);
    const qs = params.toString() ? `?${params.toString()}` : "";

    try {
      const data = await api(`/api/admin/advices${qs}`);
      state.advices = data.items || [];
      state.adviceCounts = data.counts || { all: 0, pending: 0, reviewed: 0, adopted: 0 };
      renderAdvices();
      if (!silent) showToast("建议箱已刷新", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderAdvices() {
    const c = state.adviceCounts;
    for (const k of ["all", "pending", "reviewed", "adopted"]) {
      const val = c[k] ?? 0;
      const kpi = document.getElementById(`adv-kpi-${k}`);
      if (kpi) kpi.textContent = val;
      const cnt = document.getElementById(`adv-count-${k}`);
      if (cnt) cnt.textContent = val;
    }
    updateAdvicePendingBadge(c.pending || 0);

    const listEl = document.getElementById("advicesList");
    const emptyEl = document.getElementById("advicesEmpty");
    if (!listEl || !emptyEl) return;

    if (!state.advices.length) {
      listEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");

    const statusBadgeClass = {
      pending: "badge-late",
      reviewed: "badge-not_started",
      adopted: "badge-normal",
    };

    listEl.innerHTML = state.advices
      .map((item) => {
        const authorBadge = item.is_anonymous
          ? `<span class="badge badge-unmarked">匿名提交</span>`
          : `<span class="badge badge-leave">实名：${escapeHtml(item.author_name || "未署名")}${item.contact ? ` · ${escapeHtml(item.contact)}` : ""}</span>`;
        return `
        <article class="advice-card status-${escapeHtml(item.status)}" data-advice-card="${item.id}">
          <div class="advice-card-head">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="badge ${statusBadgeClass[item.status] || "badge-unmarked"}">${escapeHtml(item.status_label)}</span>
              <span class="badge badge-not_started">${escapeHtml(item.category)}</span>
              ${authorBadge}
              <span class="mono" style="font-size:11.5px; color:var(--ink-faint);">#${item.id}</span>
            </div>
            <div class="mono" style="font-size:12px; color:var(--ink-muted);">
              ${formatDateTime(item.created_at)}${item.client_ip ? ` · ${escapeHtml(item.client_ip)}` : ""}
            </div>
          </div>

          <div class="advice-content-box">${escapeHtml(item.content)}</div>

          <div class="advice-admin-bar">
            <div class="scope-switch" role="group" aria-label="建议处理状态">
              <button type="button" class="scope-btn ${item.status === "pending" ? "active active-lan-warn" : ""}" data-adv-set-status="${item.id}" data-status-val="pending">待查看</button>
              <button type="button" class="scope-btn ${item.status === "reviewed" ? "active active-local" : ""}" data-adv-set-status="${item.id}" data-status-val="reviewed">已阅</button>
              <button type="button" class="scope-btn ${item.status === "adopted" ? "active active-lan" : ""}" data-adv-set-status="${item.id}" data-status-val="adopted">已采纳</button>
            </div>

            <div class="advice-note-row">
              <input class="input" data-adv-note-input="${item.id}" value="${escapeHtml(item.admin_note || "")}" placeholder="填写管理员处理备注或回复记录..." style="padding:6px 10px; font-size:12.5px;" />
              <button class="btn btn-sm" data-adv-save-note="${item.id}" type="button">保存备注</button>
              <button class="btn btn-danger btn-sm" data-adv-delete="${item.id}" type="button">删除</button>
            </div>
          </div>
        </article>
      `;
      })
      .join("");

    listEl.querySelectorAll("[data-adv-set-status]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.advSetStatus);
        const nextStatus = btn.dataset.statusVal;
        try {
          await api(`/api/admin/advices/${id}`, {
            method: "PATCH",
            body: { status: nextStatus },
          });
          await loadAdvices(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    listEl.querySelectorAll("[data-adv-save-note]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.advSaveNote);
        const input = listEl.querySelector(`[data-adv-note-input="${id}"]`);
        try {
          await api(`/api/admin/advices/${id}`, {
            method: "PATCH",
            body: { admin_note: input ? input.value : "" },
          });
          showToast("管理员备注已保存", "success");
          await loadAdvices(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    listEl.querySelectorAll("[data-adv-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.advDelete);
        if (!confirm(`确定删除建议 #${id}？`)) return;
        try {
          await api(`/api/admin/advices/${id}`, { method: "DELETE" });
          showToast("建议已删除", "success");
          await loadAdvices(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  document.querySelectorAll("#adviceStatusFilters .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.adviceFilterStatus = btn.dataset.advStatus;
      document
        .querySelectorAll("#adviceStatusFilters .filter-pill")
        .forEach((b) => b.classList.toggle("active", b === btn));
      loadAdvices(true);
    });
  });

  document.getElementById("adviceAnonFilter").addEventListener("change", (e) => {
    state.adviceFilterAnonymous = e.target.value;
    loadAdvices(true);
  });

  document.getElementById("adviceSearchInput").addEventListener("input", () => loadAdvices(true));
  document.getElementById("refreshAdvicesBtn").addEventListener("click", () => loadAdvices(false));
  document.getElementById("copyAdviceUrlBtn").addEventListener("click", () => {
    copyText(state.lanBaseAdviceUrl, "手机端建议箱地址");
  });

  // ==================== ADMIN TOKEN AUTH & SETTINGS FORM ====================
  function wirePasswordToggle(btnId, inputId) {
    const btn = document.getElementById(btnId);
    const inp = document.getElementById(inputId);
    if (!btn || !inp) return;
    btn.addEventListener("click", () => {
      const showing = inp.type === "text";
      inp.type = showing ? "password" : "text";
      btn.textContent = showing ? "显示" : "隐藏";
    });
  }

  wirePasswordToggle("toggleLoginTokenVisBtn", "adminTokenLoginInput");
  wirePasswordToggle("toggleSettingsTokenVisBtn", "newAdminTokenInput");

  document.getElementById("adminLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("adminTokenLoginInput");
    const submitBtn = document.getElementById("adminLoginSubmitBtn");
    const errEl = document.getElementById("adminLoginError");
    const token = input.value.trim();
    if (!token) return;

    submitBtn.disabled = true;
    submitBtn.textContent = "验证中...";
    errEl.classList.add("hidden");
    try {
      await api("/api/auth/login", { method: "POST", body: { token } });
      input.value = "";
      hideAuthOverlay();
      showToast("鉴权通过，欢迎进入管理后台", "success");
      await bootDashboard();
    } catch (err) {
      errEl.textContent = err.message || "Token 验证失败";
      errEl.classList.remove("hidden");
      input.select();
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "验证并进入后台";
    }
  });

  document.getElementById("adminLogoutBtn").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    state.booted = false;
    showAuthOverlay("");
    showToast("已退出管理员登录", "info");
  });

  document.getElementById("adminTokenForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("newAdminTokenInput");
    const nextToken = input.value.trim();
    if (nextToken.length < 4) {
      showToast("管理员 Token 长度至少为 4 位", "error");
      return;
    }
    try {
      const updated = await api("/api/system/settings", {
        method: "PUT",
        body: { admin_token: nextToken },
      });
      state.settingsData = updated;
      input.value = "";
      renderSettingsPanel();
      state.storageData = await api("/api/system/storage");
      renderStoragePanel();
      showToast("管理员鉴权 Token 已更新并即时生效", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // ==================== 10s AUTO REFRESH & AUTH BOOT ====================
  function updateAutoRefreshPill() {
    const btn = document.getElementById("courseAutoRefreshBtn");
    const label = document.getElementById("courseAutoRefreshLabel");
    if (!btn || !label) return;
    btn.classList.toggle("paused", !state.courseAutoRefresh);
    label.textContent = state.courseAutoRefresh
      ? `自动刷新 ${state.autoRefreshCountdown}s`
      : "自动刷新已暂停";
  }

  document.getElementById("courseAutoRefreshBtn").addEventListener("click", () => {
    state.courseAutoRefresh = !state.courseAutoRefresh;
    state.autoRefreshCountdown = 10;
    updateAutoRefreshPill();
    showToast(state.courseAutoRefresh ? "已开启课程页 10 秒定时刷新" : "已暂停定时刷新", "info");
  });

  async function bootDashboard() {
    state.booted = true;
    await Promise.all([
      loadSystemInfo(true),
      loadCourses(),
      loadGroups(),
      loadAdvices(true),
    ]);
    if (state.activeTab === "overview") loadOverview(true);
    if (state.activeTab === "settings") loadSettingsAndStorage(true);
  }

  async function checkAuthAndBoot() {
    startClock();
    updateAutoRefreshPill();
    try {
      const status = await api("/api/auth/status");
      const hintEl = document.getElementById("authDefaultHint");
      if (hintEl && status.using_default_token === false) {
        hintEl.textContent = "请输入您自定义的管理员 Token 以登录管理控制台。";
      }
      if (status.authenticated) {
        hideAuthOverlay();
        await bootDashboard();
      } else {
        showAuthOverlay("");
      }
    } catch (err) {
      showAuthOverlay(err.message || "无法连接鉴权服务");
    }
  }

  checkAuthAndBoot();

  // 1-second ticker driving precise 10s auto-refresh while staying on Courses / Overview / Advices
  setInterval(() => {
    if (!state.authenticated) return;
    if (document.visibilityState !== "visible") return;
    if (!state.courseAutoRefresh) return;

    const modalOpen = !document.getElementById("attendanceModal").classList.contains("hidden");
    const annModalOpen = !document.getElementById("courseAnnotationsModal").classList.contains("hidden");
    const onWatchableTab =
      state.activeTab === "courses" ||
      state.activeTab === "overview" ||
      state.activeTab === "advices";
    if (!onWatchableTab && !modalOpen && !annModalOpen) return;

    state.autoRefreshCountdown -= 1;
    if (state.autoRefreshCountdown <= 0) {
      state.autoRefreshCountdown = 10;
      if (state.activeTab === "courses") loadCourses();
      if (state.activeTab === "overview") loadOverview(true);
      if (state.activeTab === "advices") loadAdvices(true);
      if (modalOpen) refreshAttendanceDetail();
      if (annModalOpen && !state.standaloneAnnDirty) refreshStandaloneAnnotations(false);
    }
    updateAutoRefreshPill();
  }, 1000);
})();
