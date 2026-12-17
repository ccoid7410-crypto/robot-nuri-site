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

  const { apiFetch, pollWhileVisible, formatDateTime, escapeHtml } = window.RobotNuri;

  let serverState = null;
  let stateRequest = null;
  let selectedSlotId = null;
  let slotMessage = "";
  let lastCreated = null; // { id, cancelToken }
  let submitting = false;

  // DOM
  const applicationView = document.getElementById("application-view");
  const receiptView = document.getElementById("receipt-view");
  const assignmentBoardView = document.getElementById("assignment-board-view");
  const metaDeadline = document.getElementById("meta-deadline");
  const siteNotice = document.getElementById("site-notice");
  const siteNoticeText = document.getElementById("site-notice-text");

  const form = document.getElementById("booth-form");
  const submitBtn = document.getElementById("submit-btn");
  const slotGrid = document.getElementById("slot-grid");
  const slotError = document.getElementById("slot-error");
  const formError = document.getElementById("form-error");
  const overallStatus = document.getElementById("overall-status");
  const selectionSummary = document.getElementById("selection-summary");
  const totalCountEl = document.getElementById("total-count");

  const modeRadios = document.querySelectorAll('input[name="partyMode"]');
  const pairMode = document.getElementById("mode-pair");
  const pairModeBadge = document.getElementById("mode-pair-badge");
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
  const myRegsBox = document.getElementById("my-regs");

  // 이 기기에서 한 신청(id + 조회/취소 토큰)을 저장해 두고, 다시 들어오면 접수증을 복원한다.
  // 실제 신청 데이터는 서버 DB에 있고, 기기에는 "내 접수증 열쇠"만 남긴다.
  const MY_REGS_KEY = "robotNuriMyRegs_v1";

  function loadMyRegs() {
    try {
      const list = JSON.parse(localStorage.getItem(MY_REGS_KEY) || "[]");
      return Array.isArray(list) ? list.filter((x) => x && x.id && x.cancelToken) : [];
    } catch {
      return [];
    }
  }

  function saveMyRegs(list) {
    try {
      localStorage.setItem(MY_REGS_KEY, JSON.stringify(list));
    } catch {
      // 저장 불가(사생활 보호 모드 등)면 조용히 무시
    }
  }

  function rememberReg(entry, cancelToken) {
    const list = loadMyRegs().filter((x) => x.id !== entry.id);
    list.push({ id: entry.id, cancelToken, ticketNo: entry.ticketNo, slotId: entry.slotId });
    saveMyRegs(list);
  }

  function forgetReg(id) {
    saveMyRegs(loadMyRegs().filter((x) => x.id !== id));
  }

  function forgetRemovedSlots() {
    const saved = loadMyRegs();
    const remaining = saved.filter((registration) => !registration.slotId || getSlotById(registration.slotId));
    if (remaining.length !== saved.length) saveMyRegs(remaining);

    const receiptTime = receiptDetails.querySelector("[data-receipt-slot]");
    if (!receiptView.classList.contains("is-hidden") && receiptTime && !getSlotById(receiptTime.dataset.receiptSlot)) {
      lastCreated = null;
      receiptView.classList.add("is-hidden");
      slotMessage = "예약한 회차가 삭제되어 예약이 취소됐어요.";
    }
  }

  function renderMyRegs() {
    const list = loadMyRegs();
    const closed = serverState && serverState.settings && serverState.settings.isClosed;
    const visible = list.length > 0 && !closed && receiptView.classList.contains("is-hidden");
    myRegsBox.classList.toggle("is-hidden", !visible);
    if (!visible) return;

    myRegsBox.innerHTML = `
      <span class="my-regs-title">신청 내역</span>
      <div class="my-regs-list">
        ${list
          .map((r) => {
            const slot = getSlotById(r.slotId);
            return `<button type="button" class="btn-small" data-my-reg="${escapeHtml(r.id)}">
              ${escapeHtml(r.ticketNo || "")}${slot ? ` · ${escapeHtml(slot.label)}` : ""} 접수증 보기
            </button>`;
          })
          .join("")}
      </div>
    `;
  }

  async function openSavedReceipt(id, { silent = false } = {}) {
    const cred = loadMyRegs().find((x) => x.id === id);
    if (!cred) return;
    try {
      const res = await apiFetch(`/api/registrations/${encodeURIComponent(id)}`, {
        headers: { "X-Cancel-Token": cred.cancelToken },
      });
      lastCreated = { id: cred.id, cancelToken: cred.cancelToken };
      showReceipt(res.entry);
    } catch (err) {
      if (err.status === 404 || err.status === 403) {
        // 관리자가 삭제했거나 DB가 초기화된 신청
        forgetReg(id);
        renderMyRegs();
        if (!silent) alert("존재하지 않는 예약 접수증이에요.");
      } else if (!silent) {
        alert(err.message);
      }
    }
  }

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
    const isPair = getPartyMode() === "pair";
    const spaceKey = isPair ? "pairSpots" : "singleSpots";
    const pairClosed = serverState.slots.every((slot) => slot.pairSpots === 0);
    const noSpaces = serverState.slots.every((slot) => slot[spaceKey] === 0);
    if (pairMode.disabled !== pairClosed) {
      pairMode.disabled = pairClosed;
      pairModeBadge.textContent = pairClosed ? "마감됨" : "2인 1팀";
    }
    slotGrid.innerHTML = "";

    const selected = getSlotById(selectedSlotId);
    if (selectedSlotId && !selected) {
      selectedSlotId = null;
      if (!slotMessage) slotMessage = "선택한 회차가 삭제됐어요. 다른 시간을 골라 주세요.";
    } else if (selected && selected[spaceKey] === 0) {
      selectedSlotId = null;
      slotMessage = isPair && selected.singleSpots > 0
        ? `${selected.label}는 팀 신청이 마감됐어요. 다른 시간을 골라 주세요.`
        : `${selected.label}가 마감됐어요. 다른 시간을 골라 주세요.`;
    }

    for (const slot of serverState.slots) {
      const remaining = slot[spaceKey];
      const isFull = remaining === 0;
      const closedLabel = isPair && slot.singleSpots > 0 ? "팀 신청 마감됨" : "마감됨";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = isFull;
      btn.className = "slot-btn" + (selectedSlotId === slot.id ? " is-selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(selectedSlotId === slot.id));
      btn.dataset.slotId = slot.id;

      btn.innerHTML = `
        <span class="slot-left">
          <span class="slot-label">${slot.label}</span>
          <span class="slot-time">${slot.time}</span>
        </span>
        <span class="slot-cap ${remaining === 1 ? "is-last" : ""}">
          ${isFull ? closedLabel : `${remaining}${isPair ? "팀" : "자리"} 남음`}
        </span>
      `;

      btn.addEventListener("click", () => {
        selectedSlotId = slot.id;
        slotMessage = "";
        renderSlots();
        updateSummary();
      });

      slotGrid.appendChild(btn);
    }

    const availabilityMessage = slotMessage || (noSpaces
      ? `모든 회차의 ${isPair ? "팀 " : ""}신청이 마감됐어요.`
      : "");
    if (slotError.textContent !== availabilityMessage) slotError.textContent = availabilityMessage;
    submitBtn.disabled = submitting || noSpaces;
  }

  function syncPartyModeUI() {
    const mode = getPartyMode();
    const isPair = mode === "pair";

    p1Legend.textContent = isPair ? "참가자 본인" : "참가자";
    p2Box.classList.toggle("is-hidden", !isPair);
    p2Box.disabled = !isPair;
    p2IdInput.required = isPair;
    p2NameInput.required = isPair;

    if (!isPair) {
      p2IdInput.value = "";
      p2NameInput.value = "";
    }

    formError.textContent = "";
    renderSlots();
    updateSummary();
  }

  function updateSummary() {
    const slot = getSlotById(selectedSlotId);
    const modeText = getPartyMode() === "pair" ? "2명" : "1명";

    if (!slot) {
      selectionSummary.innerHTML = `시간을 골라 주세요 · <strong>${modeText}</strong>`;
    } else {
      selectionSummary.innerHTML = `선택: <strong>${slot.label} (${slot.time})</strong> · <strong>${modeText}</strong>`;
    }
  }

  function validateForm() {
    slotError.textContent = "";
    formError.textContent = "";

    if (!selectedSlotId) {
      slotMessage = "먼저 체험할 시간을 골라 주세요.";
      slotError.textContent = slotMessage;
      // 폰에서는 제출 버튼이 맨 아래라 메시지가 화면 밖에 있으므로 시간대 목록으로 이동
      slotGrid.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }

    const p1Id = p1IdInput.value.trim();
    const p1Name = p1NameInput.value.trim();
    const mode = getPartyMode();

    if (!p1Id || !p1Name) {
      formError.textContent = "학번과 이름을 모두 적어 주세요.";
      (!p1Id ? p1IdInput : p1NameInput).focus();
      return false;
    }

    if (!/^[0-9]{4}$/.test(p1Id)) {
      formError.textContent = "학번은 숫자 4자로 적어 주세요.";
      p1IdInput.focus();
      return false;
    }

    if (mode === "pair") {
      const p2Id = p2IdInput.value.trim();
      const p2Name = p2NameInput.value.trim();

      if (!p2Id || !p2Name) {
        formError.textContent = "함께하는 친구의 학번과 이름도 적어 주세요.";
        (!p2Id ? p2IdInput : p2NameInput).focus();
        return false;
      }

      if (!/^[0-9]{4}$/.test(p2Id)) {
        formError.textContent = "함께하는 친구의 학번은 숫자 4자로 적어 주세요.";
        p2IdInput.focus();
        return false;
      }

      if (p1Id.toLowerCase() === p2Id.toLowerCase()) {
        formError.textContent = "두 사람의 학번이 같아요. 다시 확인해 주세요.";
        p2IdInput.focus();
        return false;
      }
    }

    return true;
  }

  function renderReceiptTime() {
    const time = receiptDetails.querySelector("[data-receipt-slot]");
    if (!time) return;
    const slot = getSlotById(time.dataset.receiptSlot);
    time.textContent = slot ? `${slot.label} (${slot.time})` : time.dataset.receiptSlot;
  }

  function showReceipt(entry) {
    if (serverState && !getSlotById(entry.slotId)) {
      forgetReg(entry.id);
      lastCreated = null;
      slotMessage = "예약한 회차가 삭제되어 예약이 취소됐어요.";
      renderPageState();
      return;
    }
    receiptTicket.textContent = entry.ticketNo;

    const participantRows = entry.participants
      .map(
        (p, idx) => `
        <div class="receipt-row">
          <dt>${entry.mode === "pair" ? (idx === 0 ? "참가자 본인" : "함께하는 친구") : "참가자"}</dt>
          <dd>${escapeHtml(p.studentId)} · ${escapeHtml(p.name)}</dd>
        </div>`
      )
      .join("");

    receiptDetails.innerHTML = `
      <div class="receipt-row">
        <dt>예약 시간</dt>
        <dd data-receipt-slot="${escapeHtml(entry.slotId)}"></dd>
      </div>
      <div class="receipt-row">
        <dt>인원</dt>
        <dd>${entry.mode === "pair" ? "2명" : "1명"}</dd>
      </div>
      ${participantRows}
      <div class="receipt-row">
        <dt>신청 시각</dt>
        <dd>${formatDateTime(entry.createdAt)}</dd>
      </div>
    `;
    renderReceiptTime();

    const closed = serverState && serverState.settings && serverState.settings.isClosed;
    cancelThisBtn.classList.toggle("is-hidden", Boolean(closed));

    applicationView.classList.add("is-hidden");
    receiptView.classList.remove("is-hidden");
    renderMyRegs();
    receiptView.scrollIntoView({ block: "start" });
  }

  async function resetToForm() {
    form.reset();
    selectedSlotId = null;
    slotMessage = "";
    syncPartyModeUI();
    receiptView.classList.add("is-hidden");
    await fetchAndRenderState();
  }

  function renderAssignmentBoard() {
    if (!serverState || !serverState.board) return;
    const board = serverState.board;
    const confirmedTotal = Object.values(board).reduce((sum, list) => sum + list.length, 0);

    boardMeta.textContent = `신청이 마감됐어요 · 총 ${confirmedTotal}팀 확정`;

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
          ? `<div class="board-empty">${query ? "찾는 이름이 없어요" : "신청한 팀이 없어요."}</div>`
          : winners
              .map((entry) => {
                const names = (entry.participants || [])
                  .map(
                    (p) =>
                      `<span class="mono">${escapeHtml(p.studentId)}</span> ${escapeHtml(p.name)}`
                  )
                  .join(" / ");
                const tickets = entry.ticketNos.map(escapeHtml).join(" · ");
                return `
                  <div class="board-winner-row">
                    <strong>${entry.slotOrder}팀</strong>
                    <div class="board-names">
                      ${names}
                      <span class="mono board-ticket">${tickets}</span>
                    </div>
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
    forgetRemovedSlots();
    const { settings, totalCount } = serverState;
    totalCountEl.textContent = String(totalCount || 0);
    metaDeadline.textContent = settings.manualClosed
      ? "마감됨"
      : formatDateTime(settings.deadline);

    if (settings.isClosed) {
      overallStatus.textContent = "접수 종료";
      overallStatus.classList.add("is-full");
      applicationView.classList.add("is-hidden");
      receiptView.classList.add("is-hidden");
      assignmentBoardView.classList.remove("is-hidden");
      renderAssignmentBoard();
    } else {
      const allFull = serverState.slots.every((s) => s.singleSpots === 0);
      overallStatus.textContent = allFull ? "접수 불가" : "선착순 접수 중";
      overallStatus.classList.toggle("is-full", allFull);
      assignmentBoardView.classList.add("is-hidden");
      if (receiptView.classList.contains("is-hidden")) {
        applicationView.classList.remove("is-hidden");
      }
      renderSlots();
      updateSummary();
      if (!receiptView.classList.contains("is-hidden")) renderReceiptTime();
    }
    renderMyRegs();
  }

  async function fetchAndRenderState(silent = false) {
    if (silent && stateRequest) return;
    stateRequest?.abort();
    const request = new AbortController();
    stateRequest = request;
    try {
      const { notice = "", ...data } = await apiFetch("/api/state", { signal: request.signal });
      if (request.signal.aborted) return;
      if (siteNoticeText.textContent !== notice) {
        siteNotice.classList.toggle("is-hidden", !notice);
        siteNoticeText.textContent = notice;
      }
      if (silent && JSON.stringify(data) === JSON.stringify(serverState)) return;
      serverState = data;
      renderPageState();
    } catch (err) {
      if (!silent && !request.signal.aborted) {
        formError.textContent = err.message || "서버 상태를 불러오지 못했습니다.";
      }
    } finally {
      if (stateRequest === request) stateRequest = null;
    }
  }

  modeRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      slotMessage = "";
      syncPartyModeUI();
    });
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submitting || !validateForm()) return;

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

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = "신청 중…";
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
      rememberReg(res.entry, res.cancelToken);
      await fetchAndRenderState();
      showReceipt(res.entry);
    } catch (err) {
      formError.textContent = err.message;
      await fetchAndRenderState();
      // 정원이 차서 선택이 풀렸으면 시간대 목록으로, 아니면 오류 문구로 이동
      (selectedSlotId ? formError : slotGrid).scrollIntoView({ behavior: "smooth", block: "center" });
    } finally {
      submitting = false;
      submitBtn.textContent = "신청하기";
      renderSlots(); // 버튼 활성 상태(전 회차 마감 여부 포함) 다시 계산
    }
  });

  newApplyBtn.addEventListener("click", resetToForm);

  cancelThisBtn.addEventListener("click", async () => {
    if (!lastCreated) return;
    if (!confirm("이 예약을 취소할까요? 취소하면 자리가 다른 사람에게 넘어가요.")) return;
    try {
      await apiFetch(`/api/registrations/${encodeURIComponent(lastCreated.id)}`, {
        method: "DELETE",
        headers: { "X-Cancel-Token": lastCreated.cancelToken },
      });
      forgetReg(lastCreated.id);
      lastCreated = null;
      await resetToForm();
    } catch (err) {
      alert(err.message);
    }
  });

  boardSearch.addEventListener("input", renderAssignmentBoard);

  myRegsBox.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-my-reg]");
    if (btn) openSavedReceipt(btn.dataset.myReg);
  });

  syncPartyModeUI();
  fetchAndRenderState().then(() => {
    // 이 기기에 신청 기록이 있으면 가장 최근 접수증으로 바로 이동
    const mine = loadMyRegs();
    const closed = serverState && serverState.settings && serverState.settings.isClosed;
    if (mine.length > 0 && !closed) {
      openSavedReceipt(mine[mine.length - 1].id, { silent: true });
    }
  });

  pollWhileVisible(() => {
    if (!submitting) return fetchAndRenderState(true);
  });
})();
