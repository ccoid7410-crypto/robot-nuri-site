import hashlib
import json
import os
import random
import re
import secrets
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

KST = timezone(timedelta(hours=9))
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", BASE_DIR / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "robot_nuri.db"

TIME_SLOTS = [
    {"id": "t1", "label": "1회차", "time": "10:00 – 10:25", "capacity": 3},
    {"id": "t2", "label": "2회차", "time": "10:35 – 11:00", "capacity": 3},
    {"id": "t3", "label": "3회차", "time": "11:10 – 11:35", "capacity": 3},
    {"id": "t4", "label": "4회차", "time": "13:00 – 13:25", "capacity": 3},
    {"id": "t5", "label": "5회차", "time": "13:35 – 14:00", "capacity": 3},
    {"id": "t6", "label": "6회차", "time": "14:10 – 14:35", "capacity": 3},
    {"id": "t7", "label": "7회차", "time": "14:45 – 15:10", "capacity": 3},
    {"id": "t8", "label": "8회차", "time": "15:20 – 15:45", "capacity": 3},
]
SLOT_IDS = {s["id"] for s in TIME_SLOTS}

db_lock = threading.Lock()
conn = sqlite3.connect(DB_PATH, check_same_thread=False)
conn.row_factory = sqlite3.Row


def now_kst() -> datetime:
    return datetime.now(KST)


def default_deadline_str() -> str:
    n = now_kst()
    target = n.replace(hour=18, minute=0, second=0, microsecond=0)
    if target <= n:
        target += timedelta(days=1)
    return target.strftime("%Y-%m-%dT%H:%M")


def init_db() -> None:
    with db_lock:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS registrations (
                id TEXT PRIMARY KEY,
                ticket_no TEXT NOT NULL,
                slot_id TEXT NOT NULL,
                mode TEXT NOT NULL,
                p1_id TEXT NOT NULL,
                p1_name TEXT NOT NULL,
                p2_id TEXT,
                p2_name TEXT,
                checked_in INTEGER NOT NULL DEFAULT 0,
                cancel_token TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS admin_sessions (
                token TEXT PRIMARY KEY,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('deadline', ?)",
            (default_deadline_str(),),
        )
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('manual_closed', '0')"
        )
        conn.commit()


init_db()


def get_setting(key: str, default: Optional[str] = None) -> Optional[str]:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key: str, value: Optional[str]) -> None:
    if value is None:
        conn.execute("DELETE FROM settings WHERE key = ?", (key,))
    else:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )


def load_settings_dict() -> dict:
    deadline = get_setting("deadline", default_deadline_str()) or default_deadline_str()
    manual_closed = get_setting("manual_closed", "0") == "1"
    closed = manual_closed
    if not closed and deadline:
        try:
            dt = datetime.strptime(deadline, "%Y-%m-%dT%H:%M").replace(tzinfo=KST)
            if now_kst() >= dt:
                closed = True
        except ValueError:
            pass
    return {
        "deadline": deadline,
        "manualClosed": manual_closed,
        "isClosed": closed,
    }


def row_to_entry(row: sqlite3.Row) -> dict:
    participants = [{"studentId": row["p1_id"], "name": row["p1_name"]}]
    if row["mode"] == "pair" and row["p2_id"]:
        participants.append({"studentId": row["p2_id"], "name": row["p2_name"] or ""})
    return {
        "id": row["id"],
        "ticketNo": row["ticket_no"],
        "slotId": row["slot_id"],
        "mode": row["mode"],
        "participants": participants,
        "checkedIn": bool(row["checked_in"]),
        "createdAt": row["created_at"],
    }


def load_all_registrations() -> List[dict]:
    rows = conn.execute("SELECT * FROM registrations ORDER BY created_at ASC").fetchall()
    return [row_to_entry(r) for r in rows]


