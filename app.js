(() => {
  const {
    TIME_SLOTS,
    loadRegistrations,
    saveRegistrations,
    getSlotById,
    getSlotCount,
    formatDateTime,
    escapeHtml,
  } = window.RobotNuri;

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

  function getPartyMode() {
    const checked = document.querySelector('input[name="partyMode"]:checked');
    return checked ? checked.value : "single";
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
      const used = getSlotCount(registrations, slot.id);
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
    const slot = getSlotById(selectedSlotId);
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

    const slot = getSlotById(selectedSlotId);
    if (!slot || getSlotCount(registrations, slot.id) >= slot.capacity) {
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
    const slot = getSlotById(entry.slotId);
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
      checkedIn: false,
      createdAt: new Date().toISOString(),
    };

    registrations.push(newEntry);
    saveRegistrations(registrations);
    lastCreatedId = newEntry.id;

    renderSlots();
    showReceipt(newEntry);
  });

  newApplyBtn.addEventListener("click", resetToForm);

  cancelThisBtn.addEventListener("click", () => {
    if (!lastCreatedId) return;
    if (!confirm("방금 접수한 신청을 취소할까요?")) return;
    registrations = registrations.filter((r) => r.id !== lastCreatedId);
    saveRegistrations(registrations);
    lastCreatedId = null;
    resetToForm();
  });

  syncPartyModeUI();
  renderSlots();
  updateSummary();
})();
