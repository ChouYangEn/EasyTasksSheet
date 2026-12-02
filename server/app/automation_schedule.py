"""自動化規則的日期觸發排程（docs/design/automations.md §13）。

觸發類型（automations.SCHEDULED_TRIGGERS），「今天」一律以站台時區（config.TZ，預設 Asia/Taipei）計算：
- due_soon：距到期日剩 0…N 天（含到期當天）且未完成；N = trigger.days（0 = 只在到期當天）。
- overdue：到期日早於今天且未完成。
- start_reached：開始日是今天或更早且未完成。

何時掃描：
- 背景迴圈（background.py）每分鐘呼叫一次 `Scheduler.tick()`；每天 AUTOMATION_SCAN_TIME（預設 08:00）掃描一次。
- 補跑：最後一次排定掃描的日期（automation_schedule_state.lastScanDay）早於「應掃描日」就立刻掃描。
  應掃描日 = 現在已過今天的掃描時間 ? 今天 : 昨天。服務啟動後的第一輪就會檢查，停機期間錯過的會立刻補上；
  觸發條件本身是日期區間（剩 0…N 天、已過期），錯過那幾天的任務仍找得到。
- 管理者可「立即檢查」（POST /api/automations/scan）或在 server 上跑 `python -m server.cli automation-scan`；
  手動掃描不改 lastScanDay（不影響每天的排程）。

去重（automation_schedule_fired）：每條規則 × 每個任務一列，fired_for = 觸發時依據的日期（到期日或開始日）。
同一個日期只觸發一次；日期改了，下一次掃描符合時可以再觸發。已完成、已刪除的任務不觸發。
條件（專案 / 負責人…）不符的不記去重（之後符合時仍會觸發）；動作失敗也算觸發過（執行紀錄記失敗，不會每天重試）。

執行緒與鎖：整個掃描以 `_scan_lock` 序列化（背景排程與手動檢查不會同時跑）。先在資料庫鎖內讀出候選，
再分批（CHUNK）各開一個 transaction 觸發，批次之間放開資料庫鎖，不會長時間卡住其他請求。
每一筆都在 transaction 內重新確認（規則仍啟用、任務仍未完成、日期仍符合、尚未觸發），讀出候選之後的變動
不會造成誤觸發或重複。CLI 是另一個行程：`BEGIN IMMEDIATE` 交易加上同樣的重新確認避免重複。
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Callable, Mapping

from . import automations as engine
from .config import config, parse_hhmm
from .db import Database
from .timeutil import date_in_zone, get_zone

log = logging.getLogger("server.automations")

#: 背景迴圈多久問一次是否該掃描（秒）
CHECK_EVERY_SECONDS = 60.0
#: 每個 transaction 處理幾筆（規則 × 任務）
CHUNK = 25

_DATE_COLUMN = {"due_soon": "due_date", "overdue": "due_date", "start_reached": "start_date"}
_scan_lock = threading.Lock()


@dataclass
class ScheduleSettings:
    tz: str = config.TZ
    #: 每天掃描的時間（HH:MM，站台時區）
    at: str = config.AUTOMATION_SCAN_TIME


@dataclass
class ScanResult:
    #: 掃描依據的「今天」（站台時區）
    day: str
    #: 觸發了幾次（規則 × 任務）
    fired: int = 0
    #: 執行紀錄的結果統計（含連鎖觸發的其他規則）
    counts: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "day": self.day,
            "fired": self.fired,
            "success": self.counts.get("success", 0),
            "failed": self.counts.get("failed", 0),
            "skipped": self.counts.get("skipped", 0),
        }


# ── 日期判斷（純函式）───────────────────────────────────


def _parse_date(v: Any) -> date | None:
    if not isinstance(v, str) or len(v) != 10:
        return None
    try:
        return date.fromisoformat(v)
    except ValueError:
        return None


def qualifying_date(kind: str, trigger: Mapping[str, Any], task: Mapping[str, Any], today: str) -> str | None:
    """任務在 today（YYYY-MM-DD）是否符合日期觸發；符合時回傳依據的日期（去重用），否則 None。
    不檢查是否完成（呼叫端另外判斷）。"""
    col = _DATE_COLUMN.get(kind)
    if col is None:
        return None
    d = _parse_date(task[col])
    t = _parse_date(today)
    if d is None or t is None:
        return None
    if kind == "due_soon":
        days = trigger.get("days")
        if not isinstance(days, int) or isinstance(days, bool):
            return None
        return task[col] if 0 <= (d - t).days <= days else None
    if kind == "overdue":
        return task[col] if d < t else None
    return task[col] if d <= t else None  # start_reached


def scan_due_day(now: int, settings: ScheduleSettings) -> str:
    """應該已經完成掃描的日期：現在已過今天的掃描時間 → 今天，否則昨天（站台時區）"""
    local = datetime.fromtimestamp(now / 1000, tz=get_zone(settings.tz))
    h, m = parse_hhmm(settings.at)
    slot = local.replace(hour=h, minute=m, second=0, microsecond=0)
    day = local.date() if local >= slot else local.date() - timedelta(days=1)
    return day.isoformat()


# ── 狀態（鍵值）────────────────────────────────────────


def get_state(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM automation_schedule_state WHERE key = ?", (key,)).fetchone()
    return row[0] if row is not None else None


def set_state(conn: sqlite3.Connection, key: str, value: str, now: int) -> None:
    conn.execute(
        "INSERT INTO automation_schedule_state (key, value, updated_at) VALUES (?, ?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (key, value, now),
    )


# ── 掃描 ─────────────────────────────────────────────────


def _is_done(conn: sqlite3.Connection, status_id: Any) -> bool:
    row = conn.execute("SELECT category FROM statuses WHERE id = ?", (status_id,)).fetchone()
    return row is not None and row["category"] == "done"


def _scheduled_rules(conn: sqlite3.Connection) -> list[engine.Rule]:
    """啟用中的日期觸發規則（單一任務規則另需所屬任務未被刪除）"""
    marks = ",".join("?" * len(engine.SCHEDULED_TRIGGERS))
    rows = conn.execute(
        "SELECT r.* FROM automation_rules r LEFT JOIN tasks o ON o.id = r.task_id "
        f"WHERE r.enabled = 1 AND r.trigger_type IN ({marks}) AND (r.scope = 'global' OR o.deleted_at IS NULL) ORDER BY r.id",
        engine.SCHEDULED_TRIGGERS,
    ).fetchall()
    return [engine.Rule.from_row(r) for r in rows]


def candidates(conn: sqlite3.Connection, today: str) -> list[tuple[int, int]]:
    """（規則 id, 任務 id）：日期符合、未完成、條件符合、這個日期還沒觸發過"""
    out: list[tuple[int, int]] = []
    for rule in _scheduled_rules(conn):
        col = _DATE_COLUMN[rule.trigger_type]
        sql = (
            f"SELECT t.* FROM tasks t LEFT JOIN statuses s ON s.id = t.status_id "
            f"LEFT JOIN automation_schedule_fired f ON f.rule_id = ? AND f.task_id = t.id "
            f"WHERE t.deleted_at IS NULL AND coalesce(s.category, '') <> 'done' AND t.{col} IS NOT NULL AND t.{col} <> '' "
            f"AND (f.fired_for IS NULL OR f.fired_for <> t.{col})"
        )
        args: list[Any] = [rule.id]
        if rule.scope == "task":
            sql += " AND t.id = ?"
            args.append(rule.trigger.get("taskId"))
        for task in conn.execute(sql + " ORDER BY t.id", args).fetchall():
            if qualifying_date(rule.trigger_type, rule.trigger, task, today) is None:
                continue
            if rule.scope == "global" and not engine.conditions_match(conn, rule.conditions, task):
                continue
            out.append((rule.id, int(task["id"])))
    return out


def fire_one(conn: sqlite3.Connection, rule_id: int, task_id: int, today: str, now: int) -> engine.Outcome | None:
    """在 transaction 內重新確認後觸發一次；不符合（或已觸發過）時 None"""
    row = conn.execute(
        "SELECT r.* FROM automation_rules r LEFT JOIN tasks o ON o.id = r.task_id "
        "WHERE r.id = ? AND r.enabled = 1 AND (r.scope = 'global' OR o.deleted_at IS NULL)",
        (rule_id,),
    ).fetchone()
    if row is None or row["trigger_type"] not in engine.SCHEDULED_TRIGGERS:
        return None
    rule = engine.Rule.from_row(row)
    task = conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)).fetchone()
    if task is None or _is_done(conn, task["status_id"]):
        return None
    if rule.scope == "task" and rule.trigger.get("taskId") != task_id:
        return None
    key = qualifying_date(rule.trigger_type, rule.trigger, task, today)
    if key is None:
        return None
    if rule.scope == "global" and not engine.conditions_match(conn, rule.conditions, task):
        return None
    fired = conn.execute(
        "SELECT fired_for FROM automation_schedule_fired WHERE rule_id = ? AND task_id = ?", (rule_id, task_id)
    ).fetchone()
    if fired is not None and fired[0] == key:
        return None
    # 先記去重（在規則的 SAVEPOINT 之外）：動作失敗或引擎出錯被撤回時，也不會每次掃描重試
    conn.execute(
        "INSERT INTO automation_schedule_fired (rule_id, task_id, fired_for, fired_at) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(rule_id, task_id) DO UPDATE SET fired_for = excluded.fired_for, fired_at = excluded.fired_at",
        (rule_id, task_id, key, now),
    )
    ev = engine.TaskEvent(rule.trigger_type, task_id, None, task, None, 0, None, only_rule=rule_id)
    return engine.run_events(conn, [ev], now)


def scan(db: Database, now: int, tz: str, *, background: bool = True) -> ScanResult:
    """掃描一次（不改 lastScanDay）。background：commit 後的動作（叫醒通知迴圈等）是否在背景執行緒跑"""
    today = date_in_zone(now, tz)
    result = ScanResult(today)
    with _scan_lock:
        with db.lock:
            pairs = candidates(db.conn, today)
        for i in range(0, len(pairs), CHUNK):
            outcomes: list[engine.Outcome] = []
            with db.tx() as conn:
                for rule_id, task_id in pairs[i : i + CHUNK]:
                    out = fire_one(conn, rule_id, task_id, today, now)
                    if out is None:
                        continue
                    result.fired += 1
                    for k, v in out.counts.items():
                        result.counts[k] = result.counts.get(k, 0) + v
                    outcomes.append(out)
            for out in outcomes:
                out.run_after_commit(db, background=background)
    if result.fired:
        log.info("自動化日期觸發：%s 觸發 %s 次（%s）", today, result.fired, result.counts)
    return result


class Scheduler:
    """每日排程：tick() 由背景迴圈每分鐘呼叫；測試以假時鐘直接呼叫"""

    def __init__(self, db: Database, now: Callable[[], int], settings: ScheduleSettings | None = None):
        self.db = db
        self.now = now
        self.settings = settings or ScheduleSettings()

    def tick(self) -> ScanResult | None:
        """該掃描（含補跑）時掃描一次並記下 lastScanDay；不需要時 None"""
        t = self.now()
        want = scan_due_day(t, self.settings)
        with self.db.lock:
            last = get_state(self.db.conn, "lastScanDay")
        if last is not None and last >= want:
            return None
        result = scan(self.db, t, self.settings.tz)
        with self.db.tx() as conn:
            set_state(conn, "lastScanDay", want, t)
            set_state(conn, "lastScanAt", str(t), t)
            set_state(conn, "lastScanSummary", json.dumps(result.to_dict(), ensure_ascii=False), t)
        return result


def status(db: Database, settings: ScheduleSettings, enabled: bool) -> dict[str, Any]:
    """GET /api/automations/schedule：排程設定與最後一次排定掃描"""
    with db.lock:
        conn = db.conn
        last_at = get_state(conn, "lastScanAt")
        summary = get_state(conn, "lastScanSummary")
    try:
        parsed = json.loads(summary) if summary else None
    except ValueError:
        parsed = None
    return {
        "enabled": enabled,
        "time": settings.at,
        "timeZone": settings.tz,
        "lastScanAt": int(last_at) if last_at and last_at.isdigit() else None,
        "lastScan": parsed,
    }


def background_job(scheduler: Scheduler):  # type: ignore[no-untyped-def]
    """給 background.run_jobs 的工作：每分鐘問一次（第一輪在服務啟動時，即補跑）"""
    from .background import Job

    return Job("automation-schedule", scheduler.tick, CHECK_EVERY_SECONDS)
