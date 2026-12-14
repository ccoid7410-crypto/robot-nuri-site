window.RobotNuri = (() => {
  const STORAGE_KEY = "robotNuriRegistrations_v1";
  const SETTINGS_KEY = "robotNuriSettings_v1";
  const ASSIGNMENTS_KEY = "robotNuriAssignments_v1";
  const ADMIN_AUTH_KEY = "robotNuriAdminAuth_v1";
  const ADMIN_SESSION_KEY = "robotNuriAdminSession_v1";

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

  function getDefaultDeadlineISO() {
    const d = new Date();
    d.setHours(18, 0, 0, 0);
    if (d.getTime() <= Date.now()) {
      d.setDate(d.getDate() + 1);
    }
    return toLocalInputValue(d);
  }

  function toLocalInputValue(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            deadline: parsed.deadline || getDefaultDeadlineISO(),
            manualClosed: Boolean(parsed.manualClosed),
          };
        }
      }
    } catch {
      // ignore
    }
    return {
      deadline: getDefaultDeadlineISO(),
      manualClosed: false,
    };
  }

  function saveSettings(settings) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  function isDeadlinePassed(settings) {
    if (settings.manualClosed) return true;
    if (!settings.deadline) return false;
    const t = new Date(settings.deadline).getTime();
    return Number.isFinite(t) && Date.now() >= t;
  }

  function loadRegistrations() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRegistrations(list) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  }

  function loadAssignments() {
    try {
      const raw = localStorage.getItem(ASSIGNMENTS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveAssignments(data) {
    localStorage.setItem(ASSIGNMENTS_KEY, JSON.stringify(data));
  }

  function clearAssignments() {
    localStorage.removeItem(ASSIGNMENTS_KEY);
  }

  function getSlotById(slotId) {
    return TIME_SLOTS.find((s) => s.id === slotId) || null;
  }

  function getSlotCount(list, slotId) {
    return list.filter((r) => r.slotId === slotId).length;
  }

  function formatDateTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || "");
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

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /**
   * 랜덤 배정 (중복 신청 허용, 1인당 최대 1회 당첨 제한)
   * - 회차 순서를 무작위로 섞어 특정 회차 편중을 방지합니다.
   * - 각 회차 내 신청자도 무작위로 섞은 뒤, 아직 당첨되지 않은 학번만 당첨 처리합니다.
   */
  function runRandomAssignment(registrations) {
    const wonStudentIds = new Set();
    const slotResults = {};

    TIME_SLOTS.forEach((s) => {
      slotResults[s.id] = { winners: [], waitlisted: [] };
    });

    const shuffledSlots = shuffleArray(TIME_SLOTS);

    shuffledSlots.forEach((slot) => {
      const candidates = shuffleArray(
        registrations.filter((r) => r.slotId === slot.id)
      );

      candidates.forEach((entry) => {
        const ids = (entry.participants || []).map((p) =>
          String(p.studentId || "").trim().toLowerCase()
        );
        const alreadyWon = ids.some((id) => wonStudentIds.has(id));

        if (slotResults[slot.id].winners.length < slot.capacity && !alreadyWon) {
          slotResults[slot.id].winners.push(entry);
          ids.forEach((id) => wonStudentIds.add(id));
        } else {
          slotResults[slot.id].waitlisted.push({
            entry,
            reason: alreadyWon ? "타 회차 당첨(1인 1회 제한)" : "정원 초과 추첨 제외",
          });
        }
      });
    });

    return {
      createdAt: new Date().toISOString(),
      totalApplications: registrations.length,
      totalWinners: Object.values(slotResults).reduce(
        (sum, s) => sum + s.winners.length,
        0
      ),
      slots: slotResults,
    };
  }

  // LAN HTTP 환경에서도 동작하는 경량 해시 (SHA-256 우선, 미지원 시 폴백)
  async function hashPassword(password) {
    const text = `robot-nuri::${password}`;
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const buf = await window.crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    let h1 = 0x811c9dc5;
    let h2 = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x01000193);
    }
    return `${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
  }

  function hasAdminPassword() {
    return Boolean(localStorage.getItem(ADMIN_AUTH_KEY));
  }

  async function setAdminPassword(password) {
    const hashed = await hashPassword(password);
    localStorage.setItem(ADMIN_AUTH_KEY, hashed);
    sessionStorage.setItem(ADMIN_SESSION_KEY, hashed);
  }

  async function verifyAdminPassword(password) {
    const saved = localStorage.getItem(ADMIN_AUTH_KEY);
    if (!saved) return false;
    const hashed = await hashPassword(password);
    const ok = hashed === saved;
    if (ok) {
      sessionStorage.setItem(ADMIN_SESSION_KEY, hashed);
    }
    return ok;
  }

  function isAdminLoggedIn() {
    const saved = localStorage.getItem(ADMIN_AUTH_KEY);
    const sess = sessionStorage.getItem(ADMIN_SESSION_KEY);
    return Boolean(saved && sess && saved === sess);
  }

  function logoutAdmin() {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  }

  function exportRegistrationsCSV(list) {
    if (list.length === 0) {
      alert("내보낼 신청 내역이 없습니다.");
      return;
    }

    const header = [
      "접수번호",
      "회차",
      "시간대",
      "구분",
      "참가자1_학번",
      "참가자1_이름",
      "참가자2_학번",
      "참가자2_이름",
      "체크인",
      "접수시각",
    ];

    const lines = list.map((r) => {
      const slot = getSlotById(r.slotId);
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
        r.checkedIn ? "완료" : "대기",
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

  return {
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
  };
})();
