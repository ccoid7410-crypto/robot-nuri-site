import hashlib
import json
import os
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
from pydantic import BaseModel, StrictInt

KST = timezone(timedelta(hours=9))
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", BASE_DIR / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "robot_nuri.db"

DEFAULT_START = "10:00"
DEFAULT_SLOT_COUNT = 8
DEFAULT_CAPACITY = 3
DEFAULT_DURATION = 25
MAX_CAPACITY = 99
MINUTES_PER_DAY = 24 * 60


def minutes_since_midnight(time: str) -> int:
    hours, minutes = map(int, time.split(":"))
    return hours * 60 + minutes


def format_time(total_minutes: int) -> str:
    if total_minutes == MINUTES_PER_DAY:
        return "24:00"
    days, minutes_in_day = divmod(total_minutes, MINUTES_PER_DAY)
    hours, minutes = divmod(minutes_in_day, 60)
    clock = f"{hours:02d}:{minutes:02d}"
    return f"+{days}일 {clock}" if days else clock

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
    with db_lock, conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("BEGIN IMMEDIATE")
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
                team_no INTEGER NOT NULL,
                checked_in INTEGER NOT NULL DEFAULT 0,
                cancel_token TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        columns = conn.execute("PRAGMA table_info(registrations)").fetchall()
        if not any(column["name"] == "team_no" for column in columns):
            migrate_team_numbers()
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
        if get_setting("last_ticket_number") is None:
            rows = conn.execute("SELECT ticket_no FROM registrations").fetchall()
            last_ticket = max((int(re.sub(r"\D", "", row["ticket_no"]) or "0") for row in rows), default=0)
            set_setting("last_ticket_number", str(last_ticket))


def migrate_team_numbers() -> None:
    conn.execute("ALTER TABLE registrations ADD COLUMN team_no INTEGER")
    rows = conn.execute(
        "SELECT id, slot_id, mode FROM registrations ORDER BY created_at, rowid"
    ).fetchall()
    last_team = {}
    half_full = {}
    for row in rows:
        sid = row["slot_id"]
        is_single = row["mode"] == "single"
        team_no = half_full.pop(sid, None) if is_single else None
        if team_no is None:
            team_no = last_team.get(sid, 0) + 1
            last_team[sid] = team_no
            if is_single:
                half_full[sid] = team_no
        conn.execute("UPDATE registrations SET team_no = ? WHERE id = ?", (team_no, row["id"]))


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


init_db()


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
    rows = conn.execute("SELECT * FROM registrations ORDER BY created_at, rowid").fetchall()
    return [{**row_to_entry(row), "teamNo": row["team_no"]} for row in rows]


def load_slot_overrides(key: str) -> dict:
    try:
        data = json.loads(get_setting(key) or "{}")
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def load_schedule() -> dict:
    saved = load_slot_overrides("slot_schedule_json")
    if saved:
        for slot in saved["slots"]:
            slot.pop("offset", None)
        return saved

    capacities = load_slot_overrides("slot_capacity_json")
    durations = load_slot_overrides("slot_duration_json")
    slots = []
    for number in range(1, DEFAULT_SLOT_COUNT + 1):
        sid = f"t{number}"
        capacity = capacities.get(sid, DEFAULT_CAPACITY)
        if type(capacity) is not int or not 0 <= capacity <= MAX_CAPACITY:
            capacity = DEFAULT_CAPACITY
        duration = durations.get(sid, DEFAULT_DURATION)
        if type(duration) is not int or not 1 <= duration <= MINUTES_PER_DAY:
            duration = DEFAULT_DURATION
        slots.append({"id": sid, "capacity": capacity, "durationMinutes": duration})
    return {"startTime": DEFAULT_START, "revision": 0, "slots": slots}


def save_schedule(schedule: dict) -> None:
    schedule["revision"] += 1
    set_setting("slot_schedule_json", json.dumps(schedule))


def iter_slot_times(schedule: dict):
    start = minutes_since_midnight(schedule["startTime"])
    for slot in schedule["slots"]:
        end = start + slot["durationMinutes"]
        yield slot, start, end
        start = end


