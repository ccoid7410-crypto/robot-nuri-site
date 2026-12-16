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

  function renderStats() {
    const { registrations, slots } = dashboard;
    const totalTeams = registrations.length;
    const totalPeople = registrations.reduce(
      (sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 1),
      0
    );
    const checkedTeams = registrations.filter((r) => Boolean(r.checkedIn)).length;

    statTeams.textContent = `${totalTeams}건`;
    statPeople.textContent = `${totalPeople}명`;
    statChecked.textContent = `${checkedTeams}건`;
    const totalCap = slots.reduce((sum, s) => sum + s.capacity, 0);
    const confirmed = registrations.filter((r) => r.confirmed).length;
    statAssign.textContent = `${Math.max(totalCap - confirmed, 0)} / ${totalCap}팀`;
  }

  function renderLotterySection() {
    const { settings, slots, registrations } = dashboard;
    deadlineInput.value = settings.deadline || "";

    if (settings.isClosed) {
      lotteryPill.textContent = "접수 마감 · 명단 공개 중";
      lotteryPill.classList.add("is-full");
      lotteryStatusDesc.textContent =
        "신청이 마감되어 신청 페이지에 회차별 확정 명단이 공개되어 있습니다.";
      runLotteryBtn.disabled = true;
      reopenBtn.disabled = false;
    } else {
      lotteryPill.textContent = "선착순 접수 중";
      lotteryPill.classList.remove("is-full");
      lotteryStatusDesc.textContent = `회차별 정원이 차면 그 회차는 자동 마감됩니다. 마감 기한: ${formatDateTime(settings.deadline)}`;
      runLotteryBtn.disabled = false;
      reopenBtn.disabled = true;
    }

    const fullSlots = slots.filter(
      (s) => registrations.filter((r) => r.slotId === s.id).length >= s.capacity
    ).length;
    adminLotterySummary.classList.remove("is-hidden");
    adminLotterySummary.innerHTML = `
      정원 마감 회차 <strong>${fullSlots}</strong> / ${slots.length}개
    `;
  }

  function renderSlotOverview() {
    const activeSlot = slotFilter.value;
    adminSlotGrid.innerHTML = "";

    dashboard.slots.forEach((slot) => {
      const used = dashboard.registrations.filter((r) => r.slotId === slot.id).length;
      const isOver = used >= slot.capacity;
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
        <span class="admin-slot-time">${slot.time}${isOver ? " · 마감" : ""}</span>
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
        // 정원 이전에 받은 초과 신청(예: 추첨제 시절 데이터)은 '정원 초과'로 표시
        const assignHtml = entry.confirmed
          ? `<span class="badge-win">${entry.slotOrder}번 확정</span>`
          : `<span class="badge-lose">${entry.slotOrder}번 · 정원 초과</span>`;

        return `
          <tr class="${checked ? "is-checked-row" : ""}">
            <td class="mono" data-label="접수번호">${escapeHtml(entry.ticketNo)}</td>
            <td data-label="시간대"><span>${slot ? `${slot.label} <span class="mono">${slot.time}</span>` : entry.slotId}</span></td>
            <td data-label="구분">${entry.mode === "pair" ? "2인 페어" : "1인 개인"}</td>
            <td data-label="참가자 1"><span>${p1 ? `<span class="mono">${escapeHtml(p1.studentId)}</span> ${escapeHtml(p1.name)}` : "-"}</span></td>
            <td data-label="참가자 2" class="${p2 ? "" : "cell-empty"}"><span>${p2 ? `<span class="mono">${escapeHtml(p2.studentId)}</span> ${escapeHtml(p2.name)}` : "-"}</span></td>
            <td data-label="선착순">${assignHtml}</td>
            <td data-label="체크인">
              <button
                type="button"
                class="btn-small ${checked ? "btn-checked" : ""}"
                data-toggle-id="${entry.id}"
              >
                ${checked ? "완료" : "대기"}
              </button>
            </td>
            <td data-label="관리">
              <button type="button" class="btn-small btn-danger-outline" data-del-id="${entry.id}">
                삭제
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  // ── 회차별 정원 설정 ──────────────────────────────
  const capacityGrid = document.getElementById("capacity-grid");
  const capacityAllInput = document.getElementById("capacity-all");
  const capacityAllBtn = document.getElementById("capacity-all-btn");
  const capacityError = document.getElementById("capacity-error");
  const saveCapacityBtn = document.getElementById("save-capacity-btn");
  const resetCapacityBtn = document.getElementById("reset-capacity-btn");
  let capacityDirty = false; // 편집 중이면 5초 자동 새로고침이 입력값을 덮어쓰지 않게
  let lastCapacitySignature = "";

  function usedBySlot() {
    const used = {};
    dashboard.registrations.forEach((r) => {
      used[r.slotId] = (used[r.slotId] || 0) + 1;
    });
    return used;
  }

  function parseCapacity(value) {
    const s = String(value).trim();
    if (!/^\d{1,2}$/.test(s)) return null;
    return Number(s);
  }

  function refreshCapacityMarks() {
    const used = usedBySlot();
    let changed = false;
    let invalid = false;
    capacityGrid.querySelectorAll("[data-cap-id]").forEach((input) => {
      const slot = getSlotById(input.dataset.capId);
      const item = input.closest(".capacity-item");
      const v = parseCapacity(input.value);
      const u = used[slot.id] || 0;
      if (v === null) invalid = true;
      const isChanged = v !== slot.capacity;
      changed = changed || isChanged;
      item.classList.toggle("is-changed", isChanged && v !== null && v >= u);
      item.classList.toggle("is-under", v !== null && v < u);
      item.querySelector(".capacity-used").textContent =
        v !== null && v < u ? `현재 신청 ${u}팀 (${u - v}팀 초과)` : `현재 신청 ${u}팀`;
    });
    capacityError.textContent = invalid ? "정원은 0~99 사이의 정수로 입력해 주세요." : "";
    saveCapacityBtn.disabled = !changed || invalid;
    resetCapacityBtn.disabled = !changed;
    capacityDirty = changed;
  }

  function renderCapacityForm(force = false) {
    if (!force && (capacityDirty || capacityGrid.contains(document.activeElement))) return;
    const used = usedBySlot();
    // 정원·신청 수가 그대로면 다시 그리지 않음 (자동 새로고침 때 입력칸이 깜빡이지 않게)
    const signature = dashboard.slots.map((s) => `${s.id}:${s.capacity}:${used[s.id] || 0}`).join("|");
    if (!force && signature === lastCapacitySignature) return;
    lastCapacitySignature = signature;
    capacityGrid.innerHTML = dashboard.slots
      .map(
        (slot) => `
        <label class="capacity-item">
          <span class="capacity-head">
            <strong>${slot.label}</strong>
            <span class="capacity-time">${slot.time}</span>
          </span>
          <span class="capacity-row">
            <input type="number" min="0" max="99" step="1" inputmode="numeric"
              data-cap-id="${slot.id}" value="${slot.capacity}" aria-label="${slot.label} 정원" />
            <span>팀</span>
          </span>
          <span class="capacity-used">현재 신청 ${used[slot.id] || 0}팀</span>
        </label>`
      )
      .join("");
    capacityDirty = false;
    refreshCapacityMarks();
  }

  capacityGrid.addEventListener("input", refreshCapacityMarks);

  capacityAllBtn.addEventListener("click", () => {
    const v = parseCapacity(capacityAllInput.value);
    if (v === null) {
      capacityError.textContent = "일괄 입력할 정원을 0~99 사이의 정수로 입력해 주세요.";
      capacityAllInput.focus();
      return;
    }
    capacityGrid.querySelectorAll("[data-cap-id]").forEach((input) => {
      input.value = String(v);
    });
    refreshCapacityMarks();
  });

  resetCapacityBtn.addEventListener("click", () => renderCapacityForm(true));

  saveCapacityBtn.addEventListener("click", async () => {
    const used = usedBySlot();
    const capacities = {};
    const under = [];
    capacityGrid.querySelectorAll("[data-cap-id]").forEach((input) => {
      const slot = getSlotById(input.dataset.capId);
      const v = parseCapacity(input.value);
      if (v === null || v === slot.capacity) return;
      capacities[slot.id] = v;
      if (v < (used[slot.id] || 0)) {
        under.push(`${slot.label}: 신청 ${used[slot.id]}팀 → 정원 ${v}팀`);
      }
    });
    if (Object.keys(capacities).length === 0) return;
    if (
      under.length > 0 &&
      !confirm(
        `이미 신청한 팀보다 정원이 작아지는 회차가 있습니다.\n\n${under.join("\n")}\n\n` +
          "늦게 신청한 팀부터 '정원 초과'로 표시되고 확정 명단에서 빠집니다. 계속할까요?"
      )
    ) {
      return;
    }
    saveCapacityBtn.disabled = true;
    try {
      const data = await adminFetch("/api/admin/capacities", {
        method: "PUT",
        body: JSON.stringify({ capacities }),
      });
      capacityDirty = false;
      applyDashboardData(data);
    } catch (err) {
      capacityError.textContent = err.message;
      refreshCapacityMarks();
    }
  });

  function applyDashboardData(data) {
    dashboard = data;
    renderCapacityForm();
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
    if (!confirm("지금 신청 접수를 마감할까요? 신청 페이지에 확정 명단이 공개됩니다.")) return;
    try {
      const data = await adminFetch("/api/admin/close", { method: "POST" });
      applyDashboardData(data);
    } catch (err) {
      alert(err.message);
    }
  });

  reopenBtn.addEventListener("click", async () => {
    if (!confirm("신청 접수를 다시 열까요? (기존 신청은 그대로 유지됩니다)")) return;
    try {
      const data = await adminFetch("/api/admin/reopen", { method: "POST" });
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
    if (!dashboard || dashboard.registrations.length === 0) {
      return;
    }
    if (!confirm("서버 DB에 저장된 모든 신청 내역을 삭제할까요?")) return;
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
