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
    pollWhileVisible,
    setAdminToken,
    escapeHtml,
    exportRegistrationsCSV,
  } = window.RobotNuri;

  let dashboard = null;
  let dashboardRevision = 0;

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

  const deadlineStatus = document.getElementById("deadline-status");
  const deadlineInput = document.getElementById("deadline-input");
  const saveDeadlineBtn = document.getElementById("save-deadline-btn");
  const closeBtn = document.getElementById("close-btn");
  const reopenBtn = document.getElementById("reopen-btn");

  const noticeForm = document.getElementById("notice-form");
  const noticeInput = document.getElementById("notice-input");
  const saveNoticeBtn = document.getElementById("save-notice-btn");
  const noticeStatus = document.getElementById("notice-status");
  let savingNotice = false;

  const adminSlotGrid = document.getElementById("admin-slot-grid");
  const slotOverviewCards = new Map();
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
      adminSlotGrid.replaceChildren();
      slotOverviewCards.clear();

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
    for (const slot of dashboard.slots) {
      const label = `${slot.label} (${slot.time})`;
      const option = Array.from(slotFilter.options).find((opt) => opt.value === slot.id);
      if (!option) slotFilter.add(new Option(label, slot.id));
      else if (option.textContent !== label) option.textContent = label;
    }
  }

  function getSlotById(slotId) {
    if (!dashboard) return null;
    return dashboard.slots.find((s) => s.id === slotId) || null;
  }

  function renderStats() {
    const { registrations, slots } = dashboard;
    const totalRequests = registrations.length;
    const totalPeople = registrations.reduce(
      (sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 1),
      0
    );
    const checkedRequests = registrations.filter((r) => Boolean(r.checkedIn)).length;

    statTeams.textContent = `${totalRequests}건`;
    statPeople.textContent = `${totalPeople}명`;
    statChecked.textContent = `${checkedRequests}건`;
    const totalCap = slots.reduce((sum, s) => sum + s.capacity, 0);
    const emptyTeams = slots.reduce((sum, s) => sum + s.pairSpots, 0);
    statAssign.textContent = `${emptyTeams} / ${totalCap}팀`;
  }

  function renderDeadlineSection() {
    const { settings } = dashboard;
    syncSavedValue(deadlineInput, settings.deadline || "");
    deadlineStatus.textContent = settings.isClosed ? "접수 마감" : "선착순 접수 중";
    deadlineStatus.classList.toggle("is-full", settings.isClosed);
    closeBtn.disabled = settings.isClosed;
    reopenBtn.disabled = !settings.isClosed;
  }

  function refreshNoticeSaveButton() {
    saveNoticeBtn.disabled = savingNotice || noticeInput.value.trim() === noticeInput.defaultValue;
  }

  function renderNoticeSection() {
    noticeInput.disabled = false;
    syncSavedValue(noticeInput, dashboard.notice || "");
    refreshNoticeSaveButton();
  }

  noticeInput.addEventListener("input", () => {
    noticeStatus.textContent = "";
    refreshNoticeSaveButton();
  });

  noticeForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saveNoticeBtn.disabled) return;
    const draft = noticeInput.value;
    savingNotice = true;
    refreshNoticeSaveButton();
    noticeStatus.textContent = "저장 중…";
    try {
      const { notice } = await adminFetch("/api/admin/notice", {
        method: "PUT",
        body: JSON.stringify({ notice: draft }),
      });
      dashboard.notice = notice;
      dashboardRevision += 1;
      if (noticeInput.value === draft) noticeInput.value = notice;
      renderNoticeSection();
      noticeStatus.textContent = notice ? "공지를 저장했습니다." : "공지를 내렸습니다.";
    } catch (err) {
      noticeStatus.textContent = err.message;
    } finally {
      savingNotice = false;
      refreshNoticeSaveButton();
    }
  });

  function renderSlotOverview() {
    for (const slot of dashboard.slots) {
      if (!slotOverviewCards.has(slot.id)) {
        const card = document.createElement("details");
        card.className = "admin-slot-card";
        card.innerHTML = `
          <summary class="admin-slot-summary">
            <span class="admin-slot-top">
              <strong>${slot.label}</strong>
              <span class="admin-slot-count"></span>
            </span>
            <span class="admin-slot-time"></span>
          </summary>
          <div class="admin-slot-roster">
            <ol class="admin-slot-teams" role="list"></ol>
            <p class="admin-slot-empty">신청한 팀이 없습니다.</p>
            <button type="button" class="btn-small" aria-label="이 회차만 보기 (${slot.label})">이 회차만 보기</button>
          </div>
        `;
        card.querySelector("button").addEventListener("click", () => {
          slotFilter.value = slotFilter.value === slot.id ? "all" : slot.id;
          renderSlotOverview();
          renderTable();
        });
        slotOverviewCards.set(slot.id, card);
        adminSlotGrid.appendChild(card);
      }

      const card = slotOverviewCards.get(slot.id);
      const teams = dashboard.teams[slot.id];
      const isFull = slot.singleSpots === 0;
      const availability = isFull ? " · 마감" : slot.pairSpots === 0 ? ` · 1인 ${slot.singleSpots}자리` : "";
      const isSelected = slotFilter.value === slot.id;
      card.classList.toggle("is-full", isFull);
      card.classList.toggle("is-selected", isSelected);
      card.querySelector(".admin-slot-count").textContent = `${slot.used}/${slot.capacity}팀`;
      card.querySelector(".admin-slot-time").textContent = `${slot.time}${availability}`;
      card.querySelector("button").setAttribute("aria-pressed", String(isSelected));

      const list = card.querySelector(".admin-slot-teams");
      list.hidden = teams.length === 0;
      card.querySelector(".admin-slot-empty").hidden = teams.length > 0;
      list.innerHTML = teams.map((entry) => `
        <li class="admin-slot-team">
          <strong>${entry.slotOrder}팀</strong>
          <span class="admin-slot-team-names">
            ${entry.participants.map((person) => escapeHtml(person.name)).join(" · ")}
            ${entry.confirmed ? "" : '<small class="admin-slot-over">정원 초과</small>'}
          </span>
        </li>
      `).join("");
    }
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
    const total = dashboard.registrations.length;
    listCountDesc.textContent = rows.length === total ? `전체 ${total}건` : `${total}건 중 ${rows.length}건`;

    if (rows.length === 0) {
      adminTbody.innerHTML =
        `<tr><td colspan="8" class="empty-cell">${total ? "검색 결과가 없습니다." : "아직 신청이 없습니다."}</td></tr>`;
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
          ? `<span class="badge-win">${entry.slotOrder}팀 확정</span>`
          : `<span class="badge-lose">${entry.slotOrder}팀 · 정원 초과</span>`;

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

  const slotSettingsForm = document.getElementById("slot-settings-form");
  const slotSettingsFields = slotSettingsForm.querySelector("fieldset");
  const slotSettingsGrid = document.getElementById("slot-settings-grid");
  const slotSettingsError = document.getElementById("slot-settings-error");
  const slotSettingsStatus = document.getElementById("slot-settings-status");
  const saveSlotsBtn = document.getElementById("save-slots-btn");
  const resetSlotsBtn = document.getElementById("reset-slots-btn");
  const scheduleForm = document.getElementById("schedule-form");
  const scheduleFields = scheduleForm.querySelector("fieldset");
  const scheduleStartInput = document.getElementById("schedule-start");
  const scheduleCountInput = document.getElementById("schedule-count");
  const saveScheduleBtn = document.getElementById("save-schedule-btn");
  const scheduleRemoval = document.getElementById("schedule-removal");
  const scheduleStatus = document.getElementById("schedule-status");
  const slotCards = new Map();
  const minutesPerDay = 24 * 60;
  let savingSlots = false;

  function syncSavedValue(input, value) {
    const isEdited = input.validity.badInput || input.value !== input.defaultValue;
    input.defaultValue = String(value);
    if (!isEdited) input.value = input.defaultValue;
  }

  function refreshScheduleDraft() {
    const slotCount = scheduleCountInput.valueAsNumber;
    const startTime = scheduleStartInput.value;
    const validCount = scheduleCountInput.validity.valid;
    const removed = validCount ? dashboard.slots.slice(slotCount) : [];
    const removedIds = new Set(removed.map((slot) => slot.id));
    const deletedRegistrationCount = removed.length
      ? dashboard.registrations.filter((entry) => removedIds.has(entry.slotId)).length
      : 0;
    const removedRange = removed.length > 1
      ? `${removed[0].label}~${removed.at(-1).label}`
      : removed[0]?.label;
    let message = "";
    if (removedRange) {
      message = `${removedRange} 삭제 예정`;
      if (deletedRegistrationCount) message += ` · 해당 회차의 신청 ${deletedRegistrationCount}건도 삭제됩니다.`;
    }
    if (scheduleRemoval.textContent !== message) scheduleRemoval.textContent = message;

    const changed = startTime !== dashboard.schedule.startTime || slotCount !== dashboard.slots.length;
    saveScheduleBtn.disabled = savingSlots || !changed || !validCount || !scheduleStartInput.validity.valid;
    return { startTime, slotCount, deletedRegistrationCount };
  }

  function renderScheduleSettings() {
    syncSavedValue(scheduleStartInput, dashboard.schedule.startTime);
    syncSavedValue(scheduleCountInput, dashboard.slots.length);
    scheduleFields.disabled = savingSlots;
    refreshScheduleDraft();
  }

  function setSettingsBusy(busy) {
    savingSlots = busy;
    scheduleFields.disabled = busy;
    slotSettingsFields.disabled = busy;
  }

  scheduleForm.addEventListener("input", () => {
    scheduleStatus.textContent = "";
    refreshScheduleDraft();
  });

  scheduleForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saveScheduleBtn.disabled) return;
    const draft = refreshScheduleDraft();
    if (draft.deletedRegistrationCount && !confirm(`${scheduleRemoval.textContent}\n계속할까요?`)) return;

    setSettingsBusy(true);
    scheduleStatus.textContent = "저장 중…";
    let reload = false;
    try {
      const data = await adminFetch("/api/admin/schedule", {
        method: "PATCH",
        body: JSON.stringify({ ...draft, revision: dashboard.schedule.revision }),
      });
      scheduleForm.reset();
      applyDashboardData(data);
      scheduleStatus.textContent = "일정을 저장했습니다.";
    } catch (err) {
      scheduleStatus.textContent = err.message;
      reload = err.status === 409;
    } finally {
      setSettingsBusy(false);
      refreshScheduleDraft();
      refreshSlotDraft();
    }
    if (reload) await loadDashboard(true);
  });

  function minutesSinceMidnight(time) {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
  }

  function formatSlotTime(totalMinutes) {
    if (totalMinutes === minutesPerDay) return "24:00";
    const days = Math.floor(totalMinutes / minutesPerDay);
    const hours = String(Math.floor((totalMinutes % minutesPerDay) / 60)).padStart(2, "0");
    const minutes = String(totalMinutes % 60).padStart(2, "0");
    return `${days ? `+${days}일 ` : ""}${hours}:${minutes}`;
  }

  function renderSlotSettings() {
    slotSettingsForm.classList.toggle("is-hidden", dashboard.slots.length === 0);
    for (const slot of dashboard.slots) {
      if (!slotCards.has(slot.id)) {
        const card = document.createElement("div");
        card.className = "slot-settings-card";
        card.innerHTML = `
          <div class="slot-settings-card-head">
            <strong>${slot.label}</strong>
            <span class="slot-settings-time"></span>
          </div>
          <div class="slot-settings-values">
            <label>
              <span>정원</span>
              <span class="slot-settings-value">
                <input type="number" name="capacity" min="0" max="99" step="1" inputmode="numeric"
                  aria-label="${slot.label} 정원" required />
                <span>팀</span>
              </span>
            </label>
            <label>
              <span>체험 시간</span>
              <span class="slot-settings-value">
                <input type="number" name="durationMinutes" min="1" max="${minutesPerDay}" step="1" inputmode="numeric"
                  aria-label="${slot.label} 체험 시간" required />
                <span>분</span>
              </span>
            </label>
          </div>
          <span class="slot-settings-used"></span>
        `;
        slotCards.set(slot.id, card);
        slotSettingsGrid.appendChild(card);
      }
      const card = slotCards.get(slot.id);
      const duration = card.querySelector('[name="durationMinutes"]');
      syncSavedValue(card.querySelector('[name="capacity"]'), slot.capacity);
      syncSavedValue(duration, slot.durationMinutes);
    }
    slotSettingsFields.disabled = savingSlots;
    refreshSlotDraft();
  }

  function refreshSlotDraft() {
    const capacities = {};
    const durations = {};
    const reducedCapacities = [];
    let changed = false;
    let error = "";
    let start = minutesSinceMidnight(dashboard.schedule.startTime);
    let firstOvernightSlot = "";

    for (const slot of dashboard.slots) {
      const card = slotCards.get(slot.id);
      const capacity = card.querySelector('[name="capacity"]');
      const duration = card.querySelector('[name="durationMinutes"]');
      const validCapacity = capacity.validity.valid;
      const validDuration = duration.validity.valid;
      const capacityChanged = !validCapacity || capacity.valueAsNumber !== slot.capacity;
      const durationChanged = !validDuration || duration.valueAsNumber !== slot.durationMinutes;
      const usedCount = slot.used;
      const over = validCapacity && capacity.valueAsNumber < usedCount;
      const end = start + (validDuration ? duration.valueAsNumber : slot.durationMinutes);

      changed ||= capacityChanged || durationChanged;
      card.classList.toggle("is-changed", capacityChanged || durationChanged);
      card.classList.toggle("is-under", over);
      capacity.setAttribute("aria-invalid", String(!validCapacity));
      duration.setAttribute("aria-invalid", String(!validDuration));
      card.querySelector(".slot-settings-time").textContent =
        `${formatSlotTime(start)} – ${formatSlotTime(end)}`;
      if (end > minutesPerDay) firstOvernightSlot ||= slot.label;
      start = end;
      card.querySelector(".slot-settings-used").textContent =
        over ? `신청 ${usedCount}팀 · ${usedCount - capacity.valueAsNumber}팀 초과` : `신청 ${usedCount}팀`;

      if (!validCapacity) error ||= `${slot.label} 정원은 0~99팀 사이의 정수로 입력해 주세요.`;
      if (!validDuration) error ||= `${slot.label} 체험 시간은 1~${duration.max}분 사이의 정수로 입력해 주세요.`;
      if (validCapacity && capacityChanged) {
        capacities[slot.id] = capacity.valueAsNumber;
        if (over) reducedCapacities.push(`${slot.label} · 신청 ${usedCount}팀 → 정원 ${capacity.valueAsNumber}팀`);
      }
      if (validDuration && durationChanged) durations[slot.id] = duration.valueAsNumber;
    }

    if (firstOvernightSlot && Object.keys(durations).length) {
      error ||= `${firstOvernightSlot}가 자정을 넘깁니다. 체험 시간을 줄여 주세요.`;
    }
    saveSlotsBtn.disabled = savingSlots || !changed || Boolean(error);
    resetSlotsBtn.disabled = savingSlots || !changed;
    if (slotSettingsError.textContent !== error) slotSettingsError.textContent = error;
    return { capacities, durations, reducedCapacities };
  }

  function fillSlots(button) {
    const input = button.parentElement.querySelector("input");
    const field = button.dataset.fill;
    slotSettingsStatus.textContent = "";
    if (!input.value || !input.validity.valid) {
      slotSettingsStatus.textContent = field === "capacity"
        ? "일괄 입력할 정원을 0~99팀 사이의 정수로 적어 주세요."
        : `일괄 입력할 시간을 1~${input.max}분 사이의 정수로 적어 주세요.`;
      input.focus();
      return;
    }
    slotSettingsGrid.querySelectorAll(`[name="${field}"]`).forEach((slotInput) => {
      slotInput.value = String(input.valueAsNumber);
    });
    refreshSlotDraft();
  }

  slotSettingsForm.addEventListener("input", (event) => {
    slotSettingsStatus.textContent = "";
    if (slotSettingsGrid.contains(event.target)) refreshSlotDraft();
  });

  for (const button of slotSettingsForm.querySelectorAll("[data-fill]")) {
    button.addEventListener("click", () => fillSlots(button));
    button.parentElement.querySelector("input").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        fillSlots(button);
      }
    });
  }

  resetSlotsBtn.addEventListener("click", () => {
    slotSettingsForm.reset();
    slotSettingsStatus.textContent = "";
    refreshSlotDraft();
  });

  slotSettingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saveSlotsBtn.disabled) return;
    const { capacities, durations, reducedCapacities } = refreshSlotDraft();
    if (
      reducedCapacities.length &&
      !confirm(
        `${reducedCapacities.join("\n")}\n\n` +
        "정원을 넘긴 팀은 접수가 늦은 순서대로 확정 명단에서 빠집니다. 저장할까요?"
      )
    ) return;

    setSettingsBusy(true);
    slotSettingsStatus.textContent = "저장 중…";
    try {
      const data = await adminFetch("/api/admin/slot-settings", {
        method: "PATCH",
        body: JSON.stringify({ capacities, durations }),
      });
      slotSettingsForm.reset();
      applyDashboardData(data);
      slotSettingsStatus.textContent = "회차 설정을 저장했습니다.";
    } catch (err) {
      slotSettingsStatus.textContent = err.message;
    } finally {
      setSettingsBusy(false);
      refreshScheduleDraft();
      refreshSlotDraft();
    }
  });

  function applyDashboardData(data) {
    dashboard = data;
    dashboardRevision += 1;
    const activeSlotIds = new Set(dashboard.slots.map((slot) => slot.id));
    for (const cards of [slotCards, slotOverviewCards]) {
      for (const [id, card] of cards) {
        if (activeSlotIds.has(id)) continue;
        card.remove();
        cards.delete(id);
      }
    }
    for (const option of Array.from(slotFilter.options)) {
      if (option.value !== "all" && !activeSlotIds.has(option.value)) option.remove();
    }
    if (!slotFilter.value) slotFilter.value = "all";
    renderScheduleSettings();
    renderSlotSettings();
    populateSlotFilter();
    renderNoticeSection();
    renderDeadlineSection();
    renderStats();
    renderSlotOverview();
    renderTable();
  }

  async function loadDashboard(silent = false) {
    if (savingSlots) return;
    const revision = dashboardRevision;
    try {
      const data = await adminFetch("/api/admin/dashboard");
      if (revision !== dashboardRevision || savingSlots) return;
      if (silent && JSON.stringify(data) === JSON.stringify(dashboard)) return;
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

  // Deadline Events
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

  closeBtn.addEventListener("click", async () => {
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
    if (!confirm("모든 회차의 신청 내역을 삭제할까요?")) return;
    try {
      const data = await adminFetch("/api/admin/registrations", { method: "DELETE" });
      applyDashboardData(data);
    } catch (err) {
      alert(err.message);
    }
  });

  pollWhileVisible(() => {
    if (!adminDashboard.classList.contains("is-hidden")) return loadDashboard(true);
  });

  renderAuthState();
})();
