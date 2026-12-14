(() => {
  const STORAGE_KEY = "robotNuriRegistrations_v1";

  // 운영 시간대 설정 (필요에 따라 시간과 정원을 수정하세요)
  const TIME_SLOTS = [
    { id: "t1", label: "1회차", time: "10:00 – 10:25", capacity: 3 },
    { id: "t2", label: "2회차", time: "10:35 – 11:00", capacity: 3 },
    { id: "t3", label: "3회차", time: "11:10 – 11:35", capacity: 3 },
    { id: "t4", label: "4회차", time: "13:00 – 13:25", capacity: 3 },
    { id: "t5", label: "5회차", time: "13:35 – 14:00", capacity: 3 },
    { id: "t6", label: "6회차", time: "14:10 – 14:35", capacity: 3 },
    { id: "t7", label: "7회차", time: "14:45 – 15:10", capacity: 3 },
    { id: "t8", label: "8회차", time: "15:20 – 15:45", capacity: 3 },
  ];

  // State
  let registrations = loadRegistrations();
  let selectedSlotId = null;
  let lastCreatedId = null;

  // DOM Elements
  const applicationView = document.getElementById("application-view");
  const receiptView = document.getElementById("receipt-view");
  const form = document.getElementById("booth-form");
  const slotGrid = document.getElementById("slot-grid");
  const slotError = document.getElementById("slot-error");
  const formError = document.getElementById("form-error");
  const overallStatus = document.getElementById("overall-status");
  const selectionSummary = document.getElementById("selection-summary");
  const totalCountEl = document.getElementById("total-count");

  const modeRadios = document.querySelectorAll('input[name="partyMode"]');
  const p1Legend = document.getElementById("p1-legend");
  const p2Box = document.getElementById("p2-box");
  const p1IdInput = document.getElementById("p1-id");
  const p1NameInput = document.getElementById("p1-name");
  const p2IdInput = document.getElementById("p2-id");
  const p2NameInput = document.getElementById("p2-name");

  const receiptTicket = document.getElementById("receipt-ticket");
  const receiptDetails = document.getElementById("receipt-details");
  const newApplyBtn = document.getElementById("new-apply-btn");
  const cancelThisBtn = document.getElementById("cancel-this-btn");

  // Admin Dialog
  const adminDialog = document.getElementById("admin-dialog");
  const openAdminBtn = document.getElementById("open-admin-btn");
  const closeAdminBtn = document.getElementById("close-admin-btn");
  const adminFilter = document.getElementById("admin-filter");
  const adminTbody = document.getElementById("admin-tbody");
  const exportCsvBtn = document.getElementById("export-csv-btn");
  const resetAllBtn = document.getElementById("reset-all-btn");

  function loadRegistrations() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRegistrations() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(registrations));
  }

  function getPartyMode() {
    const checked = document.querySelector('input[name="partyMode"]:checked');
    return checked ? checked.value : "single";
  }

  function getSlotCount(slotId) {
    return registrations.filter((r) => r.slotId === slotId).length;
  }

  function getNextTicketNumber() {
    if (registrations.length === 0) return "#RN-001";
    const maxNum = registrations.reduce((max, item) => {
      const num = parseInt(String(item.ticketNo || "").replace(/\D/g, ""), 10);
      return Number.isFinite(num) && num > max ? num : max;
    }, 0);
    return `#RN-${String(maxNum + 1).padStart(3, "0")}`;
  }

  function renderSlots() {
    slotGrid.innerHTML = "";
    let totalRemaining = 0;

    TIME_SLOTS.forEach((slot) => {
      const used = getSlotCount(slot.id);
      const remaining = Math.max(0, slot.capacity - used);
      totalRemaining += remaining;
      const isFull = remaining === 0;

      if (isFull && selectedSlotId === slot.id) {
        selectedSlotId = null;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn" + (selectedSlotId === slot.id ? " is-selected" : "");
      btn.disabled = isFull;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(selectedSlotId === slot.id));
      btn.dataset.slotId = slot.id;

      btn.innerHTML = `
        <span class="slot-left">
          <span class="slot-label">${slot.label}</span>
          <span class="slot-time">${slot.time}</span>
        </span>
        <span class="slot-cap">${isFull ? "마감" : `${remaining}팀 남음`}</span>
      `;

      btn.addEventListener("click", () => {
        selectedSlotId = slot.id;
        slotError.textContent = "";
        renderSlots();
        updateSummary();
      });

      slotGrid.appendChild(btn);
    });

    if (totalRemaining === 0) {
      overallStatus.textContent = "전체 마감";
      overallStatus.classList.add("is-full");
    } else {
      overallStatus.textContent = "접수 중";
      overallStatus.classList.remove("is-full");
    }

    totalCountEl.textContent = String(registrations.length);
  }

  function syncPartyModeUI() {
    const mode = getPartyMode();
    const isPair = mode === "pair";

    p1Legend.textContent = isPair ? "신청자 1 (대표)" : "참가자 정보";
    p2Box.classList.toggle("is-hidden", !isPair);
    p2Box.disabled = !isPair;
    p2IdInput.required = isPair;
    p2NameInput.required = isPair;

    if (!isPair) {
      p2IdInput.value = "";
      p2NameInput.value = "";
    }

    formError.textContent = "";
    updateSummary();
  }

  function updateSummary() {
    const slot = TIME_SLOTS.find((s) => s.id === selectedSlotId);
    const modeText = getPartyMode() === "pair" ? "2명 (페어)" : "1명 (개인)";

    if (!slot) {
      selectionSummary.innerHTML = `시간대를 선택해 주세요 · <strong>${modeText}</strong>`;
    } else {
      selectionSummary.innerHTML = `선택: <strong>${slot.label} (${slot.time})</strong> · <strong>${modeText}</strong>`;
    }
  }

  function validateForm() {
    slotError.textContent = "";
    formError.textContent = "";

    if (!selectedSlotId) {
      slotError.textContent = "체험할 시간대를 먼저 선택해 주세요.";
      return false;
    }

    const slot = TIME_SLOTS.find((s) => s.id === selectedSlotId);
    if (!slot || getSlotCount(slot.id) >= slot.capacity) {
      slotError.textContent = "선택한 시간대가 마감되었습니다. 다른 시간대를 골라 주세요.";
      renderSlots();
      return false;
    }

    const p1Id = p1IdInput.value.trim();
    const p1Name = p1NameInput.value.trim();
    const mode = getPartyMode();

    if (!p1Id || !p1Name) {
      formError.textContent = "참가자의 학번과 이름을 모두 입력해 주세요.";
      (!p1Id ? p1IdInput : p1NameInput).focus();
      return false;
    }

    if (!/^[A-Za-z0-9-]{3,12}$/.test(p1Id)) {
      formError.textContent = "학번은 3~12자의 숫자 또는 영문으로 입력해 주세요.";
      p1IdInput.focus();
      return false;
    }

    let p2Id = "";
    let p2Name = "";

    if (mode === "pair") {
      p2Id = p2IdInput.value.trim();
      p2Name = p2NameInput.value.trim();

      if (!p2Id || !p2Name) {
        formError.textContent = "페어 동반자(참가자 2)의 학번과 이름을 모두 입력해 주세요.";
        (!p2Id ? p2IdInput : p2NameInput).focus();
        return false;
      }

      if (!/^[A-Za-z0-9-]{3,12}$/.test(p2Id)) {
        formError.textContent = "참가자 2의 학번은 3~12자의 숫자 또는 영문으로 입력해 주세요.";
        p2IdInput.focus();
        return false;
      }

      if (p1Id.toLowerCase() === p2Id.toLowerCase()) {
        formError.textContent = "두 참가자의 학번이 같습니다. 서로 다른 학번을 입력해 주세요.";
        p2IdInput.focus();
        return false;
      }
    }

    // 동일 시간대 중복 신청 체크
    const sameSlotEntries = registrations.filter((r) => r.slotId === selectedSlotId);
    const enteredIds = [p1Id.toLowerCase()];
    if (mode === "pair") enteredIds.push(p2Id.toLowerCase());

    const duplicated = sameSlotEntries.some((entry) =>
      entry.participants.some((p) => enteredIds.includes(p.studentId.toLowerCase()))
    );

    if (duplicated) {
      formError.textContent = "해당 시간대에 이미 신청된 학번이 포함되어 있습니다.";
      return false;
    }

    return true;
  }

  function showReceipt(entry) {
    const slot = TIME_SLOTS.find((s) => s.id === entry.slotId);
    receiptTicket.textContent = entry.ticketNo;

    const participantRows = entry.participants
      .map(
        (p, idx) => `
        <div class="receipt-row">
          <dt>${entry.mode === "pair" ? `참가자 ${idx + 1}` : "참가자"}</dt>
          <dd>${escapeHtml(p.studentId)} · ${escapeHtml(p.name)}</dd>
        </div>`
      )
      .join("");

    receiptDetails.innerHTML = `
      <div class="receipt-row">
        <dt>체험 시간</dt>
        <dd>${slot ? `${slot.label} (${slot.time})` : entry.slotId}</dd>
      </div>
      <div class="receipt-row">
        <dt>신청 구분</dt>
        <dd>${entry.mode === "pair" ? "2명 · 페어 신청" : "1명 · 개인 신청"}</dd>
      </div>
      ${participantRows}
      <div class="receipt-row">
        <dt>접수 시각</dt>
        <dd>${formatDateTime(entry.createdAt)}</dd>
      </div>
    `;

    applicationView.classList.add("is-hidden");
    receiptView.classList.remove("is-hidden");
  }

  function resetToForm() {
    form.reset();
    selectedSlotId = null;
    syncPartyModeUI();
    renderSlots();
    updateSummary();
    receiptView.classList.add("is-hidden");
    applicationView.classList.remove("is-hidden");
  }

  // Admin functions
  function populateAdminFilter() {
    adminFilter.innerHTML = '<option value="all">전체 시간대</option>';
    TIME_SLOTS.forEach((slot) => {
      const opt = document.createElement("option");
      opt.value = slot.id;
      opt.textContent = `${slot.label} (${slot.time})`;
      adminFilter.appendChild(opt);
    });
  }

  function renderAdminTable() {
    const filterVal = adminFilter.value;
    const rows =
      filterVal === "all"
        ? registrations
        : registrations.filter((r) => r.slotId === filterVal);

    if (rows.length === 0) {
      adminTbody.innerHTML =
        '<tr><td colspan="6" class="empty-cell">신청 내역이 없습니다.</td></tr>';
      return;
    }

    adminTbody.innerHTML = rows
      .map((entry) => {
        const slot = TIME_SLOTS.find((s) => s.id === entry.slotId);
        const p1 = entry.participants[0];
        const p2 = entry.participants[1];
        return `
          <tr>
            <td class="mono">${escapeHtml(entry.ticketNo)}</td>
            <td>${slot ? `${slot.label} ${slot.time}` : entry.slotId}</td>
            <td>${entry.mode === "pair" ? "2인 페어" : "1인 개인"}</td>
            <td>${p1 ? `${escapeHtml(p1.studentId)} ${escapeHtml(p1.name)}` : "-"}</td>
            <td>${p2 ? `${escapeHtml(p2.studentId)} ${escapeHtml(p2.name)}` : "-"}</td>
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

  function exportCSV() {
    if (registrations.length === 0) {
      alert("내보낼 신청 내역이 없습니다.");
      return;
    }

    const header = ["접수번호", "회차", "시간대", "구분", "참가자1_학번", "참가자1_이름", "참가자2_학번", "참가자2_이름", "접수시각"];
    const lines = registrations.map((r) => {
      const slot = TIME_SLOTS.find((s) => s.id === r.slotId);
      const p1 = r.participants[0] || { studentId: "", name: "" };
      const p2 = r.participants[1] || { studentId: "", name: "" };
      return [
        r.ticketNo,
        slot ? slot.label : "",
        slot ? slot.time : "",
        r.mode === "pair" ? "2인 페어" : "1인 개인",
        p1.studentId,
        p1.name,
        p2.studentId,
        p2.name,
        formatDateTime(r.createdAt),
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",");
    });

    const csvContent = "\uFEFF" + [header.join(","), ...lines].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `로봇누리_부스신청명단_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function formatDateTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Event Listeners
  modeRadios.forEach((radio) => {
    radio.addEventListener("change", syncPartyModeUI);
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!validateForm()) return;

    const mode = getPartyMode();
    const participants = [
      { studentId: p1IdInput.value.trim(), name: p1NameInput.value.trim() },
    ];
    if (mode === "pair") {
      participants.push({
        studentId: p2IdInput.value.trim(),
        name: p2NameInput.value.trim(),
      });
    }

    const newEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ticketNo: getNextTicketNumber(),
      slotId: selectedSlotId,
      mode,
      participants,
      createdAt: new Date().toISOString(),
    };

    registrations.push(newEntry);
    saveRegistrations();
    lastCreatedId = newEntry.id;

    renderSlots();
    showReceipt(newEntry);
  });

  newApplyBtn.addEventListener("click", resetToForm);

  cancelThisBtn.addEventListener("click", () => {
    if (!lastCreatedId) return;
    if (!confirm("방금 접수한 신청을 취소할까요?")) return;
    registrations = registrations.filter((r) => r.id !== lastCreatedId);
    saveRegistrations();
    lastCreatedId = null;
    resetToForm();
  });

  openAdminBtn.addEventListener("click", () => {
    renderAdminTable();
    adminDialog.showModal();
  });

  closeAdminBtn.addEventListener("click", () => adminDialog.close());

  adminFilter.addEventListener("change", renderAdminTable);

  adminTbody.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-del-id]");
    if (!btn) return;
    const id = btn.dataset.delId;
    if (!confirm("이 신청 내역을 삭제할까요?")) return;
    registrations = registrations.filter((r) => r.id !== id);
    saveRegistrations();
    renderSlots();
    renderAdminTable();
  });

  exportCsvBtn.addEventListener("click", exportCSV);

  resetAllBtn.addEventListener("click", () => {
    if (registrations.length === 0) return;
    if (!confirm("저장된 모든 신청 내역을 삭제할까요? 이 작업은 되돌릴 수 없습니다.")) return;
    registrations = [];
    saveRegistrations();
    renderSlots();
    renderAdminTable();
    if (!receiptView.classList.contains("is-hidden")) {
      resetToForm();
    }
  });

  // Init
  populateAdminFilter();
  syncPartyModeUI();
  renderSlots();
  updateSummary();
})();
