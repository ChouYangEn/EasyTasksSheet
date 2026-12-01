"""團隊排程（/api/insights）：純函式負載 / 需要留意，以及 API 權限與「數字一致」（docs/design/admin-oversight.md §4.4）。"""

from __future__ import annotations

from server.app.insights_compute import BUSY_HOURS, BUSY_TASKS, compute_insights, parse_weeks
from server.app.task_focus import FOCUS_KEYS
from server.app.timeutil import DAY_MS

from .helpers import FakeClock, TestApp, client, create_test_user, login_as

NOW = FakeClock().now()  # 2026-01-05（週一）09:00 台北
TODAY = "2026-01-05"
CATS = {1: "todo", 2: "doing", 3: "done"}
USERS = [
    {"id": 1, "username": "wang", "displayName": "王小明", "isActive": True, "inOverview": True},
    {"id": 2, "username": "lee", "displayName": "李大華", "isActive": True, "inOverview": True},
    {"id": 3, "username": "root", "displayName": "管理員", "isActive": True, "inOverview": False},
    {"id": 4, "username": "gone", "displayName": "離開的人", "isActive": False, "inOverview": True},
]


def task(i, assignee=1, start=None, due=None, est=None, progress=0, status=1, **kw):
    return {
        "id": i,
        "title": f"T{i}",
        "statusId": status,
        "assigneeId": assignee,
        "projectId": 1,
        "startDate": start,
        "dueDate": due,
        "estimateHours": est,
        "progress": progress,
        "updatedAt": NOW,
        "isBlocked": False,
        "blockedByCount": 0,
        "blocksCount": 0,
        "scheduleConflict": False,
        "delayDays": None,
        "projectedEnd": None,
        **kw,
    }


def run(tasks, weeks=3, **kw):
    args = {"categories": CATS, "users": USERS, "tasks": tasks, "edge_states": [], "downstream": {},
            "last_comments": {}, "today": TODAY, "now": NOW, "time_zone": "Asia/Taipei", "weeks": weeks}
    args.update(kw)
    return compute_insights(**args)


def member(res, uid):
    return next(m for m in res["workload"]["members"] if m["user"]["id"] == uid)


def test_weeks_and_members():
    res = run([])
    assert [w["start"] for w in res["weeks"]] == ["2026-01-05", "2026-01-12", "2026-01-19"]
    assert res["weeks"][0] == {"start": "2026-01-05", "end": "2026-01-11", "current": True}
    # 不列入統計（root 預設）與停用的成員不出現
    assert [m["user"]["id"] for m in res["workload"]["members"]] == [1, 2]
    assert parse_weeks(None) == 6 and parse_weeks("x") == 6 and parse_weeks("1") == 2 and parse_weeks("99") == 8


def test_spanning_task_and_hours_split():
    # 01-09 ~ 01-14：本週 3 天、下週 3 天；剩餘工時 12 × 50% = 6 → 各 3
    res = run([task(1, start="2026-01-09", due="2026-01-14", est=12, progress=50)])
    w = member(res, 1)["weeks"]
    assert [c["count"] for c in w] == [1, 1, 0]
    assert [c["hours"] for c in w] == [3, 3, 0]
    assert sum(c["hours"] for c in w) == 6
    assert w[0]["hoursKnown"] == 1 and w[0]["taskIds"] == [1]


def test_uneven_split_sums_to_remaining():
    res = run([task(1, start="2026-01-10", due="2026-01-16", est=7)])  # 本週 2 天、下週 5 天
    w = member(res, 1)["weeks"]
    assert (w[0]["hours"], w[1]["hours"]) == (2, 5)


def test_overdue_counts_this_week_and_unscheduled_separate():
    res = run([task(1, due="2025-12-20", est=4), task(2), task(3, assignee=None, due="2026-01-13")])
    w = member(res, 1)
    assert w["weeks"][0]["count"] == 1 and w["weeks"][0]["hours"] == 4 and w["weeks"][1]["count"] == 0
    assert w["unscheduled"] == {"count": 1, "taskIds": [2]}
    assert sum(c["count"] for c in w["weeks"]) == 1  # 未排程不進任何一週
    assert res["workload"]["unassigned"]["weeks"][1]["taskIds"] == [3]


def test_no_estimate_and_excluded_assignees():
    res = run([task(1, due=TODAY), task(2, assignee=3, due=TODAY), task(3, assignee=4, due=TODAY), task(4, due=TODAY, status=3)])
    c = member(res, 1)["weeks"][0]
    assert c["count"] == 1 and c["hoursKnown"] == 0 and c["hours"] == 0
    # 指派給不列入統計 / 停用帳號的任務不出現在任何一列，也不算未指派；已完成不算
    assert res["workload"]["unassigned"]["weeks"][0]["count"] == 0
    in_rows = {i for m in (*res["workload"]["members"], res["workload"]["unassigned"]) for c in m["weeks"] for i in c["taskIds"]}
    assert in_rows == {1}


def test_busy_by_count_or_hours():
    many = [task(i, due=TODAY) for i in range(1, BUSY_TASKS + 1)]
    assert member(run(many), 1)["weeks"][0]["busy"] is True
    assert member(run(many[:-1]), 1)["weeks"][0]["busy"] is False
    heavy = [task(1, due=TODAY, est=BUSY_HOURS)]
    assert member(run(heavy), 1)["weeks"][0]["busy"] is True
    assert member(run([task(1, due=TODAY, est=BUSY_HOURS - 1)]), 1)["weeks"][0]["busy"] is False


