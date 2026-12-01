"""任務的「只看」條件（focus）判定：GET /api/tasks?focus= 與 /api/insights 共用，確保兩邊數字一致。

規格見 docs/design/admin-oversight.md §4.1。判定的輸入是 API 形狀的任務 dict（camelCase，且已由
dependencies.attach_dependency_fields 加上 isBlocked / scheduleConflict / blocksCount）。
所有條件都要求任務未刪除（呼叫端只傳入未刪除的任務）。
"""

from __future__ import annotations

import sqlite3
from datetime import date
from typing import Any, Mapping

from .timeutil import DAY_MS

#: 進行中且這麼多天沒有任何更新或留言 → 一陣子沒更新
STALE_DAYS = 7
#: 今天起算這麼多天內（含今天）到期 → 7 天內到期
DUE_SOON_DAYS = 7

#: 固定順序（團隊排程「需要留意」的六類也依此順序）
FOCUS_KEYS: tuple[str, ...] = ("conflict", "blocking", "overdue", "due-soon", "stale", "unscheduled")


def last_activity(task: Mapping[str, Any], last_comment_at: int | None) -> int:
    """最後活動 = max(tasks.updated_at, 未刪除留言的最大 created_at)；留言不會更新 tasks.updated_at"""
    return max(int(task.get("updatedAt") or 0), int(last_comment_at or 0))


def idle_days(task: Mapping[str, Any], now_ms: int, last_comment_at: int | None) -> int:
    return max(0, (now_ms - last_activity(task, last_comment_at)) // DAY_MS)


def _days_between(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def matches_focus(
    task: Mapping[str, Any],
    focus: str,
    *,
    category: str,
    today: str,
    now_ms: int,
    last_comment_at: int | None = None,
) -> bool:
    """task 是否符合 focus；category 為任務狀態的類別（todo / doing / done）"""
    if focus == "stale":
        if category != "doing" or task.get("isBlocked"):
            return False
        return idle_days(task, now_ms, last_comment_at) >= STALE_DAYS
    if category == "done":
        return False
    due = task.get("dueDate")
    if focus == "conflict":
        return bool(task.get("scheduleConflict"))
    if focus == "blocking":
        return int(task.get("blocksCount") or 0) > 0
    if focus == "overdue":
        return bool(due) and due < today
    if focus == "due-soon":
        return bool(due) and 0 <= _days_between(today, due) <= DUE_SOON_DAYS - 1
    if focus == "unscheduled":
        return not task.get("startDate") and not due
    raise ValueError(f"未知的 focus：{focus}")


# ── 資料載入（各一個查詢，不逐筆） ─────────────────────────


def status_categories(conn: sqlite3.Connection) -> dict[int, str]:
    return {r[0]: r[1] for r in conn.execute("SELECT id, category FROM statuses")}


def last_comment_times(conn: sqlite3.Connection) -> dict[int, int]:
    """每個任務未刪除留言的最大 created_at"""
    return {
        r[0]: r[1]
        for r in conn.execute(
            "SELECT task_id, max(created_at) FROM task_comments WHERE deleted_at IS NULL GROUP BY task_id"
        )
    }


def due_offset(today: str, due: str) -> int:
    """到期日 − 今天（天）；負數為逾期天數"""
    return _days_between(today, due)
