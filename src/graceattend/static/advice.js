/* GraceAttend Mobile-First Advice Submission Logic */
(() => {
  const state = {
    isAnonymous: true,
    category: "聚会体验",
  };

  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function syncModeUI() {
    document.querySelectorAll("[data-anon-mode]").forEach((btn) => {
      const isAnon = btn.dataset.anonMode === "true";
      btn.classList.toggle("active", isAnon === state.isAnonymous);
    });
    document.getElementById("namedFields").classList.toggle("hidden", state.isAnonymous);
    document.getElementById("adviceAuthorInput").required = !state.isAnonymous;
    document.getElementById("anonPrivacyNote").textContent = state.isAnonymous
      ? "当前为匿名提交模式，系统不会记录您的姓名，可安心畅言。"
      : "当前为实名提交模式，您的姓名与联系方式仅管理员后台可见，便于后续跟进。";
  }

  document.querySelectorAll("[data-anon-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.isAnonymous = btn.dataset.anonMode === "true";
      syncModeUI();
    });
  });

  document.querySelectorAll("#adviceCatGrid .cat-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.category = btn.dataset.cat;
      document
        .querySelectorAll("#adviceCatGrid .cat-chip")
        .forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  const contentInput = document.getElementById("adviceContentInput");
  contentInput.addEventListener("input", () => {
    document.getElementById("adviceCharCount").textContent = String(contentInput.value.length);
  });

  document.getElementById("adviceForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("submitAdviceBtn");
    const content = contentInput.value.trim();
    if (content.length < 2) {
      showToast("建议内容请至少填写 2 个字", "error");
      return;
    }
    const authorName = document.getElementById("adviceAuthorInput").value.trim();
    if (!state.isAnonymous && !authorName) {
      showToast("实名提交请填写您的姓名", "error");
      return;
    }

    btn.disabled = true;
    btn.textContent = "正在提交...";
    try {
      const res = await fetch("/api/advice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          is_anonymous: state.isAnonymous,
          author_name: state.isAnonymous ? "" : authorName,
          contact: state.isAnonymous ? "" : document.getElementById("adviceContactInput").value.trim(),
          category: state.category,
          content,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = Array.isArray(data.detail)
          ? data.detail.map((d) => d.msg).join("; ")
          : data.detail || `提交失败 (${res.status})`;
        throw new Error(msg);
      }

      document.getElementById("adviceFormPane").classList.add("hidden");
      document.getElementById("adviceSuccessPane").classList.remove("hidden");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "提交建议";
    }
  });

  document.getElementById("submitAnotherBtn").addEventListener("click", () => {
    contentInput.value = "";
    document.getElementById("adviceCharCount").textContent = "0";
    document.getElementById("adviceSuccessPane").classList.add("hidden");
    document.getElementById("adviceFormPane").classList.remove("hidden");
    contentInput.focus();
  });

  syncModeUI();
})();