def test_task_ids_sorted_by_due():
    res = run([task(1, start=TODAY, due="2026-01-11"), task(2, due="2026-01-06"), task(3, start="2026-01-07")])
    assert member(res, 1)["weeks"][0]["taskIds"] == [2, 1, 3]


def test_attention_items_and_order():
    tasks = [
        task(10, due="2026-01-01"),
        task(11, due="2025-12-01"),
        task(12, due="2026-01-07"),
        task(13, due=TODAY),
        task(14, start="2026-01-06", due="2026-01-09", scheduleConflict=True, isBlocked=True, delayDays=2),
        task(15, due="2026-01-20", blocksCount=1),
        task(16, status=2, updatedAt=NOW - 9 * DAY_MS),
        task(17),
    ]
    edges = [
        {"blockerId": 15, "blockedId": 14, "state": "conflict", "shortByDays": 2, "blockerEnd": "2026-01-07"},
    ]
    res = run(tasks, edge_states=edges, downstream={15: 1})
    att = {a["key"]: a for a in res["attention"]}
    assert [a["key"] for a in res["attention"]] == list(FOCUS_KEYS)
    assert [i["taskId"] for i in att["overdue"]["items"]] == [11, 10]
    assert att["overdue"]["items"][1]["overdueDays"] == 4
    assert [i["taskId"] for i in att["due-soon"]["items"]] == [13, 12, 14]
    assert att["due-soon"]["items"][0]["dueInDays"] == 0
    assert att["conflict"]["items"] == [
        {"taskId": 14, "delayDays": 2, "shortByDays": 2, "blockerId": 15, "blockerEnd": "2026-01-07"}
    ]
    assert att["blocking"]["items"] == [{"taskId": 15, "downstream": 1}]
    assert att["stale"]["items"][0]["taskId"] == 16 and att["stale"]["items"][0]["idleDays"] == 9
    assert [i["taskId"] for i in att["unscheduled"]["items"]] == [17, 16]  # 最近更新的在前
    # tasks 含前置任務（衝突原因要顯示它的標題）
    assert 15 in {t["id"] for t in res["tasks"]}
    assert res["thresholds"] == {"staleDays": 7, "dueSoonDays": 7, "busyTasks": 6, "busyHours": 40}


def test_attention_limit_keeps_full_count():
    res = run([task(i) for i in range(1, 31)])
    uns = next(a for a in res["attention"] if a["key"] == "unscheduled")
    assert uns["count"] == 30 and len(uns["items"]) == 20


# ── API ───────────────────────────────────────────────────


def _setup():
    clock = FakeClock()
    t = TestApp(now=clock.now)
    boss = create_test_user(t.db, role="manager", display_name="主管")
    alice = create_test_user(t.db, display_name="Alice")
    return t, clock, boss, alice, login_as(t, boss), login_as(t, alice)


def test_api_counts_match_task_focus():
    t, clock, boss, alice, api, _alice_api = _setup()

    def mk(**kw):
        res = api.request("POST", "/api/tasks", {"title": "x", **kw})
        assert res.status_code == 201, res.text
        return res.json()["id"]

    doing = t.db.scalar("SELECT id FROM statuses WHERE category = 'doing' LIMIT 1")
    mk(dueDate="2026-01-01", assigneeId=alice["id"])
    mk(dueDate="2026-01-07", estimateHours=8, progress=50, assigneeId=alice["id"])
    mk()
    a = mk(startDate="2026-01-06", dueDate="2026-01-10")
    b = mk(startDate="2026-01-08", dueDate="2026-01-12")
    api.request("POST", f"/api/tasks/{b}/dependencies", {"direction": "blocked_by", "targetId": a})
    mk(statusId=doing)
    clock.advance(10 * DAY_MS)  # 今天變 01-15
    api = login_as(t, boss)  # 舊 session 已閒置逾時
    mk(dueDate="2026-01-16")

    res = api.get("/api/insights?weeks=3")
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["weeks"]) == 3
    for item in body["attention"]:
        n = len(api.get(f"/api/tasks?focus={item['key']}").json())
        assert item["count"] == n, item["key"]
    counts = {i["key"]: i["count"] for i in body["attention"]}
    assert all(counts[k] >= 1 for k in FOCUS_KEYS), counts
    row = next(m for m in body["workload"]["members"] if m["user"]["id"] == alice["id"])
    assert row["weeks"][0]["count"] == 2  # 兩筆都已逾期 → 算在本週
    assert row["weeks"][0]["hours"] == 4 and row["weeks"][0]["hoursKnown"] == 1


def test_api_permission_and_weeks_param():
    t, _clock, _boss, _alice, api, alice_api = _setup()
    assert client(t).get("/api/insights").status_code == 401
    assert alice_api.get("/api/insights").status_code == 200  # 預設全員可看
    assert len(api.get("/api/insights?weeks=abc").json()["weeks"]) == 6
    assert len(api.get("/api/insights?weeks=20").json()["weeks"]) == 8
    with t.db.tx() as conn:
        conn.execute(
            "INSERT INTO role_permissions (role, capability, allowed, updated_at) VALUES ('user', 'insights.view', 0, 1)"
        )
    from server.app import permissions

    permissions.invalidate(t.db)
    res = alice_api.get("/api/insights")
    assert res.status_code == 403
    assert "insights.view" not in alice_api.get("/api/auth/me").json()["capabilities"]
