"""站內通知中心（docs/design/notifications.md §15）：不需要任何外部帳號的投遞管道。

- 寫入：只由 notify.deliver()（內建事件、自動化「通知成員」）與每日到期提醒（generate_due）寫入，
  與造成通知的寫入在同一個 transaction 內。每寫一批記一筆 `notification` 變更流水（entity_id = 收件人 id），
  SSE 只把這種流水送給收件人本人（features/sync.py），前端據此重抓鈴鐺。
- 合併：同一人、同一任務還沒讀的「新留言」通知 24 小時內合併成一則（count 累加、移到最上面），避免熱烈討論洗版。
- 到期提醒：每天在個人的提醒時間（digest_hour，預設 9 點）為每個「今天到期 / 已逾期、未完成」且由自己負責的任務
  產生一則；同一任務尚未讀的舊提醒會被新的取代（不會每天疊一則）。
- 已刪除的任務：通知保留但不列出、不計入未讀；任務還原後重新出現。
- 保留期限：已讀 READ_RETENTION_DAYS 天、未讀 UNREAD_RETENTION_DAYS 天後刪除（prune）。
"""

from __future__ import annotations

import sqlite3
from datetime import date
from typing import Any, Iterable, Mapping

from . import notify
from .changes import record_change

DAY_MS = 86_400_000
READ_RETENTION_DAYS = 90
UNREAD_RETENTION_DAYS = 365
#: 「新留言」合併的時間窗
MERGE_WINDOW_MS = DAY_MS
MERGE_EVENTS = frozenset({"commented"})
#: 每人每天最多產生幾則到期提醒（依到期日由早到晚）
DUE_MAX_PER_USER = 50
#: 防洪：同一人一小時內最多收到幾則「自動化規則」的站內通知（全域規則全員都能建，避免被規則洗版）
RULE_HOURLY_CAP = 50
HOUR_MS = 3_600_000
PAGE_MAX = 100
SYSTEM_NAME = "系統"


def _notify_changed(conn: sqlite3.Connection, user_ids: Iterable[int], now: int, actor_id: int | None = None) -> None:
    for uid in dict.fromkeys(user_ids):
        record_change(conn, "notification", uid, "update", actor_id, now)


def add(
    conn: sqlite3.Connection,
    *,
    user_ids: Iterable[int],
    event: str,
    task: Mapping[str, Any],
    actor_id: int | None,
    actor_name: str,
    line: str,
    excerpt: str | None,
    now: int,
) -> list[int]:
    """給每位收件人寫一則站內通知（收件人須已經過 filter_recipients）。回傳實際寫入的收件人。
    自動化規則的通知（event = rule）每人每小時最多 RULE_HOURLY_CAP 則，超過的略過。"""
    ids = list(dict.fromkeys(user_ids))
    if not ids:
        return []
    if event == "rule":
        ids = [
            uid
            for uid in ids
            if conn.execute(
                "SELECT count(*) FROM inbox_notifications WHERE user_id = ? AND event = 'rule' AND created_at > ?",
                (uid, now - HOUR_MS),
            ).fetchone()[0]
            < RULE_HOURLY_CAP
        ]
        if not ids:
            return []
    clip = notify.clip(excerpt)
    for uid in ids:
        count = 1
        if event in MERGE_EVENTS:
            prev = conn.execute(
                "SELECT id, count FROM inbox_notifications WHERE user_id = ? AND task_id = ? AND event = ? AND read_at IS NULL "
                "AND created_at >= ? ORDER BY id DESC LIMIT 1",
                (uid, task["id"], event, now - MERGE_WINDOW_MS),
            ).fetchone()
            if prev is not None:
                # 刪掉舊的再寫新的：新 id 排在最上面，前端的桌面通知也看得到「有新的一則」
                count = int(prev["count"]) + 1
                conn.execute("DELETE FROM inbox_notifications WHERE id = ?", (prev["id"],))
        conn.execute(
            "INSERT INTO inbox_notifications (user_id, event, task_id, actor_id, actor_name, title, line, excerpt, count, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (uid, event, task["id"], actor_id, actor_name, task["title"], line, clip, count, now),
        )
    _notify_changed(conn, ids, now, actor_id)
    return ids


# ── 讀取 ─────────────────────────────────────────────────

_VISIBLE = (
    "FROM inbox_notifications n LEFT JOIN tasks t ON t.id = n.task_id "
    "WHERE n.user_id = ? AND (n.task_id IS NULL OR (t.id IS NOT NULL AND t.deleted_at IS NULL))"
)


def unread_count(conn: sqlite3.Connection, user_id: int) -> int:
    return int(conn.execute(f"SELECT count(*) {_VISIBLE} AND n.read_at IS NULL", (user_id,)).fetchone()[0])


def latest_id(conn: sqlite3.Connection, user_id: int) -> int:
    return int(conn.execute(f"SELECT coalesce(max(n.id), 0) {_VISIBLE}", (user_id,)).fetchone()[0])


def to_json(r: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "id": r["id"],
        "event": r["event"],
        "taskId": r["task_id"],
        # 標題取任務目前的標題（改名後跟著變）；任務不存在時用寫入當時的快照
        "taskTitle": r["task_title"] if r["task_title"] is not None else r["title"],
        "actorId": r["actor_id"],
        "actorName": r["actor_name"],
        "line": r["line"],
        "excerpt": r["excerpt"],
        "count": r["count"],
        "createdAt": r["created_at"],
        "readAt": r["read_at"],
    }