def load_assignments_dict() -> Optional[dict]:
    raw = get_setting("assignments_json")
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def run_random_assignment_logic(registrations: List[dict]) -> dict:
    won_student_ids = set()
    slot_results = {s["id"]: {"winners": [], "waitlisted": []} for s in TIME_SLOTS}

    shuffled_slots = list(TIME_SLOTS)
    random.shuffle(shuffled_slots)

    for slot in shuffled_slots:
        candidates = [r for r in registrations if r["slotId"] == slot["id"]]
        random.shuffle(candidates)

        for entry in candidates:
            ids = [
                str(p.get("studentId", "")).strip().lower()
                for p in entry.get("participants", [])
            ]
            already_won = any(sid in won_student_ids for sid in ids)

            if len(slot_results[slot["id"]]["winners"]) < slot["capacity"] and not already_won:
                slot_results[slot["id"]]["winners"].append(entry)
                won_student_ids.update(ids)
            else:
                slot_results[slot["id"]]["waitlisted"].append(
                    {
                        "entry": entry,
                        "reason": (
                            "타 회차 당첨(1인 1회 제한)"
                            if already_won
                            else "정원 초과 추첨 제외"
                        ),
                    }
                )

    return {
        "createdAt": now_kst().isoformat(),
        "totalApplications": len(registrations),
        "totalWinners": sum(len(s["winners"]) for s in slot_results.values()),
        "slots": slot_results,
    }


def ensure_assignments_if_closed(settings_dict: dict) -> Optional[dict]:
    assignments = load_assignments_dict()
    if settings_dict["isClosed"] and assignments is None:
        regs = load_all_registrations()
        assignments = run_random_assignment_logic(regs)
        set_setting("assignments_json", json.dumps(assignments, ensure_ascii=False))
        conn.commit()
    return assignments


def hash_password(password: str) -> str:
    return hashlib.sha256(f"robot-nuri::{password}".encode("utf-8")).hexdigest()


def require_admin(x_admin_token: Optional[str]) -> str:
    if not x_admin_token:
        raise HTTPException(status_code=401, detail="관리자 인증이 필요합니다.")
    with db_lock:
        row = conn.execute(
            "SELECT token FROM admin_sessions WHERE token = ?", (x_admin_token,)
        ).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="세션이 만료되었습니다. 다시 로그인해 주세요.")
    return row["token"]


# Pydantic Schemas
class ParticipantIn(BaseModel):
    studentId: str
    name: str


class RegistrationIn(BaseModel):
    slotId: str
    mode: str
    participants: List[ParticipantIn]


class PasswordIn(BaseModel):
    password: str


class DeadlineIn(BaseModel):
    deadline: str


app = FastAPI(title="Robot Nuri Booth")
app.add_middleware(GZipMiddleware, minimum_size=256)


@app.middleware("http")
async def no_stale_cache(request, call_next):
    # 예전 nginx가 JS를 1시간 캐시해 브라우저마다 옛 localStorage 버전이 남는 문제 방지:
    # API는 아예 저장하지 않고, 정적 파일은 매번 서버에 재검증(ETag)하게 한다.
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    else:
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/api/state")
def api_get_state():
    with db_lock:
        settings = load_settings_dict()
        regs = load_all_registrations()
        assignments = ensure_assignments_if_closed(settings) if settings["isClosed"] else None

        counts = {s["id"]: 0 for s in TIME_SLOTS}
        for r in regs:
            if r["slotId"] in counts:
                counts[r["slotId"]] += 1

        slots_out = [{**s, "used": counts[s["id"]]} for s in TIME_SLOTS]

    return {
        "slots": slots_out,
        "settings": settings,
        "totalCount": len(regs),
        "assignments": assignments,
    }


