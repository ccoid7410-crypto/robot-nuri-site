window.RobotNuri = (() => {
  const ADMIN_TOKEN_KEY = "robotNuriAdminToken_v1";

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(url, { ...options, headers });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const msg = (data && data.detail) || `요청에 실패했습니다 (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function getAdminToken() {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) || "";
  }

  function setAdminToken(token) {
    if (token) {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  }

  function adminFetch(url, options = {}) {
    const token = getAdminToken();
    const headers = {
      ...(options.headers || {}),
      ...(token ? { "X-Admin-Token": token } : {}),
    };
    return apiFetch(url, { ...options, headers });
  }

  function pollWhileVisible(refresh) {
    let pending = false;

    async function tick() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        await refresh();
      } finally {
        pending = false;
      }
    }

    setInterval(tick, 2000);
    document.addEventListener("visibilitychange", tick);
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

  function exportRegistrationsCSV(list, slots) {
    if (!list || list.length === 0) {
      alert("내보낼 신청 내역이 없습니다.");
      return;
    }

    const slotMap = new Map((slots || []).map((s) => [s.id, s]));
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
      "팀 번호",
    ];

    const lines = list.map((r) => {
      const slot = slotMap.get(r.slotId);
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
        r.slotOrder ?? "",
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
    apiFetch,
    adminFetch,
    pollWhileVisible,
    getAdminToken,
    setAdminToken,
    formatDateTime,
    escapeHtml,
    exportRegistrationsCSV,
  };
})();
