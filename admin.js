(() => {
  const {
    TIME_SLOTS,
    loadRegistrations,
    saveRegistrations,
    getSlotById,
    getSlotCount,
    formatDateTime,
    escapeHtml,
    exportRegistrationsCSV,
  } = window.RobotNuri;

  let registrations = loadRegistrations();

  // DOM
  const statTeams = document.getElementById("stat-teams");
  const statPeople = document.getElementById("stat-people");
  const statChecked = document.getElementById("stat-checked");
  const statRemaining = document.getElementById("stat-remaining");

  const adminSlotGrid = document.getElementById("admin-slot-grid");
  const clearSlotFilterBtn = document.getElementById("clear-slot-filter-btn");
  const listCountDesc = document.getElementById("list-count-desc");

  const searchInput = document.getElementById("search-input");
  const slotFilter = document.getElementById("slot-filter");
  const modeFilter = document.getElementById("mode-filter");
  const adminTbody = document.getElementById("admin-tbody");

  const exportCsvBtn = document.getElementById("export-csv-btn");
  const resetAllBtn = document.getElementById("reset-all-btn");

  function populateSlotFilter() {
    slotFilter.innerHTML = '<option value="all">전체 시간대</option>';
    TIME_SLOTS.forEach((slot) => {
      const opt = document.createElement("option");
      opt.value = slot.id;
      opt.textContent = `${slot.label} (${slot.time})`;
      slotFilter.appendChild(opt);
    });
  }

  function renderStats() {
    const totalTeams = registrations.length;
    const totalPeople = registrations.reduce(
      (sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 1),
      0
    );
    const checkedTeams = registrations.filter((r) => Boolean(r.checkedIn)).length;
    const totalCap = TIME_SLOTS.reduce((sum, s) => sum + s.capacity, 0);
    const remaining = Math.max(0, totalCap - totalTeams);

    statTeams.textContent = `${totalTeams}팀`;
    statPeople.textContent = `${totalPeople}명`;
    statChecked.textContent = `${checkedTeams}팀`;
    statRemaining.textContent = `${remaining}팀`;
  }

  function renderSlotOverview() {
    const activeSlot = slotFilter.value;
    adminSlotGrid.innerHTML = "";

    TIME_SLOTS.forEach((slot) => {
      const used = getSlotCount(registrations, slot.id);
      const isFull = used >= slot.capacity;
      const isSelected = activeSlot === slot.id;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "admin-slot-card" +
        (isSelected ? " is-selected" : "") +
        (isFull ? " is-full" : "");
      btn.innerHTML = `
        <span class="admin-slot-top">
          <strong>${slot.label}</strong>
          <span class="mono">${used}/${slot.capacity}</span>
        </span>
        <span class="admin-slot-time">${slot.time}</span>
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
        const hit = (entry.participants || []).some(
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

        return `
          <tr class="${checked ? "is-checked-row" : ""}">
            <td class="mono">${escapeHtml(entry.ticketNo)}</td>
            <td>${slot ? `${slot.label} <span class="mono">${slot.time}</span>` : entry.slotId}</td>
            <td>${entry.mode === "pair" ? "2인 페어" : "1인 개인"}</td>
            <td>${p1 ? `<span class="mono">${escapeHtml(p1.studentId)}</span> ${escapeHtml(p1.name)}` : "-"}</td>
            <td>${p2 ? `<span class="mono">${escapeHtml(p2.studentId)}</span> ${escapeHtml(p2.name)}` : "-"}</td>
            <td class="mono">${formatDateTime(entry.createdAt)}</td>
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
    renderStats();
    renderSlotOverview();
    renderTable();
  }

  // Events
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
    if (registrations.length === 0) return;
    if (!confirm("저장된 모든 신청 내역을 삭제할까요? 이 작업은 되돌릴 수 없습니다.")) return;
    registrations = [];
    saveRegistrations(registrations);
    refreshAll();
  });

  // 다른 탭(신청 페이지)에서 신청이 추가/취소되면 자동 동기화
  window.addEventListener("storage", (e) => {
    if (e.key === "robotNuriRegistrations_v1") {
      registrations = loadRegistrations();
      refreshAll();
    }
  });

  populateSlotFilter();
  refreshAll();
})();