def validate_schedule_times(schedule: dict) -> None:
    for number, (_, _, end) in enumerate(iter_slot_times(schedule), 1):
        if end > MINUTES_PER_DAY:
            raise HTTPException(status_code=400, detail=f"{number}회차가 자정을 넘깁니다. 시작 시각, 회차 수 또는 체험 시간을 조정해 주세요.")


def group_registrations(registrations: List[dict]) -> dict:
    groups = {}
    for registration in registrations:
        teams = groups.setdefault(registration["slotId"], {})
        teams.setdefault(registration["teamNo"], []).append(registration)
    return {sid: [teams[number] for number in sorted(teams)] for sid, teams in groups.items()}


def has_single_space(team: List[dict]) -> bool:
    return len(team) == 1 and team[0]["mode"] == "single"


def current_slots(schedule: dict, teams_by_slot: dict) -> List[dict]:
    slots = []
    for number, (slot, slot_start, slot_end) in enumerate(iter_slot_times(schedule), 1):
        start_time = format_time(slot_start)
        duration = slot["durationMinutes"]
        teams = teams_by_slot.get(slot["id"], [])
        capacity = slot["capacity"]
        empty_teams = max(capacity - len(teams), 0)
        single_spaces = sum(has_single_space(team) for team in teams[:capacity])
        slots.append({
            "id": slot["id"],
            "label": f"{number}회차",
            "startTime": start_time,
            "capacity": capacity,
            "used": len(teams),
            "singleSpots": 2 * empty_teams + single_spaces,
            "pairSpots": empty_teams,
            "durationMinutes": duration,
            "time": f"{start_time} – {format_time(slot_end)}",
        })
    return slots


def summarize_team(team: List[dict], order: int) -> dict:
    return {
        "slotOrder": order,
        "ticketNo": team[0]["ticketNo"],
        "ticketNos": [registration["ticketNo"] for registration in team],
        "mode": team[0]["mode"],
        "participants": [person for registration in team for person in registration["participants"]],
    }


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


class NoticeIn(BaseModel):
    notice: str


class CapacitiesIn(BaseModel):
    capacities: dict


class SlotSettingsIn(CapacitiesIn):
    durations: dict


class ScheduleIn(BaseModel):
    startTime: str
    slotCount: StrictInt
    revision: StrictInt
    deletedRegistrationCount: StrictInt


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
    with db_lock, conn:
        conn.execute("BEGIN")
        settings = load_settings_dict()
        notice = get_setting("notice") or ""
        regs = load_all_registrations()
        teams_by_slot = group_registrations(regs)
        slots_out = current_slots(load_schedule(), teams_by_slot)
        board = None
        if settings["isClosed"]:
            board = {
                slot["id"]: [
                    summarize_team(team, order)
                    for order, team in enumerate(teams_by_slot.get(slot["id"], [])[:slot["capacity"]], 1)
                ]
                for slot in slots_out
            }

    return {
        "slots": slots_out,
        "settings": settings,
        "notice": notice,
        "totalCount": len(regs),
        "board": board,
    }


