"""內建通知事件：由寫入點的前後資料決定事件與收件人，寫進發送佇列。docs/design/notifications.md §4

- 任務：訂閱自動化引擎的事件匯流（`automations.add_task_listener`），使用者操作與自動化造成的修改都會經過。
  assigned：建立時已有負責人，或負責人換成另一個人 → 新負責人。
  completed：狀態從非完成類變成完成類 → 建立者、負責人（預設關閉）。
- 留言：features/task_comments.py 的建立 / 編輯直接呼叫；自動化的系統留言經 `automations.add_comment_listener`。
  mentioned：新留言的 @；編輯留言時只有「新增」的 @。
  commented：負責人、建立者、同一討論串發過言的人（已收到 mentioned 的人不重複）。
全部在呼叫端的 transaction 內執行；失敗時只撤回通知、記警告，主操作照常（SAVEPOINT）。
"""

from __future__ import annotations

import json
import logging
import sqlite3
from typing import Any, Mapping

from . import automations, notify
from .automations import TaskEvent

log = logging.getLogger("server.notify")

SYSTEM_NAME = "系統"


def _guard(conn: sqlite3.Connection, fn: Any, *args: Any) -> None:
    conn.execute("SAVEPOINT notify_event")
    try:
        fn(conn, *args)
    except Exception:
        log.warning("通知寫入失敗（主操作照常完成）", exc_info=True)
        conn.execute("ROLLBACK TO notify_event")
    conn.execute("RELEASE notify_event")


def _user_name(conn: sqlite3.Connection, uid: int | None) -> str:
    if uid is None:
        return SYSTEM_NAME
    r = conn.execute("SELECT display_name FROM users WHERE id = ?", (uid,)).fetchone()
    return r["display_name"] if r is not None else f"成員 #{uid}"


def _actor_name(conn: sqlite3.Connection, ev: TaskEvent) -> str:
    if ev.rule_id is not None:
        r = conn.execute("SELECT name FROM automation_rules WHERE id = ?", (ev.rule_id,)).fetchone()
        return f"自動化「{r['name']}」" if r is not None else "自動化"
    return _user_name(conn, ev.actor_id)


def _status(conn: sqlite3.Connection, sid: Any) -> sqlite3.Row | None:
    return conn.execute("SELECT name, category FROM statuses WHERE id = ?", (sid,)).fetchone()


# ── 任務 ─────────────────────────────────────────────────


def on_task_events(conn: sqlite3.Connection, events: list[TaskEvent], now: int) -> None:
    # 寄信尚未設定（或已停用）時內建事件不會寫任何東西：先返回，省下每次寫入的收件人查詢
    if not notify.RUNTIME.enabled or not notify.email_ready(conn):
        return
    for ev in events:
        _guard(conn, _task_event, ev, now)


def _task_event(conn: sqlite3.Connection, ev: TaskEvent, now: int) -> None:
    task = ev.after
    title = task["title"]
    if ev.kind == "assignee_changed":
        to = notify.recipients(conn, "assigned", [task["assignee_id"]], ev.actor_id)
        if not to:
            return
        actor = _actor_name(conn, ev)
        line = f"{actor} 建立了這個任務並指派給你" if ev.before is None else f"{actor} 把這個任務指派給你"
        notify.enqueue_users(
            conn,
            event="assigned",
            task_id=task["id"],
            user_ids=to,
            actor_id=ev.actor_id,
            actor_name=actor,
            line=line,
            subject=f"[EasyTasks] {actor}把「{title}」指派給你",
            now=now,
        )
    elif ev.kind == "status_changed" and ev.before is not None:
        was, cur = _status(conn, ev.before["status_id"]), _status(conn, task["status_id"])
        if cur is None or cur["category"] != "done" or (was is not None and was["category"] == "done"):
            return
        to = notify.recipients(conn, "completed", [task["created_by"], task["assignee_id"]], ev.actor_id)
        if not to:
            return
        actor = _actor_name(conn, ev)
        was_name = was["name"] if was is not None else "（已刪除的狀態）"
        notify.enqueue_users(
            conn,
            event="completed",
            task_id=task["id"],
            user_ids=to,
            actor_id=ev.actor_id,
            actor_name=actor,
            line=f"{actor} 把狀態從「{was_name}」改為「{cur['name']}」",
            subject=f"[EasyTasks]「{title}」已由{actor}改為「{cur['name']}」",
            now=now,
        )


