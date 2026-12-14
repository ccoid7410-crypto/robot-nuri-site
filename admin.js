(function boot() {
  // 브라우저 캐시에 남은 옛 shared.js(localStorage 버전)가 로드된 경우, 새 파일을 받아 다시 시작
  if (!window.RobotNuri || typeof window.RobotNuri.adminFetch !== "function") {
    if (boot.retried) {
      alert("페이지 파일이 오래되었습니다. Ctrl+F5로 새로고침해 주세요.");
      return;
    }
    boot.retried = true;
    const s = document.createElement("script");
    s.src = `./shared.js?fresh=${Date.now()}`;
    s.onload = () => boot();
    document.head.appendChild(s);
    return;
  }

  const {
    apiFetch,
    adminFetch,
    setAdminToken,
    formatDateTime,
    escapeHtml,
    exportRegistrationsCSV,
  } = window.RobotNuri;

  let dashboard = null;

  // Auth DOM
  const authGate = document.getElementById("auth-gate");
  const setupForm = document.getElementById("setup-form");
  const loginForm = document.getElementById("login-form");
  const setupPw = document.getElementById("setup-pw");
  const setupPwConfirm = document.getElementById("setup-pw-confirm");
  const setupError = document.getElementById("setup-error");
  const loginPw = document.getElementById("login-pw");
  const loginError = document.getElementById("login-error");
  const adminDashboard = document.getElementById("admin-dashboard");
  const logoutBtn = document.getElementById("logout-btn");

  // Dashboard DOM
  const statTeams = document.getElementById("stat-teams");
  const statPeople = document.getElementById("stat-people");
  const statChecked = document.getElementById("stat-checked");
  const statAssign = document.getElementById("stat-assign");

  const lotteryPill = document.getElementById("lottery-pill");
  const lotteryStatusDesc = document.getElementById("lottery-status-desc");
  const deadlineInput = document.getElementById("deadline-input");
  const saveDeadlineBtn = document.getElementById("save-deadline-btn");
  const runLotteryBtn = document.getElementById("run-lottery-btn");
  const reopenBtn = document.getElementById("reopen-btn");
  const adminLotterySummary = document.getElementById("admin-lottery-summary");

  const adminSlotGrid = document.getElementById("admin-slot-grid");
  const clearSlotFilterBtn = document.getElementById("clear-slot-filter-btn");
  const listCountDesc = document.getElementById("list-count-desc");

  const searchInput = document.getElementById("search-input");
  const slotFilter = document.getElementById("slot-filter");
  const modeFilter = document.getElementById("mode-filter");
  const adminTbody = document.getElementById("admin-tbody");

  const exportCsvBtn = document.getElementById("export-csv-btn");
  const resetAllBtn = document.getElementById("reset-all-btn");

  async function renderAuthState() {
    try {
      const status = await adminFetch("/api/admin/auth-status");
      if (status.authenticated) {
        authGate.classList.add("is-hidden");
        adminDashboard.classList.remove("is-hidden");
        await loadDashboard();
        return;
      }

      setAdminToken("");
      adminDashboard.classList.add("is-hidden");
      authGate.classList.remove("is-hidden");

      if (!status.hasPassword) {
        setupForm.classList.remove("is-hidden");
        loginForm.classList.add("is-hidden");
        setupPw.focus();
      } else {
        setupForm.classList.add("is-hidden");
        loginForm.classList.remove("is-hidden");
        loginPw.focus();
      }
    } catch (err) {
      alert(err.message || "서버 연결에 실패했습니다.");
    }
  }

  function populateSlotFilter() {
    if (!dashboard || slotFilter.options.length > 1) return;
    dashboard.slots.forEach((slot) => {
      const opt = document.createElement("option");
      opt.value = slot.id;
      opt.textContent = `${slot.label} (${slot.time})`;
      slotFilter.appendChild(opt);
    });
  }

  function getSlotById(slotId) {
    if (!dashboard) return null;
    return dashboard.slots.find((s) => s.id === slotId) || null;
  }

  function getAssignmentStatusMap() {
    const map = new Map();
    if (!dashboard || !dashboard.assignments || !dashboard.assignments.slots) {
      return map;
    }

    Object.values(dashboard.assignments.slots).forEach((slotRes) => {
      (slotRes.winners || []).forEach((w) => {
        map.set(w.id, { status: "win", label: "당첨" });
      });
      (slotRes.waitlisted || []).forEach((item) => {
        if (item && item.entry) {
          map.set(item.entry.id, { status: "lose", label: item.reason || "미당첨" });
        }
      });
    });
    return map;
  }

  function renderStats() {
    const { registrations, settings, assignments } = dashboard;
    const totalTeams = registrations.length;
    const totalPeople = registrations.reduce(
      (sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 1),
      0
    );
    const checkedTeams = registrations.filter((r) => Boolean(r.checkedIn)).length;

    statTeams.textContent = `${totalTeams}건`;
    statPeople.textContent = `${totalPeople}명`;
    statChecked.textContent = `${checkedTeams}건`;
    statAssign.textContent = assignments
      ? `${assignments.totalWinners}팀 배정`
      : settings.isClosed
      ? "마감됨"
      : "접수 중";
  }

  function renderLotterySection() {
    const { settings, assignments } = dashboard;
    deadlineInput.value = settings.deadline || "";

    if (settings.isClosed) {
      lotteryPill.textContent = "마감 · 배정 공개 중";
      lotteryPill.classList.add("is-full");
      lotteryStatusDesc.textContent =
        "신청이 마감되어 신청 페이지에 최종 랜덤 배정 표가 공개되어 있습니다.";
      runLotteryBtn.textContent = "랜덤 배정 다시 추첨";
      reopenBtn.disabled = false;
    } else {
      lotteryPill.textContent = "접수 중";
      lotteryPill.classList.remove("is-full");
      lotteryStatusDesc.textContent = `마감 기한(${formatDateTime(settings.deadline)})이 지나거나 즉시 마감 시 랜덤 배정 표가 공개됩니다.`;
      runLotteryBtn.textContent = "즉시 마감 및 랜덤 배정 실행";
      reopenBtn.disabled = !assignments && !settings.manualClosed;
    }

    if (assignments) {
      adminLotterySummary.classList.remove("is-hidden");
      adminLotterySummary.innerHTML = `
        <strong>배정 완료</strong> (${formatDateTime(assignments.createdAt)}) —
        전체 <strong>${assignments.totalApplications}건</strong> 중
        <strong>${assignments.totalWinners}팀</strong> 당첨 (1인 최대 1회 당첨 제한 적용)
      `;
    } else {
      adminLotterySummary.classList.add("is-hidden");
      adminLotterySummary.innerHTML = "";
    }
  }

  function renderSlotOverview() {
    const activeSlot = slotFilter.value;
    adminSlotGrid.innerHTML = "";

    dashboard.slots.forEach((slot) => {
      const used = dashboard.registrations.filter((r) => r.slotId === slot.id).length;
      const isOver = used > slot.capacity;
      const isSelected = activeSlot === slot.id;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "admin-slot-card" +
        (isSelected ? " is-selected" : "") +
        (isOver ? " is-full" : "");
      btn.innerHTML = `
        <span class="admin-slot-top">
          <strong>${slot.label}</strong>
          <span class="mono">${used}/${slot.capacity}</span>
        </span>
        <span class="admin-slot-time">${slot.time}${isOver ? " · 추첨" : ""}</span>
      `;

      btn.addEventListener("click", () => {
        slotFilter.value = slotFilter.value === slot.id ? "all" : slot.id;
        renderSlotOverview();
        renderTable();
      });

      adminSlotGrid.appendChild(btn);
    });
  }

  function getFilteredList() {
    const q = searchInput.value.trim().toLowerCase();
    const slotVal = slotFilter.value;
    const modeVal = modeFilter.value;

    return dashboard.registrations.filter((entry) => {
      if (slotVal !== "all" && entry.slotId !== slotVal) return false;
      if (modeVal !== "all" && entry.mode !== modeVal) return false;
      if (q) {
        const hit =
          (entry.participants || []).some(
            (p) =>
              String(p.studentId || "").toLowerCase().includes(q) ||
              String(p.name || "").toLowerCase().includes(q)
          ) || String(entry.ticketNo || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }

  function renderTable() {
    const rows = getFilteredList();
    const statusMap = getAssignmentStatusMap();
    listCountDesc.textContent = `표시 ${rows.length}건 / 전체 ${dashboard.registrations.length}건`;

    if (rows.length === 0) {
      adminTbody.innerHTML =
        '<tr><td colspan="8" class="empty-cell">조건에 맞는 신청 내역이 없습니다.</td></tr>';
      return;
    }

    adminTbody.innerHTML = rows
      .map((entry) => {
        const slot = getSlotById(entry.slotId);
        const p1 = entry.participants[0];
        const p2 = entry.participants[1];
        const checked = Boolean(entry.checkedIn);
        const assignInfo = statusMap.get(entry.id);

        let assignHtml = '<span class="badge-wait">추첨 대기</span>';
        if (assignInfo) {
          assignHtml =
            assignInfo.status === "win"
              ? '<span class="badge-win">당첨</span>'
              : `<span class="badge-lose">${escapeHtml(assignInfo.label)}</span>`;
        }

        return `
          <tr class="${checked ? "is-checked-row" : ""}">
            <td class="mono">${escapeHtml(entry.ticketNo)}</td>
            <td>${slot ? `${slot.label} <span class="mono">${slot.time}</span>` : entry.slotId}</td>
            <td>${entry.mode === "pair" ? "2인 페어" : "1인 개인"}</td>
            <td>${p1 ? `<span class="mono">${escapeHtml(p1.studentId)}</span> ${escapeHtml(p1.name)}` : "-"}</td>
            <td>${p2 ? `<span class="mono">${escapeHtml(p2.studentId)}</span> ${escapeHtml(p2.name)}` : "-"}</td>
            <td>${assignHtml}</td>
            <td>
              <button
                type="button"
                class="btn-small ${checked ? "btn-checked" : ""}"
                data-toggle-id="${entry.id}"
              >
                ${checked ? "완료" : "대기"}
              </button>
            </td>
            <td>
              <button type="button" class="btn-small btn-danger-outline" data-del-id="${entry.id}">
                삭제
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function applyDashboardData(data) {
    dashboard = data;
    populateSlotFilter();
    renderLotterySection();
    renderStats();
    renderSlotOverview();
    renderTable();
  }

  async function loadDashboard(silent = false) {
    try {
      const data = await adminFetch("/api/admin/dashboard");
      applyDashboardData(data);
    } catch (err) {
      if (err.status === 401) {
        setAdminToken("");
        renderAuthState();
      } else if (!silent) {
        alert(err.message);
      }
    }
  }

  // Auth Events
  setupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    setupError.textContent = "";
    const pw = setupPw.value;
    const confirmPw = setupPwConfirm.value;

    if (pw.length < 4) {
      setupError.textContent = "암호는 4자 이상으로 입력해 주세요.";
      setupPw.focus();
      return;
    }
    if (pw !== confirmPw) {
      setupError.textContent = "입력한 두 암호가 일치하지 않습니다.";
      setupPwConfirm.focus();
      return;
    }

    try {
      const res = await apiFetch("/api/admin/setup", {
        method: "POST",
        body: JSON.stringify({ password: pw }),
      });
      setAdminToken(res.token);
      setupForm.reset();
      await renderAuthState();
    } catch (err) {
      setupError.textContent = err.message;
    }
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.textContent = "";
    try {
      const res = await apiFetch("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password: loginPw.value }),
      });
      setAdminToken(res.token);
      loginForm.reset();
      await renderAuthState();
    } catch (err) {
      loginError.textContent = err.message;
      loginPw.select();
    }
  });

  logoutBtn.addEventListener("click", async () => {
    try {
      await adminFetch("/api/admin/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setAdminToken("");
    renderAuthState();
  });

  // Lottery & Deadline Events
  saveDeadlineBtn.addEventListener("click", async () => {
    if (!deadlineInput.value) {
      alert("마감 기한을 선택해 주세요.");
      return;
    }
    try {
      const data = await adminFetch("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ deadline: deadlineInput.value }),
      });
      applyDashboardData(data);
      alert("신청 마감 기한이 저장되었습니다.");
    } catch (err) {
      alert(err.message);
    }
  });

  runLotteryBtn.addEventListener("click", async () => {
    if (!dashboard || dashboard.registrations.length === 0) {
      alert("신청 내역이 없어 배정할 수 없습니다.");
      return;
    }
    if (
      dashboard.assignments &&
      !confirm("랜덤 배정을 다시 추첨할까요? 기존 배정 결과는 덮어씌워집니다.")
    ) {
      return;
    }
    try {
      const data = await adminFetch("/api/admin/lottery/run", { method: "POST" });
      applyDashboardData(data);
    } catch (err) {
      alert(err.message);
    }
  });

  reopenBtn.addEventListener("click", async () => {
    if (!confirm("배정 결과를 초기화하고 접수를 재개할까요?")) return;
    try {
      const data = await adminFetch("/api/admin/lottery/reopen", { method: "POST" });
      applyDashboardData(data);
    } catch (err) {
      alert(err.message);
    }
  });

  // Table Events
  searchInput.addEventListener("input", renderTable);
  slotFilter.addEventListener("change", () => {
    renderSlotOverview();
    renderTable();
  });
  modeFilter.addEventListener("change", renderTable);

  clearSlotFilterBtn.addEventListener("click", () => {
    slotFilter.value = "all";
    renderSlotOverview();
    renderTable();
  });

  adminTbody.addEventListener("click", async (e) => {
    const toggleBtn = e.target.closest("[data-toggle-id]");
    if (toggleBtn) {
      const id = toggleBtn.dataset.toggleId;
      try {
        const data = await adminFetch(
          `/api/admin/registrations/${encodeURIComponent(id)}/checkin`,
          { method: "PATCH" }
        );
        applyDashboardData(data);
      } catch (err) {
        alert(err.message);
      }
      return;
    }

    const delBtn = e.target.closest("[data-del-id]");
    if (delBtn) {
      const id = delBtn.dataset.delId;
      if (!confirm("이 신청 내역을 삭제할까요?")) return;
      try {
        const data = await adminFetch(
          `/api/admin/registrations/${encodeURIComponent(id)}`,
          { method: "DELETE" }
        );
        applyDashboardData(data);
      } catch (err) {
        alert(err.message);
      }
    }
  });

  exportCsvBtn.addEventListener("click", () => {
    if (dashboard) {
      exportRegistrationsCSV(dashboard.registrations, dashboard.slots);
    }
  });

  resetAllBtn.addEventListener("click", async () => {
    if (!dashboard || (dashboard.registrations.length === 0 && !dashboard.assignments)) {
      return;
    }
    if (!confirm("서버 DB에 저장된 모든 신청 내역과 배정 결과를 삭제할까요?")) return;
    try {
      const data = await adminFetch("/api/admin/registrations", { method: "DELETE" });
      applyDashboardData(data);
    } catch (err) {
      alert(err.message);
    }
  });

  // 다른 기기에서 들어온 신청이 바로 보이도록 대시보드를 주기적으로 새로고침
  setInterval(() => {
    if (document.hidden) return;
    if (adminDashboard.classList.contains("is-hidden")) return;
    loadDashboard(true);
  }, 5000);

  renderAuthState();
})();
