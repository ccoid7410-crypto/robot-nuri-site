window.RobotNuri = (() => {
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
    loadRegistrations,
    saveRegistrations,
    getSlotById,
    getSlotCount,
    formatDateTime,
    escapeHtml,
    exportRegistrationsCSV,
  };
})();