def list_items(
    conn: sqlite3.Connection,
    user_id: int,
    *,
    before: int | None = None,
    after: int | None = None,
    unread_only: bool = False,
    limit: int = 20,
) -> tuple[list[dict[str, Any]], bool]:
    """依新到舊列出（before：載入更多；after：只取比某 id 新的，給桌面通知用）。回傳 (items, hasMore)"""
    limit = max(1, min(limit, PAGE_MAX))
    sql = f"SELECT n.*, t.title AS task_title {_VISIBLE}"
    args: list[Any] = [user_id]
    if before is not None:
        sql += " AND n.id < ?"
        args.append(before)
    if after is not None:
        sql += " AND n.id > ?"
        args.append(after)
    if unread_only:
        sql += " AND n.read_at IS NULL"
    sql += " ORDER BY n.id DESC LIMIT ?"
    args.append(limit + 1)
    rows = conn.execute(sql, args).fetchall()
    return [to_json(r) for r in rows[:limit]], len(rows) > limit


def mark_read(
    conn: sqlite3.Connection,
    user_id: int,
    now: int,
    *,
    ids: Iterable[int] | None = None,
    task_id: int | None = None,
    all_: bool = False,
) -> int:
    """標為已讀（只動自己的）。ids / task_id / all_ 三選一；回傳更新筆數"""
    sql = "UPDATE inbox_notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL"
    args: list[Any] = [now, user_id]
    if all_:
        pass
    elif task_id is not None:
        sql += " AND task_id = ?"
        args.append(task_id)
    else:
        id_list = list(dict.fromkeys(ids or ()))
        if not id_list:
            return 0
        sql += f" AND id IN ({','.join('?' * len(id_list))})"
        args += id_list
    n = conn.execute(sql, args).rowcount
    if n:
        _notify_changed(conn, [user_id], now, user_id)
    return n


# ── 保留期限 ─────────────────────────────────────────────


def prune(conn: sqlite3.Connection, now: int) -> int:
    """已讀超過 READ_RETENTION_DAYS 天、未讀超過 UNREAD_RETENTION_DAYS 天的通知刪除"""
    a = conn.execute(
        "DELETE FROM inbox_notifications WHERE read_at IS NOT NULL AND read_at < ?", (now - READ_RETENTION_DAYS * DAY_MS,)
    ).rowcount
    b = conn.execute(
        "DELETE FROM inbox_notifications WHERE read_at IS NULL AND created_at < ?", (now - UNREAD_RETENTION_DAYS * DAY_MS,)
    ).rowcount
    return a + b


# ── 每日到期提醒 ─────────────────────────────────────────


def due_line(due_date: str, today: str) -> str:
    try:
        days = (date.fromisoformat(today) - date.fromisoformat(due_date[:10])).days
    except ValueError:
        return f"已逾期（到期日 {due_date}）"
    return "今天到期" if days <= 0 else f"已逾期 {days} 天（到期日 {due_date[:10]}）"


def generate_due(conn: sqlite3.Connection, now: int, today: str, hour: int) -> int:
    """到了個人的提醒時間、今天還沒產生過的人：為每個今天到期 / 已逾期、未完成且由他負責的任務寫一則提醒。
    同一任務尚未讀的舊提醒被取代。回傳寫入筆數。由背景迴圈每分鐘呼叫（notify_dispatch）。"""
    if not notify.RUNTIME.enabled:
        return 0
    users = conn.execute(
        "SELECT u.id, p.user_id AS has_prefs, p.email_mode, p.events, p.inbox_events, p.digest_hour, p.last_digest_on "
        "FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id "
        "WHERE u.is_active = 1 AND coalesce(p.digest_hour, ?) <= ? AND (p.inbox_due_on IS NULL OR p.inbox_due_on <> ?) ORDER BY u.id",
        (notify.DEFAULT_DIGEST_HOUR, hour, today),
    ).fetchall()
    total = 0
    for u in users:
        prefs = notify.prefs_from_row(u) if u["has_prefs"] is not None else notify.DEFAULT_PREFS
        touched = False
        if prefs.wants_inbox("due"):
            tasks = conn.execute(
                "SELECT t.id, t.title, t.due_date FROM tasks t JOIN statuses s ON s.id = t.status_id "
                "WHERE t.assignee_id = ? AND t.deleted_at IS NULL AND t.due_date IS NOT NULL AND t.due_date <> '' "
                "AND t.due_date <= ? AND s.category <> 'done' ORDER BY t.due_date, t.id LIMIT ?",
                (u["id"], today, DUE_MAX_PER_USER),
            ).fetchall()
            for t in tasks:
                conn.execute(
                    "DELETE FROM inbox_notifications WHERE user_id = ? AND task_id = ? AND event = 'due' AND read_at IS NULL",
                    (u["id"], t["id"]),
                )
                conn.execute(
                    "INSERT INTO inbox_notifications (user_id, event, task_id, actor_id, actor_name, title, line, created_at) "
                    "VALUES (?, 'due', ?, NULL, ?, ?, ?, ?)",
                    (u["id"], t["id"], SYSTEM_NAME, t["title"], due_line(t["due_date"], today), now),
                )
                total += 1
                touched = True
        conn.execute(
            "INSERT INTO notification_prefs (user_id, inbox_due_on, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(user_id) DO UPDATE SET inbox_due_on = excluded.inbox_due_on",
            (u["id"], today, now),
        )
        if touched:
            _notify_changed(conn, [u["id"]], now)
    return total