@app.post("/api/registrations", status_code=201)
def api_create_registration(payload: RegistrationIn):
    if payload.slotId not in SLOT_IDS:
        raise HTTPException(status_code=400, detail="올바르지 않은 시간대입니다.")
    if payload.mode not in ("single", "pair"):
        raise HTTPException(status_code=400, detail="올바르지 않은 신청 구분입니다.")

    expected_len = 2 if payload.mode == "pair" else 1
    if len(payload.participants) != expected_len:
        raise HTTPException(status_code=400, detail="참가자 인원 수가 일치하지 않습니다.")

    cleaned = []
    for p in payload.participants:
        sid = p.studentId.strip()
        name = p.name.strip()
        if not sid or not name:
            raise HTTPException(status_code=400, detail="학번과 이름을 모두 입력해 주세요.")
        if not re.match(r"^[A-Za-z0-9-]{3,12}$", sid):
            raise HTTPException(
                status_code=400, detail="학번은 3~12자의 숫자 또는 영문으로 입력해 주세요."
            )
        cleaned.append((sid, name))

    if payload.mode == "pair" and cleaned[0][0].lower() == cleaned[1][0].lower():
        raise HTTPException(
            status_code=400, detail="두 참가자의 학번이 같습니다. 서로 다른 학번을 입력해 주세요."
        )

    with db_lock:
        settings = load_settings_dict()
        if settings["isClosed"]:
            raise HTTPException(status_code=400, detail="신청 기한이 종료되었습니다.")

        rows = conn.execute("SELECT ticket_no FROM registrations").fetchall()
        max_num = 0
        for row in rows:
            digits = re.sub(r"\D", "", row["ticket_no"] or "")
            if digits:
                max_num = max(max_num, int(digits))
        ticket_no = f"#RN-{max_num + 1:03d}"

        entry_id = f"{int(now_kst().timestamp() * 1000)}-{secrets.token_hex(3)}"
        cancel_token = secrets.token_urlsafe(16)
        created_at = now_kst().isoformat()

        p1_id, p1_name = cleaned[0]
        p2_id, p2_name = cleaned[1] if payload.mode == "pair" else (None, None)

        conn.execute(
            """
            INSERT INTO registrations (
                id, ticket_no, slot_id, mode,
                p1_id, p1_name, p2_id, p2_name,
                checked_in, cancel_token, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
            """,
            (
                entry_id,
                ticket_no,
                payload.slotId,
                payload.mode,
                p1_id,
                p1_name,
                p2_id,
                p2_name,
                cancel_token,
                created_at,
            ),
        )
        conn.commit()

        row = conn.execute("SELECT * FROM registrations WHERE id = ?", (entry_id,)).fetchone()
        entry = row_to_entry(row)

    return {"entry": entry, "cancelToken": cancel_token}


