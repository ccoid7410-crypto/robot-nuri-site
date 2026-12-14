(function boot() {
  // 브라우저 캐시에 남은 옛 shared.js(localStorage 버전)가 로드된 경우, 새 파일을 받아 다시 시작
  if (!window.RobotNuri || typeof window.RobotNuri.apiFetch !== "function") {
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

  const { apiFetch, formatDateTime, escapeHtml } = window.RobotNuri;

  let serverState = null;
  let selectedSlotId = null;
  let lastCreated = null; // { id, cancelToken }

  // DOM
  const applicationView = document.getElementById("application-view");
  const receiptView = document.getElementById("receipt-view");
  const assignmentBoardView = document.getElementById("assignment-board-view");
  const metaDeadline = document.getElementById("meta-deadline");

  const form = document.getElementById("booth-form");
  const submitBtn = document.getElementById("submit-btn");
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

  function getSlotById(slotId) {
    if (!serverState || !serverState.slots) return null;
    return serverState.slots.find((s) => s.id === slotId) || null;
  }

  function renderSlots() {
    if (!serverState) return;
    slotGrid.innerHTML = "";

    // 선택했던 회차가 그사이 다른 사람 신청으로 꽉 찼으면 선택 해제
    const selected = getSlotById(selectedSlotId);
    if (selected && selected.used >= selected.capacity) {
      selectedSlotId = null;
      slotError.textContent = `${selected.label}은(는) 방금 정원이 찼습니다. 다른 시간대를 선택해 주세요.`;
    }

    serverState.slots.forEach((slot) => {
      const isOver = slot.used >= slot.capacity;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = isOver;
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
          ${isOver ? "마감" : `${slot.used}/${slot.capacity}팀`}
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

    totalCountEl.textContent = String(serverState.totalCount || 0);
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

  async function resetToForm() {
    form.reset();
    selectedSlotId = null;
    syncPartyModeUI();
    receiptView.classList.add("is-hidden");
    await fetchAndRenderState();
  }

  function renderAssignmentBoard() {
    if (!serverState || !serverState.board) return;
    const board = serverState.board;
    const confirmedTotal = Object.values(board).reduce((sum, list) => sum + list.length, 0);

    boardMeta.textContent = `회차별 선착순 접수 결과 · 총 ${confirmedTotal}팀 확정 (1인 1회)`;

    const query = boardSearch.value.trim().toLowerCase();
    boardSlotsList.innerHTML = "";

    serverState.slots.forEach((slot) => {
      const confirmedList = board[slot.id] || [];
      const winners = confirmedList.filter((entry) => {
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
          ? `<div class="board-empty">${query ? "검색 결과 없음" : "신청한 팀이 없습니다."}</div>`
          : winners
              .map((entry) => {
                const names = (entry.participants || [])
                  .map(
                    (p) =>
                      `<span class="mono">${escapeHtml(p.studentId)}</span> ${escapeHtml(p.name)}`
                  )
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
          <span class="slot-cap">${confirmedList.length}/${slot.capacity}팀 확정</span>
        </div>
        <div class="board-winners-wrap">${rowsHtml}</div>
      `;

      boardSlotsList.appendChild(block);
    });
  }

  function renderPageState() {
    if (!serverState) return;
    const { settings, totalCount } = serverState;
    totalCountEl.textContent = String(totalCount || 0);
    metaDeadline.textContent = settings.manualClosed
      ? "마감됨"
      : formatDateTime(settings.deadline);

    if (settings.isClosed) {
      overallStatus.textContent = "접수 마감 · 명단 공개";
      overallStatus.classList.add("is-full");
      applicationView.classList.add("is-hidden");
      receiptView.classList.add("is-hidden");
      assignmentBoardView.classList.remove("is-hidden");
      renderAssignmentBoard();
    } else {
      overallStatus.textContent = "선착순 접수 중";
      overallStatus.classList.remove("is-full");
      assignmentBoardView.classList.add("is-hidden");
      if (receiptView.classList.contains("is-hidden")) {
        applicationView.classList.remove("is-hidden");
      }
      renderSlots();
      updateSummary();
    }
  }

  async function fetchAndRenderState(silent = false) {
    try {
      serverState = await apiFetch("/api/state");
      renderPageState();
    } catch (err) {
      if (!silent) {
        formError.textContent = err.message || "서버 상태를 불러오지 못했습니다.";
      }
    }
  }

  modeRadios.forEach((radio) => {
    radio.addEventListener("change", syncPartyModeUI);
  });

  form.addEventListener("submit", async (e) => {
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

    submitBtn.disabled = true;
    try {
      const res = await apiFetch("/api/registrations", {
        method: "POST",
        body: JSON.stringify({
          slotId: selectedSlotId,
          mode,
          participants,
        }),
      });
      lastCreated = { id: res.entry.id, cancelToken: res.cancelToken };
      await fetchAndRenderState();
      showReceipt(res.entry);
    } catch (err) {
      formError.textContent = err.message;
      await fetchAndRenderState();
    } finally {
      submitBtn.disabled = false;
    }
  });

  newApplyBtn.addEventListener("click", resetToForm);

  cancelThisBtn.addEventListener("click", async () => {
    if (!lastCreated) return;
    if (!confirm("방금 접수한 신청을 취소할까요?")) return;
    try {
      await apiFetch(`/api/registrations/${encodeURIComponent(lastCreated.id)}`, {
        method: "DELETE",
        headers: { "X-Cancel-Token": lastCreated.cancelToken },
      });
      lastCreated = null;
      await resetToForm();
    } catch (err) {
      alert(err.message);
    }
  });

  boardSearch.addEventListener("input", renderAssignmentBoard);

  syncPartyModeUI();
  fetchAndRenderState();

  // 다른 사람이 신청한 인원 수 / 마감 상태를 주기적으로 반영
  setInterval(() => {
    if (document.hidden || submitBtn.disabled) return;
    fetchAndRenderState(true);
  }, 10000);
})();
