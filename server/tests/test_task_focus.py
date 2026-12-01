"""任務「只看」條件（focus）：純函式邊界與 GET /api/tasks?focus=（docs/design/admin-oversight.md §4.1、§4.3）。"""

from __future__ import annotations

import pytest

from server.app.task_focus import FOCUS_KEYS, STALE_DAYS, matches_focus
from server.app.timeutil import DAY_MS

from .helpers import FakeClock, TestApp, create_test_user, login_as

TODAY = "2026-01-05"
NOW = FakeClock().now()


def m(task, focus, category="todo", now=NOW, last_comment_at=None):
    base = {"id": 1, "startDate": None, "dueDate": None, "updatedAt": NOW, "isBlocked": False,
            "scheduleConflict": False, "blocksCount": 0}
    return matches_focus({**base, **task}, focus, category=category, today=TODAY, now_ms=now,
                         last_comment_at=last_comment_at)


def test_overdue_and_due_soon_boundaries():
    assert m({"dueDate": "2026-01-04"}, "overdue") is True
    assert m({"dueDate": TODAY}, "overdue") is False  # 今天到期不算逾期
    assert m({"dueDate": TODAY}, "due-soon") is True  # 但算 7 天內到期
    assert m({"dueDate": "2026-01-11"}, "due-soon") is True  # 今天 + 6
    assert m({"dueDate": "2026-01-12"}, "due-soon") is False  # 今天 + 7
    assert m({"dueDate": "2026-01-04"}, "due-soon") is False
    assert m({}, "overdue") is False and m({}, "due-soon") is False


def test_conflict_blocking_unscheduled():
    assert m({"scheduleConflict": True, "dueDate": "2026-01-09"}, "conflict") is True
    assert m({"blocksCount": 2}, "blocking") is True and m({}, "blocking") is False
    assert m({}, "unscheduled") is True
    assert m({"startDate": TODAY}, "unscheduled") is False and m({"dueDate": TODAY}, "unscheduled") is False


def test_stale_rules():
    old = NOW - STALE_DAYS * DAY_MS
    assert m({"updatedAt": old}, "stale", category="doing") is True  # 剛好 7 天算
    assert m({"updatedAt": old + 1}, "stale", category="doing") is False
    assert m({"updatedAt": old}, "stale", category="todo") is False  # 只看進行中
    assert m({"updatedAt": old, "isBlocked": True}, "stale", category="doing") is False  # 等待中不算
    assert m({"updatedAt": old}, "stale", category="doing", last_comment_at=NOW - DAY_MS) is False  # 留言重置
    assert m({"updatedAt": old}, "stale", category="doing", last_comment_at=old - DAY_MS) is True


@pytest.mark.parametrize("focus", FOCUS_KEYS)
def test_done_never_matches(focus):
    task = {"dueDate": "2026-01-01", "scheduleConflict": True, "blocksCount": 1, "updatedAt": 0}
    assert m(task, focus, category="done") is False


def test_unknown_focus_raises():
    with pytest.raises(ValueError):
        m({}, "nope")


# ── API ───────────────────────────────────────────────────


def _setup():
    clock = FakeClock()
    t = TestApp(now=clock.now)
    alice = create_test_user(t.db, display_name="Alice")
    bob = create_test_user(t.db, display_name="Bob")
    return t, clock, alice, bob, login_as(t, alice)


def _mk(a, title, **kw):
    res = a.request("POST", "/api/tasks", {"title": title, **kw})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _status(t, category):
    return t.db.scalar("SELECT id FROM statuses WHERE category = ? ORDER BY sort_order LIMIT 1", (category,))


def _ids(a, qs):
    res = a.get(f"/api/tasks?{qs}")
    assert res.status_code == 200, res.text
    return {r["id"] for r in res.json()}


def test_list_tasks_focus_filters():
    t, clock, alice, bob, a = _setup()
    doing = _status(t, "doing")
    overdue = _mk(a, "逾期", dueDate="2026-01-02", assigneeId=bob["id"])
    soon = _mk(a, "快到期", dueDate="2026-01-08", assigneeId=alice["id"])
    unscheduled = _mk(a, "沒日期")
    blocker = _mk(a, "前置", startDate="2026-01-06", dueDate="2026-01-10")
    blocked = _mk(a, "後續", startDate="2026-01-08", dueDate="2026-01-20")
    a.request("POST", f"/api/tasks/{blocked}/dependencies", {"direction": "blocked_by", "targetId": blocker})
    stale = _mk(a, "停滯", statusId=doing, dueDate="2026-02-01")
    commented = _mk(a, "有留言", statusId=doing, dueDate="2026-02-01")
    clock.advance(8 * DAY_MS)  # 今天變 01-13
    a = login_as(t, alice)  # 舊 session 已閒置逾時
    res = a.request("POST", f"/api/tasks/{commented}/comments", {"body": "還在做"})
    assert res.status_code == 201, res.text

    assert _ids(a, "focus=overdue") == {overdue, soon, blocker}  # 01-13 起：01-02、01-08、01-10 都已過
    assert _ids(a, "focus=conflict") == {blocked}
    assert _ids(a, "focus=blocking") == {blocker}
    assert _ids(a, "focus=unscheduled") == {unscheduled}
    assert _ids(a, "focus=stale") == {stale}
    assert _ids(a, "focus=due-soon") == set()  # 01-20 = 今天 + 7 → 不算；改到 01-19 才算
    a.request("PATCH", f"/api/tasks/{blocked}", {"dueDate": "2026-01-19"})
    assert _ids(a, "focus=due-soon") == {blocked}
    # 與 assignee 併用（AND）
    assert _ids(a, f"focus=overdue&assignee={bob['id']}") == {overdue}
    assert _ids(a, "focus=overdue&assignee=none") == {blocker}
    # 空字串視同未指定；不合法 → 400
    assert len(_ids(a, "focus=")) == 7
    res = a.get("/api/tasks?focus=late")
    assert res.status_code == 400 and res.json()["error"]["details"][0]["path"] == ["focus"]