@app.post("/api/registrations", status_code=201)
def api_create_registration(payload: RegistrationIn):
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
        if not re.fullmatch(r"[0-9]{4}", sid):
            raise HTTPException(
                status_code=400, detail="학번은 숫자 4자로 적어 주세요."
            )
        cleaned.append((sid, name))

    if payload.mode == "pair" and cleaned[0][0].lower() == cleaned[1][0].lower():
        raise HTTPException(
            status_code=400, detail="두 참가자의 학번이 같습니다. 서로 다른 학번을 입력해 주세요."
        )

    with db_lock, conn:
        conn.execute("BEGIN IMMEDIATE")
        settings = load_settings_dict()
        if settings["isClosed"]:
            raise HTTPException(status_code=400, detail="신청이 마감됐어요.")

        slot = next((slot for slot in load_schedule()["slots"] if slot["id"] == payload.slotId), None)
        if slot is None:
            raise HTTPException(status_code=409, detail="선택한 회차가 삭제됐어요. 다른 시간을 골라 주세요.")
        capacity = slot["capacity"]
        if capacity == 0:
            raise HTTPException(status_code=409, detail="이 회차는 신청을 받지 않아요. 다른 시간을 골라 주세요.")

        registrations = load_all_registrations()
        teams = group_registrations(registrations).get(payload.slotId, [])
        team_no = None
        if payload.mode == "single":
            team_no = next((team[0]["teamNo"] for team in teams[:capacity] if has_single_space(team)), None)
        if team_no is None and len(teams) < capacity:
            team_no = teams[-1][0]["teamNo"] + 1 if teams else 1
        if team_no is None:
            mode_label = "팀" if payload.mode == "pair" else "개인"
            raise HTTPException(
                status_code=409,
                detail=f"이 회차는 {mode_label} 신청이 마감됐어요. 다른 시간을 골라 주세요.",
            )

        # 1인 1회: 이미 다른 신청에 들어간 학번이면 거절
        taken = set()
        for registration in registrations:
            for participant in registration["participants"]:
                taken.add(participant["studentId"].strip().lower())
        for sid, _ in cleaned:
            if sid.lower() in taken:
                raise HTTPException(
                    status_code=409,
                    detail=f"학번 {sid}은 이미 신청돼 있어요. 한 사람당 한 번만 신청할 수 있어요.",
                )

        ticket_number = int(get_setting("last_ticket_number") or "0") + 1
        set_setting("last_ticket_number", str(ticket_number))
        ticket_no = f"#RN-{ticket_number:03d}"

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
                team_no, checked_in, cancel_token, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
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
                team_no,
                cancel_token,
                created_at,
            ),
        )
        row = conn.execute("SELECT * FROM registrations WHERE id = ?", (entry_id,)).fetchone()
        entry = row_to_entry(row)

    return {"entry": entry, "cancelToken": cancel_token}