# ── 留言 ─────────────────────────────────────────────────


def _mentions(row: Mapping[str, Any]) -> list[int]:
    try:
        v = json.loads(row["mentions"] or "[]")
    except ValueError:
        return []
    return [int(x) for x in v if isinstance(x, int)] if isinstance(v, list) else []


def _participants(conn: sqlite3.Connection, row: Mapping[str, Any]) -> list[int]:
    root = row["parent_id"] or row["id"]
    rows = conn.execute(
        "SELECT DISTINCT author_id FROM task_comments WHERE (id = ? OR parent_id = ?) AND author_id IS NOT NULL "
        "AND deleted_at IS NULL ORDER BY id",
        (root, root),
    ).fetchall()
    return [r["author_id"] for r in rows]


def comment_created(conn: sqlite3.Connection, row: Mapping[str, Any], actor_name: str | None, now: int) -> None:
    """新留言（使用者或自動化的系統留言）。actor_name 為 None 時用作者的顯示名稱。"""
    if notify.RUNTIME.enabled and notify.email_ready(conn):
        _guard(conn, _comment_created, row, actor_name, now)


def _comment_created(conn: sqlite3.Connection, row: Mapping[str, Any], actor_name: str | None, now: int) -> None:
    task = conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (row["task_id"],)).fetchone()
    if task is None:
        return
    actor_id = row["author_id"]
    actor = actor_name or _user_name(conn, actor_id)
    title = task["title"]
    mentioned = notify.recipients(conn, "mentioned", _mentions(row), actor_id)
    if mentioned:
        notify.enqueue_users(
            conn,
            event="mentioned",
            task_id=task["id"],
            user_ids=mentioned,
            actor_id=actor_id,
            actor_name=actor,
            line=f"{actor} 在留言中提到你",
            subject=f"[EasyTasks] {actor}在「{title}」的留言中提到你",
            excerpt=row["body"],
            now=now,
        )
    candidates = [task["assignee_id"], task["created_by"], *_participants(conn, row)]
    commented = notify.recipients(conn, "commented", candidates, actor_id, exclude=mentioned)
    if commented:
        reply = row["parent_id"] is not None
        notify.enqueue_users(
            conn,
            event="commented",
            task_id=task["id"],
            user_ids=commented,
            actor_id=actor_id,
            actor_name=actor,
            line=f"{actor} {'在討論串回覆' if reply else '留言了'}",
            subject=f"[EasyTasks] {actor}在「{title}」留言",
            excerpt=row["body"],
            now=now,
        )


def comment_edited(conn: sqlite3.Connection, before: Mapping[str, Any], after: Mapping[str, Any], now: int) -> None:
    """編輯留言：只通知新增的 @"""
    if notify.RUNTIME.enabled and notify.email_ready(conn):
        _guard(conn, _comment_edited, before, after, now)


def _comment_edited(conn: sqlite3.Connection, before: Mapping[str, Any], after: Mapping[str, Any], now: int) -> None:
    added = [u for u in _mentions(after) if u not in set(_mentions(before))]
    if not added:
        return
    task = conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (after["task_id"],)).fetchone()
    if task is None:
        return
    actor_id = after["author_id"]
    actor = _user_name(conn, actor_id)
    to = notify.recipients(conn, "mentioned", added, actor_id)
    if to:
        notify.enqueue_users(
            conn,
            event="mentioned",
            task_id=task["id"],
            user_ids=to,
            actor_id=actor_id,
            actor_name=actor,
            line=f"{actor} 在留言中提到你",
            subject=f"[EasyTasks] {actor}在「{task['title']}」的留言中提到你",
            excerpt=after["body"],
            now=now,
        )


def _system_comment(conn: sqlite3.Connection, row: Mapping[str, Any], actor_name: str, now: int) -> None:
    comment_created(conn, row, actor_name, now)


automations.add_task_listener(on_task_events)
automations.add_comment_listener(_system_comment)