@app.delete("/api/registrations/{entry_id}")
def api_cancel_own_registration(
    entry_id: str,
    x_cancel_token: Optional[str] = Header(default=None),
):
    if not x_cancel_token:
        raise HTTPException(status_code=401, detail="취소 권한이 없습니다.")

    with db_lock:
        settings = load_settings_dict()
        if settings["isClosed"]:
            raise HTTPException(status_code=400, detail="마감 이후에는 취소할 수 없습니다.")

        row = conn.execute(
            "SELECT cancel_token FROM registrations WHERE id = ?", (entry_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="신청 내역을 찾을 수 없습니다.")
        if row["cancel_token"] != x_cancel_token:
            raise HTTPException(status_code=403, detail="취소 토큰이 일치하지 않습니다.")

        conn.execute("DELETE FROM registrations WHERE id = ?", (entry_id,))
        conn.commit()

    return {"ok": True}


# Admin Auth Endpoints
@app.get("/api/admin/auth-status")
def api_admin_auth_status(x_admin_token: Optional[str] = Header(default=None)):
    with db_lock:
        has_pw = get_setting("admin_password_hash") is not None
        authed = False
        if has_pw and x_admin_token:
            row = conn.execute(
                "SELECT token FROM admin_sessions WHERE token = ?", (x_admin_token,)
            ).fetchone()
            authed = row is not None
    return {"hasPassword": has_pw, "authenticated": authed}


@app.post("/api/admin/setup")
def api_admin_setup(payload: PasswordIn):
    pw = payload.password
    if len(pw) < 4:
        raise HTTPException(status_code=400, detail="암호는 4자 이상으로 입력해 주세요.")

    with db_lock:
        if get_setting("admin_password_hash") is not None:
            raise HTTPException(status_code=400, detail="이미 관리자 암호가 설정되어 있습니다.")
        set_setting("admin_password_hash", hash_password(pw))
        token = secrets.token_urlsafe(24)
        conn.execute(
            "INSERT INTO admin_sessions (token, created_at) VALUES (?, ?)",
            (token, now_kst().isoformat()),
        )
        conn.commit()

    return {"token": token}


@app.post("/api/admin/login")
def api_admin_login(payload: PasswordIn):
    with db_lock:
        saved = get_setting("admin_password_hash")
        if not saved:
            raise HTTPException(status_code=400, detail="관리자 암호가 아직 설정되지 않았습니다.")
        if hash_password(payload.password) != saved:
            raise HTTPException(status_code=401, detail="암호가 올바르지 않습니다.")
        token = secrets.token_urlsafe(24)
        conn.execute(
            "INSERT INTO admin_sessions (token, created_at) VALUES (?, ?)",
            (token, now_kst().isoformat()),
        )
        conn.commit()

    return {"token": token}


@app.post("/api/admin/logout")
def api_admin_logout(x_admin_token: Optional[str] = Header(default=None)):
    if x_admin_token:
        with db_lock:
            conn.execute("DELETE FROM admin_sessions WHERE token = ?", (x_admin_token,))
            conn.commit()
    return {"ok": True}


# Admin Dashboard Endpoints
def build_dashboard_payload() -> dict:
    settings = load_settings_dict()
    regs = load_all_registrations()
    assignments = ensure_assignments_if_closed(settings) if settings["isClosed"] else load_assignments_dict()
    return {
        "slots": TIME_SLOTS,
        "settings": settings,
        "registrations": regs,
        "assignments": assignments,
    }


@app.get("/api/admin/dashboard")
def api_admin_dashboard(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock:
        return build_dashboard_payload()


@app.patch("/api/admin/settings")
def api_admin_update_settings(
    payload: DeadlineIn, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    with db_lock:
        set_setting("deadline", payload.deadline)
        settings = load_settings_dict()
        if not settings["isClosed"]:
            set_setting("assignments_json", None)
        conn.commit()
        return build_dashboard_payload()


@app.post("/api/admin/lottery/run")
def api_admin_run_lottery(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock:
        set_setting("manual_closed", "1")
        regs = load_all_registrations()
        assignments = run_random_assignment_logic(regs)
        set_setting("assignments_json", json.dumps(assignments, ensure_ascii=False))
        conn.commit()
        return build_dashboard_payload()


@app.post("/api/admin/lottery/reopen")
def api_admin_reopen(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock:
        set_setting("manual_closed", "0")
        settings = load_settings_dict()
        if settings["isClosed"]:
            next_dl = (now_kst() + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
            set_setting("deadline", next_dl)
        set_setting("assignments_json", None)
        conn.commit()
        return build_dashboard_payload()


@app.patch("/api/admin/registrations/{entry_id}/checkin")
def api_admin_toggle_checkin(
    entry_id: str, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    with db_lock:
        row = conn.execute(
            "SELECT checked_in FROM registrations WHERE id = ?", (entry_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="신청 내역을 찾을 수 없습니다.")
        new_val = 0 if row["checked_in"] else 1
        conn.execute(
            "UPDATE registrations SET checked_in = ? WHERE id = ?", (new_val, entry_id)
        )
        conn.commit()
        return build_dashboard_payload()


@app.delete("/api/admin/registrations/{entry_id}")
def api_admin_delete_registration(
    entry_id: str, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    with db_lock:
        conn.execute("DELETE FROM registrations WHERE id = ?", (entry_id,))
        conn.commit()
        return build_dashboard_payload()


@app.delete("/api/admin/registrations")
def api_admin_reset_all(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock:
        conn.execute("DELETE FROM registrations")
        set_setting("assignments_json", None)
        conn.commit()
        return build_dashboard_payload()


@app.get("/admin")
def serve_admin_alias():
    return FileResponse(BASE_DIR / "admin.html")


app.mount("/", StaticFiles(directory=str(BASE_DIR), html=True), name="static")