@app.get("/api/registrations/{entry_id}")
def api_get_own_registration(
    entry_id: str,
    x_cancel_token: Optional[str] = Header(default=None),
):
    """기기에 저장된 (id, 토큰)으로 내 접수증을 다시 불러온다."""
    if not x_cancel_token:
        raise HTTPException(status_code=401, detail="조회 권한이 없습니다.")
    with db_lock:
        row = conn.execute("SELECT * FROM registrations WHERE id = ?", (entry_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="신청 내역을 찾을 수 없습니다.")
        if not secrets.compare_digest(row["cancel_token"], x_cancel_token):
            raise HTTPException(status_code=403, detail="조회 권한이 없습니다.")
        return {"entry": row_to_entry(row)}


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
    schedule = load_schedule()
    registrations = load_all_registrations()
    groups = group_registrations(registrations)
    slots = current_slots(schedule, groups)
    capacities = {slot["id"]: slot["capacity"] for slot in slots}
    roster = {slot["id"]: [] for slot in slots}
    for sid, teams in groups.items():
        roster[sid] = []
        for order, team in enumerate(teams, 1):
            confirmed = order <= capacities.get(sid, 0)
            roster[sid].append({**summarize_team(team, order), "confirmed": confirmed})
            for entry in team:
                entry.pop("teamNo")
                entry.update(slotOrder=order, confirmed=confirmed)
    return {
        "slots": slots,
        "schedule": {"startTime": schedule["startTime"], "revision": schedule["revision"]},
        "settings": settings,
        "notice": get_setting("notice") or "",
        "registrations": registrations,
        "teams": roster,
    }


@app.get("/api/admin/dashboard")
def api_admin_dashboard(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock, conn:
        conn.execute("BEGIN")
        return build_dashboard_payload()


@app.patch("/api/admin/settings")
def api_admin_update_settings(
    payload: DeadlineIn, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    with db_lock:
        set_setting("deadline", payload.deadline)
        conn.commit()
        return build_dashboard_payload()


@app.put("/api/admin/notice")
def api_admin_update_notice(
    payload: NoticeIn, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    notice = payload.notice.strip()
    with db_lock, conn:
        set_setting("notice", notice or None)
    return {"notice": notice}


@app.put("/api/admin/capacities")
def api_admin_update_capacities(
    payload: CapacitiesIn, x_admin_token: Optional[str] = Header(default=None)
):
    """회차별 정원(팀 수) 변경. 일부 회차만 보내도 되고, 보내지 않은 회차는 그대로 둔다."""
    require_admin(x_admin_token)
    return update_slot_settings(payload.capacities, {})


@app.patch("/api/admin/slot-settings")
def api_admin_update_slots(
    payload: SlotSettingsIn, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    return update_slot_settings(payload.capacities, payload.durations)


def update_slot_settings(capacity_updates: dict, duration_updates: dict) -> dict:
    for value in capacity_updates.values():
        if type(value) is not int or not 0 <= value <= MAX_CAPACITY:
            raise HTTPException(
                status_code=400, detail=f"정원은 0~{MAX_CAPACITY} 사이의 정수로 입력해 주세요."
            )
    for value in duration_updates.values():
        if type(value) is not int or value < 1:
            raise HTTPException(status_code=400, detail="체험 시간은 1분 이상의 정수로 입력해 주세요.")
    with db_lock, conn:
        conn.execute("BEGIN IMMEDIATE")
        schedule = load_schedule()
        slots = {slot["id"]: slot for slot in schedule["slots"]}
        if (capacity_updates.keys() | duration_updates.keys()) - slots.keys():
            raise HTTPException(status_code=409, detail="회차 목록이 변경됐어요. 새 목록을 확인해 주세요.")
        for sid, value in capacity_updates.items():
            slots[sid]["capacity"] = value
        for sid, value in duration_updates.items():
            slots[sid]["durationMinutes"] = value
        if duration_updates:
            validate_schedule_times(schedule)
        if capacity_updates or duration_updates:
            save_schedule(schedule)
        return build_dashboard_payload()


@app.patch("/api/admin/schedule")
def api_admin_update_schedule(
    payload: ScheduleIn, x_admin_token: Optional[str] = Header(default=None)
):
    require_admin(x_admin_token)
    if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", payload.startTime):
        raise HTTPException(status_code=400, detail="시작 시각을 시:분 형식으로 입력해 주세요.")
    if not 0 <= payload.slotCount <= MINUTES_PER_DAY or payload.deletedRegistrationCount < 0:
        raise HTTPException(status_code=400, detail="회차 수를 확인해 주세요.")

    with db_lock, conn:
        conn.execute("BEGIN IMMEDIATE")
        schedule = load_schedule()
        if payload.revision != schedule["revision"]:
            raise HTTPException(status_code=409, detail="일정이 바뀌었어요. 새 일정을 확인한 뒤 다시 저장해 주세요.")

        slots = schedule["slots"]
        removed_ids = [slot["id"] for slot in slots[payload.slotCount:]]
        schedule["startTime"] = payload.startTime
        schedule["slots"] = slots[:payload.slotCount]
        while len(schedule["slots"]) < payload.slotCount:
            previous = schedule["slots"][-1] if schedule["slots"] else None
            schedule["slots"].append({
                "id": f"t-{secrets.token_hex(8)}",
                "capacity": previous["capacity"] if previous else DEFAULT_CAPACITY,
                "durationMinutes": previous["durationMinutes"] if previous else DEFAULT_DURATION,
            })
        validate_schedule_times(schedule)

        if removed_ids:
            placeholders = ",".join("?" for _ in removed_ids)
            deleted_count = conn.execute(
                f"SELECT COUNT(*) FROM registrations WHERE slot_id IN ({placeholders})", removed_ids
            ).fetchone()[0]
            if deleted_count != payload.deletedRegistrationCount:
                raise HTTPException(status_code=409, detail="삭제할 회차의 신청 건수가 바뀌었어요. 확인한 뒤 다시 저장해 주세요.")
            conn.execute(f"DELETE FROM registrations WHERE slot_id IN ({placeholders})", removed_ids)
        save_schedule(schedule)
        return build_dashboard_payload()


@app.post("/api/admin/close")
def api_admin_close(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock:
        set_setting("manual_closed", "1")
        conn.commit()
        return build_dashboard_payload()


@app.post("/api/admin/reopen")
def api_admin_reopen(x_admin_token: Optional[str] = Header(default=None)):
    require_admin(x_admin_token)
    with db_lock:
        set_setting("manual_closed", "0")
        settings = load_settings_dict()
        if settings["isClosed"]:
            next_dl = (now_kst() + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
            set_setting("deadline", next_dl)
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
        conn.commit()
        return build_dashboard_payload()


@app.get("/admin")
def serve_admin_alias():
    return FileResponse(BASE_DIR / "admin.html")


app.mount("/", StaticFiles(directory=str(BASE_DIR), html=True), name="static")
