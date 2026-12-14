(() => {
  const {
    TIME_SLOTS,
    loadSettings,
    saveSettings,
    isDeadlinePassed,
    loadRegistrations,
    saveRegistrations,
    loadAssignments,
    saveAssignments,
    clearAssignments,
    getSlotById,
    getSlotCount,
    formatDateTime,
    escapeHtml,
    runRandomAssignment,
    hasAdminPassword,
    setAdminPassword,
    verifyAdminPassword,
    isAdminLoggedIn,
    logoutAdmin,
    exportRegistrationsCSV,
  } = window.RobotNuri;

  let registrations = loadRegistrations();
  let settings = loadSettings();
  let assignments = loadAssignments();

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

  function renderAuthState() {
    if (isAdminLoggedIn()) {
      authGate.classList.add("is-hidden");
      adminDashboard.classList.remove("is-hidden");
      populateSlotFilter();
      refreshAll();
      return;
    }

    adminDashboard.classList.add("is-hidden");
    authGate.classList.remove("is-hidden");

    if (!hasAdminPassword()) {
      setupForm.classList.remove("is-hidden");
      loginForm.classList.add("is-hidden");
      setupPw.focus();
    } else {
      setupForm.classList.add("is-hidden");
      loginForm.classList.remove("is-hidden");
      loginPw.focus();
    }
  }

  function populateSlotFilter() {
    if (slotFilter.options.length > 1) return;
    TIME_SLOTS.forEach((slot) => {
      const opt = document.createElement("option");
      opt.value = slot.id;
      opt.textContent = `${slot.label} (${slot.time})`;
      slotFilter.appendChild(opt);
    });
  }

  function getAssignmentStatusMap() {
    const map = new Map();
    if (!assignments || !assignments.slots) return map;

    Object.values(assignments.slots).forEach((slotRes) => {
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
    const totalTeams = registrations.length;
    const totalPeople = registrations.reduce(
      (sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 1),
      0
    );
    const checkedTeams = registrations.filter((r) => Boolean(r.checkedIn)).length;
    const closed = isDeadlinePassed(settings);

    statTeams.textContent = `${totalTeams}건`;
    statPeople.textContent = `${totalPeople}명`;
    statChecked.textContent = `${checkedTeams}건`;
    statAssign.textContent = assignments
      ? `${assignments.totalWinners}팀 배정`
      : closed
      ? "마감됨"
      : "접수 중";
  }

  function renderLotterySection() {
    settings = loadSettings();
    assignments = loadAssignments();
    const closed = isDeadlinePassed(settings);

    if (closed && !assignments) {
      assignments = runRandomAssignment(registrations);
      saveAssignments(assignments);
    }

    deadlineInput.value = settings.deadline || "";

    if (closed) {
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

    TIME_SLOTS.forEach((slot) => {
      const used = getSlotCount(registrations, slot.id);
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

    return registrations.filter((entry) => {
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
    listCountDesc.textContent = `표시 ${rows.length}건 / 전체 ${registrations.length}건`;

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

  function refreshAll() {
    registrations = loadRegistrations();
    renderLotterySection();
    renderStats();
    renderSlotOverview();
    renderTable();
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

    await setAdminPassword(pw);
    setupForm.reset();
    renderAuthState();
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.textContent = "";
    const ok = await verifyAdminPassword(loginPw.value);
    if (!ok) {
      loginError.textContent = "암호가 올바르지 않습니다.";
      loginPw.select();
      return;
    }
    loginForm.reset();
    renderAuthState();
  });

  logoutBtn.addEventListener("click", () => {
    logoutAdmin();
    renderAuthState();
  });

  // Lottery & Deadline Events
  saveDeadlineBtn.addEventListener("click", () => {
    if (!deadlineInput.value) {
      alert("마감 기한을 선택해 주세요.");
      return;
    }
    settings = {
      ...settings,
      deadline: deadlineInput.value,
    };
    saveSettings(settings);
    if (!isDeadlinePassed(settings)) {
      clearAssignments();
    }
    refreshAll();
    alert("신청 마감 기한이 저장되었습니다.");
  });

  runLotteryBtn.addEventListener("click", () => {
    if (registrations.length === 0) {
      alert("신청 내역이 없어 배정할 수 없습니다.");
      return;
    }
    if (assignments && !confirm("랜덤 배정을 다시 추첨할까요? 기존 배정 결과는 덮어씌워집니다.")) {
      return;
    }

    settings = { ...settings, manualClosed: true };
    saveSettings(settings);
    assignments = runRandomAssignment(registrations);
    saveAssignments(assignments);
    refreshAll();
  });

  reopenBtn.addEventListener("click", () => {
    if (!confirm("배정 결과를 초기화하고 접수를 재개할까요?")) return;
    settings = { ...settings, manualClosed: false };
    if (isDeadlinePassed(settings)) {
      const next = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const pad = (n) => String(n).padStart(2, "0");
      settings.deadline = `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:${pad(next.getMinutes())}`;
    }
    saveSettings(settings);
    clearAssignments();
    assignments = null;
    refreshAll();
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

  adminTbody.addEventListener("click", (e) => {
    const toggleBtn = e.target.closest("[data-toggle-id]");
    if (toggleBtn) {
      const id = toggleBtn.dataset.toggleId;
      registrations = registrations.map((r) =>
        r.id === id ? { ...r, checkedIn: !r.checkedIn } : r
      );
      saveRegistrations(registrations);
      refreshAll();
      return;
    }

    const delBtn = e.target.closest("[data-del-id]");
    if (delBtn) {
      const id = delBtn.dataset.delId;
      if (!confirm("이 신청 내역을 삭제할까요?")) return;
      registrations = registrations.filter((r) => r.id !== id);
      saveRegistrations(registrations);
      refreshAll();
    }
  });

  exportCsvBtn.addEventListener("click", () => {
    exportRegistrationsCSV(registrations);
  });

  resetAllBtn.addEventListener("click", () => {
    if (registrations.length === 0 && !assignments) return;
    if (!confirm("저장된 모든 신청 내역과 배정 결과를 삭제할까요?")) return;
    registrations = [];
    saveRegistrations(registrations);
    clearAssignments();
    assignments = null;
    refreshAll();
  });

  window.addEventListener("storage", () => {
    if (isAdminLoggedIn()) {
      refreshAll();
    }
  });

  renderAuthState();
})();
