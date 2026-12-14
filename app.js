(() => {
  const {
    TIME_SLOTS,
    loadSettings,
    isDeadlinePassed,
    loadRegistrations,
    saveRegistrations,
    loadAssignments,
    saveAssignments,
    getSlotById,
    getSlotCount,
    formatDateTime,
    escapeHtml,
    runRandomAssignment,
  } = window.RobotNuri;

  let registrations = loadRegistrations();
  let settings = loadSettings();
  let selectedSlotId = null;
  let lastCreatedId = null;

  // DOM
  const applicationView = document.getElementById("application-view");
  const receiptView = document.getElementById("receipt-view");
  const assignmentBoardView = document.getElementById("assignment-board-view");
  const metaDeadline = document.getElementById("meta-deadline");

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

  const boardMeta = document.getElementById("board-meta");
  const boardSearch = document.getElementById("board-search");
  const boardSlotsList = document.getElementById("board-slots-list");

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

    TIME_SLOTS.forEach((slot) => {
      const used = getSlotCount(registrations, slot.id);
      const isOver = used > slot.capacity;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn" + (selectedSlotId === slot.id ? " is-selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(selectedSlotId === slot.id));
      btn.dataset.slotId = slot.id;

      btn.innerHTML = `
        <span class="slot-left">
          <span class="slot-label">${slot.label}</span>
          <span class="slot-time">${slot.time}</span>
        </span>
        <span class="slot-cap ${isOver ? "is-lottery" : ""}">
          ${used}/${slot.capacity}팀${isOver ? " · 추첨" : ""}
        </span>
      `;

      btn.addEventListener("click", () => {
        selectedSlotId = slot.id;
        slotError.textContent = "";
        renderSlots();
        updateSummary();
      });

      slotGrid.appendChild(btn);
    });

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

    if (isDeadlinePassed(settings)) {
      renderPageState();
      return false;
    }

    if (!selectedSlotId) {
      slotError.textContent = "체험할 시간대를 먼저 선택해 주세요.";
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

    if (mode === "pair") {
      const p2Id = p2IdInput.value.trim();
      const p2Name = p2NameInput.value.trim();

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

  function renderAssignmentBoard() {
    let assignments = loadAssignments();
    if (!assignments) {
      assignments = runRandomAssignment(registrations);
      saveAssignments(assignments);
    }

    boardMeta.textContent = `배정 일시: ${formatDateTime(assignments.createdAt)} · 총 ${assignments.totalApplications}건 신청 중 ${assignments.totalWinners}팀 당첨 (1인 최대 1회)`;

    const query = boardSearch.value.trim().toLowerCase();
    boardSlotsList.innerHTML = "";

    TIME_SLOTS.forEach((slot) => {
      const slotRes = assignments.slots[slot.id] || { winners: [], waitlisted: [] };
      const winners = slotRes.winners.filter((entry) => {
        if (!query) return true;
        return (entry.participants || []).some(
          (p) =>
            String(p.studentId || "").toLowerCase().includes(query) ||
            String(p.name || "").toLowerCase().includes(query)
        );
      });

      const block = document.createElement("div");
      block.className = "board-slot-block";

      const rowsHtml =
        winners.length === 0
          ? `<div class="board-empty">${query ? "검색 결과 없음" : "배정된 팀이 없습니다."}</div>`
          : winners
              .map((entry) => {
                const names = (entry.participants || [])
                  .map((p) => `<span class="mono">${escapeHtml(p.studentId)}</span> ${escapeHtml(p.name)}`)
                  .join(" / ");
                return `
                  <div class="board-winner-row">
                    <span class="mono board-ticket">${escapeHtml(entry.ticketNo)}</span>
                    <span class="board-names">${names}</span>
                    <span class="mode-badge">${entry.mode === "pair" ? "2인 페어" : "1인"}</span>
                  </div>
                `;
              })
              .join("");

      block.innerHTML = `
        <div class="board-slot-head">
          <div>
            <strong>${slot.label}</strong>
            <span class="mono board-time">${slot.time}</span>
          </div>
          <span class="slot-cap">${slotRes.winners.length}/${slot.capacity}팀 확정</span>
        </div>
        <div class="board-winners-wrap">${rowsHtml}</div>
      `;

      boardSlotsList.appendChild(block);
    });
  }

  function renderPageState() {
    settings = loadSettings();
    registrations = loadRegistrations();
    totalCountEl.textContent = String(registrations.length);
    metaDeadline.textContent = settings.manualClosed
      ? "마감됨"
      : formatDateTime(settings.deadline);

    if (isDeadlinePassed(settings)) {
      overallStatus.textContent = "기한 종료 · 배정 공개";
      overallStatus.classList.add("is-full");
      applicationView.classList.add("is-hidden");
      receiptView.classList.add("is-hidden");
      assignmentBoardView.classList.remove("is-hidden");
      renderAssignmentBoard();
    } else {
      overallStatus.textContent = "접수 중 (중복 가능)";
      overallStatus.classList.remove("is-full");
      assignmentBoardView.classList.add("is-hidden");
      if (receiptView.classList.contains("is-hidden")) {
        applicationView.classList.remove("is-hidden");
      }
      renderSlots();
      updateSummary();
    }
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

  boardSearch.addEventListener("input", renderAssignmentBoard);

  window.addEventListener("storage", () => {
    renderPageState();
  });

  syncPartyModeUI();
  renderPageState();
})();
