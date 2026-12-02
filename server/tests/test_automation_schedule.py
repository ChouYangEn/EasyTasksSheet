"""自動化規則的日期觸發（server/app/automation_schedule.py；docs/design/automations.md §13）：
到期前 N 天、已逾期、開始日到了；去重與改到期日後再觸發、已完成不觸發、每日排程與補跑、時區邊界、
「立即檢查」API 與測試時鐘、CLI、全域規則開放給成員後的權限（只能改自己建立的）。

一律以注入的「現在時間」驅動（FakeClock / scan(now=...)），不 sleep。
"""

from __future__ import annotations

import asyncio
import threading
from datetime import datetime, timedelta, timezone

from server import cli
from server.app import automation_schedule as sched
from server.app import background
from server.app.db import create_db, run_migrations, run_seed

from .helpers import FakeClock, TestApp, create_test_user, login_as

TZ = "Asia/Taipei"
TODO, DOING, REVIEW, DONE = 1, 2, 3, 4
TPE = timezone(timedelta(hours=8))


def at(y: int, mo: int, d: int, h: int = 9, mi: int = 0) -> int:
    """台北時間 → unix ms"""
    return int(datetime(y, mo, d, h, mi, tzinfo=TPE).timestamp() * 1000)


def setup(role: str = "manager", db=None):
    clock = FakeClock(at(2026, 1, 5, 9, 0))  # 2026-01-05（一）09:00 台北
    t = TestApp(now=clock.now, db=db)
    alice = create_test_user(t.db, display_name="Alice", role=role)
    return t, clock, alice, login_as(t, alice)


def mk(a, title: str, **extra) -> dict:
    res = a.request("POST", "/api/tasks", {"title": title, **extra})
    assert res.status_code == 201, res.text
    return res.json()


def patch(a, tid: int, **fields) -> dict:
    res = a.request("PATCH", f"/api/tasks/{tid}", fields)
    assert res.status_code == 200, res.text
    return res.json()


def grule(a, trigger: dict, actions: list[dict] | None = None, expect: int = 200, **extra) -> dict:
    body = {
        "scope": "global",
        "name": extra.pop("name", f"日期規則-{trigger['type']}"),
        "trigger": trigger,
        "actions": actions or [{"type": "add_comment", "target": "trigger", "body": "提醒：{task} 到期日 {due}"}],
        **extra,
    }
    res = a.request("POST", "/api/automations", body)
    assert res.status_code == expect, res.text
    return res.json()


def comments(a, tid: int) -> list[str]:
    """任務的討論區訊息（直接讀 DB：假時鐘往後跳幾天時登入會逾時）"""
    return [r[0] for r in a.app.db.all("SELECT body FROM task_comments WHERE task_id = ? AND deleted_at IS NULL ORDER BY id", (tid,))]


def scan(t, now: int) -> dict:
    return sched.scan(t.db, now, TZ, background=False).to_dict()


def runs(a, rid: int) -> list[dict]:
    return a.get(f"/api/automations/{rid}/runs").json()


# ── 日期判斷（純函式）───────────────────────────────────


def test_qualifying_date_rules():
    q = sched.qualifying_date
    task = lambda due=None, start=None: {"due_date": due, "start_date": start}  # noqa: E731
    assert q("due_soon", {"days": 1}, task("2026-01-06"), "2026-01-05") == "2026-01-06"
    assert q("due_soon", {"days": 1}, task("2026-01-05"), "2026-01-05") == "2026-01-05"  # 當天（補跑）
    assert q("due_soon", {"days": 1}, task("2026-01-07"), "2026-01-05") is None  # 還早
    assert q("due_soon", {"days": 1}, task("2026-01-04"), "2026-01-05") is None  # 已逾期不算「到期前」
    assert q("due_soon", {"days": 0}, task("2026-01-05"), "2026-01-05") == "2026-01-05"
    assert q("due_soon", {"days": 0}, task("2026-01-06"), "2026-01-05") is None
    assert q("overdue", {}, task("2026-01-04"), "2026-01-05") == "2026-01-04"
    assert q("overdue", {}, task("2026-01-05"), "2026-01-05") is None  # 當天還不算逾期
    assert q("start_reached", {}, task(start="2026-01-05"), "2026-01-05") == "2026-01-05"
    assert q("start_reached", {}, task(start="2026-01-06"), "2026-01-05") is None
    assert q("overdue", {}, task(None), "2026-01-05") is None
    assert q("overdue", {}, task("2026/01/01"), "2026-01-05") is None  # 格式不對的資料不觸發
    assert q("status_changed", {}, task("2026-01-01"), "2026-01-05") is None


def test_scan_due_day_uses_site_time_and_slot():
    s = sched.ScheduleSettings(tz=TZ, at="08:00")
    assert sched.scan_due_day(at(2026, 1, 5, 7, 59), s) == "2026-01-04"
    assert sched.scan_due_day(at(2026, 1, 5, 8, 0), s) == "2026-01-05"
    # 台北 00:30 是 UTC 前一天 16:30：仍以台北日期為準
    assert sched.scan_due_day(at(2026, 1, 6, 0, 30), sched.ScheduleSettings(tz=TZ, at="00:15")) == "2026-01-06"


# ── 觸發 ─────────────────────────────────────────────────


def test_due_soon_fires_within_n_days_and_only_once():
    t, clock, alice, a = setup()
    tomorrow = mk(a, "明天到期", dueDate="2026-01-06")
    today = mk(a, "今天到期", dueDate="2026-01-05")
    later = mk(a, "後天到期", dueDate="2026-01-07")
    late = mk(a, "已逾期", dueDate="2026-01-04")
    nodue = mk(a, "沒有到期日")
    r = grule(a, {"type": "due_soon", "days": 1})
    assert r["trigger"] == {"type": "due_soon", "days": 1}

    res = scan(t, clock.now())
    assert res == {"day": "2026-01-05", "fired": 2, "success": 2, "failed": 0, "skipped": 0}
    assert comments(a, tomorrow["id"]) == ["提醒：明天到期 到期日 2026-01-06"]
    assert comments(a, today["id"]) == ["提醒：今天到期 到期日 2026-01-05"]
    for x in (later, late, nodue):
        assert comments(a, x["id"]) == []
    log = runs(a, r["id"])
    assert {x["status"] for x in log} == {"success"} and log[0]["actorId"] is None and log[0]["depth"] == 0
    assert any("將於 2026-01-06 到期" in x["event"] for x in log)

    # 同一天再掃、隔天再掃：同一個到期日只觸發一次；「後天到期」隔天進入 1 天內
    assert scan(t, clock.now())["fired"] == 0
    assert scan(t, at(2026, 1, 6))["fired"] == 1
    assert comments(a, later["id"]) == ["提醒：後天到期 到期日 2026-01-07"]
    assert len(comments(a, tomorrow["id"])) == 1


def test_due_soon_zero_days_means_due_day_only():
    t, clock, alice, a = setup()
    today, tomorrow = mk(a, "今天", dueDate="2026-01-05"), mk(a, "明天", dueDate="2026-01-06")
    grule(a, {"type": "due_soon", "days": 0})
    assert scan(t, clock.now())["fired"] == 1
    assert comments(a, today["id"]) and not comments(a, tomorrow["id"])


def test_overdue_fires_once_per_due_date_and_again_after_due_date_changes():
    t, clock, alice, a = setup()
    task = mk(a, "報告", dueDate="2026-01-04")
    duetoday = mk(a, "今天到期", dueDate="2026-01-05")
    r = grule(a, {"type": "overdue"}, [{"type": "add_comment", "target": "trigger", "body": "{task} 已逾期"}])
    assert scan(t, clock.now())["fired"] == 1
    assert comments(a, task["id"]) == ["報告 已逾期"] and comments(a, duetoday["id"]) == []
    assert scan(t, at(2026, 1, 7))["fired"] == 1  # 隔兩天：「今天到期」那個也逾期了；「報告」不重複
    assert len(comments(a, task["id"])) == 1
    assert t.db.one("SELECT fired_for FROM automation_schedule_fired WHERE rule_id = ? AND task_id = ?", (r["id"], task["id"]))[0] == "2026-01-04"

    # 延後到期日 → 還沒逾期，不觸發；新的到期日又過了 → 再觸發一次
    patch(a, task["id"], dueDate="2026-01-08")
    assert scan(t, at(2026, 1, 7))["fired"] == 0
    assert scan(t, at(2026, 1, 9))["fired"] == 1
    assert len(comments(a, task["id"])) == 2
    # 改成另一個已過去的日期：也算「到期日改了」，再觸發一次
    patch(a, task["id"], dueDate="2026-01-02")
    assert scan(t, at(2026, 1, 9))["fired"] == 1
    assert len(comments(a, task["id"])) == 3


def test_done_and_deleted_tasks_do_not_fire():
    t, clock, alice, a = setup()
    done = mk(a, "已完成", dueDate="2026-01-01", statusId=DONE)
    gone = mk(a, "已刪除", dueDate="2026-01-01")
    open_ = mk(a, "未完成", dueDate="2026-01-01")
    assert a.request("DELETE", f"/api/tasks/{gone['id']}").status_code in (200, 204)
    grule(a, {"type": "overdue"})
    assert scan(t, clock.now())["fired"] == 1
    assert comments(a, done["id"]) == [] and comments(a, open_["id"])
    # 完成後重新打開：同一個到期日已觸發過的不重複；沒觸發過的（完成時被略過）重新打開後才觸發
    patch(a, done["id"], statusId=DOING)
    assert scan(t, clock.now())["fired"] == 1
    assert len(comments(a, done["id"])) == 1


def test_start_reached_and_task_scope_rule():
    t, clock, alice, a = setup()
    started = mk(a, "今天開始", startDate="2026-01-05")
    future = mk(a, "明天開始", startDate="2026-01-06")
    watched = mk(a, "被監看", dueDate="2026-01-06")
    other = mk(a, "其他", dueDate="2026-01-06")
    grule(a, {"type": "start_reached"}, [{"type": "set_status", "target": "trigger", "statusId": DOING}])
    own = a.request(
        "POST",
        "/api/automations",
        {
            "scope": "task",
            "taskId": watched["id"],
            "trigger": {"type": "due_soon", "taskId": watched["id"], "days": 1},
            "actions": [{"type": "add_comment", "target": "task", "taskId": watched["id"], "body": "本任務明天到期"}],
        },
    )
    assert own.status_code == 200, own.text
    assert scan(t, clock.now())["fired"] == 2
    assert a.get(f"/api/tasks/{started['id']}").json()["statusId"] == DOING
    assert a.get(f"/api/tasks/{future['id']}").json()["statusId"] == TODO
    assert comments(a, watched["id"]) == ["本任務明天到期"] and comments(a, other["id"]) == []
    # 自動化改的狀態有自動化標記
    s = a.get(f"/api/tasks/{started['id']}").json()
    assert s["autoAt"] == s["updatedAt"] and s["updatedBy"] is None


def test_actions_chain_into_event_rules_and_failures_are_not_retried():
    t, clock, alice, a = setup()
    task = mk(a, "逾期的任務", dueDate="2026-01-01")
    gone = mk(a, "會被刪掉")
    grule(a, {"type": "overdue"}, [{"type": "set_status", "target": "trigger", "statusId": REVIEW}], name="逾期改審查")
    chained = grule(
        a,
        {"type": "status_changed", "toStatusId": REVIEW},
        [{"type": "add_comment", "target": "trigger", "body": "進入審查"}],
        name="審查通知",
    )
    bad = grule(a, {"type": "overdue"}, [{"type": "add_comment", "target": "task", "taskId": gone["id"], "body": "x"}], name="壞掉的")
    a.request("DELETE", f"/api/tasks/{gone['id']}")
    res = scan(t, clock.now())
    assert res["fired"] == 2 and res["success"] == 2 and res["failed"] == 1  # 連鎖的「審查通知」也算一次成功
    assert comments(a, task["id"]) == ["進入審查"]
    assert runs(a, chained["id"])[0]["depth"] == 1
    assert runs(a, bad["id"])[0]["status"] == "failed"
    # 失敗也算觸發過：不會每次掃描重試
    assert scan(t, at(2026, 1, 6))["fired"] == 0


def test_conditions_disabled_rules_and_soft_deleted_owner():
    t, clock, alice, a = setup()
    bob = create_test_user(t.db, display_name="Bob")
    task = mk(a, "沒人負責", dueDate="2026-01-01")
    r = grule(a, {"type": "overdue"}, conditions={"assigneeIds": [bob["id"]]})
    assert scan(t, clock.now())["fired"] == 0  # 條件不符：不記去重
    patch(a, task["id"], assigneeId=bob["id"])
    assert scan(t, clock.now())["fired"] == 1
    a.request("PATCH", f"/api/automations/{r['id']}", {"enabled": False})
    patch(a, task["id"], dueDate="2026-01-02")
    assert scan(t, clock.now())["fired"] == 0  # 停用的規則不檢查

    owner = mk(a, "所屬任務", dueDate="2026-01-01")
    a.request(
        "POST",
        "/api/automations",
        {
            "scope": "task",
            "taskId": owner["id"],
            "trigger": {"type": "overdue", "taskId": owner["id"]},
            "actions": [{"type": "add_comment", "target": "task", "taskId": owner["id"], "body": "逾期"}],
        },
    )
    a.request("DELETE", f"/api/tasks/{owner['id']}")
    assert scan(t, clock.now())["fired"] == 0


def test_validation_of_date_triggers():
    t, clock, alice, a = setup()
    for bad in ({"type": "due_soon"}, {"type": "due_soon", "days": -1}, {"type": "due_soon", "days": 61}, {"type": "due_soon", "days": True}):
        res = a.request("POST", "/api/automations", {"scope": "global", "trigger": bad, "actions": [{"type": "add_comment", "body": "x"}]})
        assert res.status_code == 400 and res.json()["error"]["details"][0]["path"] == ["trigger", "days"], res.text
    assert grule(a, {"type": "due_soon", "days": 60})["trigger"]["days"] == 60
    assert grule(a, {"type": "overdue", "days": 3})["trigger"] == {"type": "overdue"}  # 多餘的欄位不存


# ── 每日排程與補跑、時區 ─────────────────────────────────


def test_scheduler_runs_daily_at_slot_and_catches_up_after_downtime():
    t, clock, alice, a = setup()
    task = mk(a, "週三到期", dueDate="2026-01-07")
    grule(a, {"type": "due_soon", "days": 1})
    s = sched.Scheduler(t.db, clock.now, sched.ScheduleSettings(tz=TZ, at="08:00"))
    clock.set(at(2026, 1, 5, 7, 0))
    assert s.tick() is not None  # 第一次啟動：沒有紀錄就先掃一次（應掃描日 = 昨天）
    assert sched.get_state(t.db.conn, "lastScanDay") == "2026-01-04"
    clock.set(at(2026, 1, 5, 7, 59))
    assert s.tick() is None
    clock.set(at(2026, 1, 5, 8, 0))
    assert s.tick().day == "2026-01-05"
    clock.set(at(2026, 1, 5, 23, 0))
    assert s.tick() is None
    assert comments(a, task["id"]) == []

    # 1/6 整天停機（錯過 08:00）→ 1/7 10:00 啟動：第一輪就補跑；剩 0 天仍在「到期前 1 天」內
    clock.set(at(2026, 1, 7, 10, 0))
    res = s.tick()
    assert res is not None and res.fired == 1 and res.day == "2026-01-07"
    assert comments(a, task["id"]) == ["提醒：週三到期 到期日 2026-01-07"]
    assert sched.get_state(t.db.conn, "lastScanDay") == "2026-01-07"
    assert s.tick() is None

    st = login_as(t, alice).get("/api/automations/schedule").json()
    assert st["time"] == "08:00" and st["timeZone"] == TZ and st["lastScanAt"] == clock.now()
    assert st["lastScan"]["fired"] == 1 and st["testClock"] is False


def test_scheduler_restart_before_slot_catches_up_missed_previous_day():
    t, clock, alice, a = setup()
    late = mk(a, "昨天到期", dueDate="2026-01-06")
    grule(a, {"type": "overdue"})
    with t.db.tx() as conn:
        sched.set_state(conn, "lastScanDay", "2026-01-05", clock.now())
    s = sched.Scheduler(t.db, clock.now, sched.ScheduleSettings(tz=TZ, at="08:00"))
    clock.set(at(2026, 1, 7, 6, 0))  # 1/6 的 08:00 錯過了、1/7 的還沒到：立刻補 1/6 那次（以現在的日期判斷）
    assert s.tick().fired == 1
    assert sched.get_state(t.db.conn, "lastScanDay") == "2026-01-06"
    clock.set(at(2026, 1, 7, 8, 0))
    assert s.tick().fired == 0  # 1/7 的排定掃描照跑，但已觸發過的不重複
    assert len(comments(a, late["id"])) == 1


def test_timezone_boundary_uses_site_local_date():
    t, clock, alice, a = setup()
    task = mk(a, "1/5 到期", dueDate="2026-01-05")
    grule(a, {"type": "overdue"})
    # 台北 1/5 23:59（UTC 15:59）：還沒逾期
    assert scan(t, at(2026, 1, 5, 23, 59))["fired"] == 0
    # 台北 1/6 00:01（UTC 仍是 1/5 16:01）：已逾期；若誤用 UTC 日期會漏掉
    assert scan(t, at(2026, 1, 6, 0, 1)) == {"day": "2026-01-06", "fired": 1, "success": 1, "failed": 0, "skipped": 0}
    assert comments(a, task["id"])
    # 換時區設定（例如 UTC）時日期跟著變
    t2, c2, _al, a2 = setup()
    x = mk(a2, "1/5 到期", dueDate="2026-01-05")
    grule(a2, {"type": "overdue"})
    assert sched.scan(t2.db, at(2026, 1, 6, 0, 1), "UTC").day == "2026-01-05"
    assert comments(a2, x["id"]) == []


def test_background_loop_runs_startup_then_ticks_and_wakes():
    calls: list[str] = []
    first, woke = threading.Event(), threading.Event()
    wake = threading.Event()

    def tick() -> None:
        calls.append("tick")
        (woke if first.is_set() else first).set()

    job = background.Job("t", tick, every=3600, startup=lambda: calls.append("startup"), wake=wake)

    async def main() -> None:
        task = asyncio.create_task(background.run_jobs([job]))
        while not first.is_set():
            await asyncio.sleep(0.01)
        wake.set()  # every = 1 小時，只有被叫醒才會再跑
        while not woke.is_set():
            await asyncio.sleep(0.01)
        task.cancel()

    asyncio.run(asyncio.wait_for(main(), 10))
    assert calls[:3] == ["startup", "tick", "tick"]


# ── 「立即檢查」API、測試時鐘、CLI ───────────────────────


def test_scan_api_permissions_and_test_clock():
    t, clock, boss, mgr = setup(role="manager")
    member = login_as(t, create_test_user(t.db, role="user"))
    task = mk(mgr, "逾期", dueDate="2026-01-10")
    grule(mgr, {"type": "overdue"})
    assert member.request("POST", "/api/automations/scan", {}).status_code == 403
    res = mgr.request("POST", "/api/automations/scan", {})
    assert res.status_code == 200 and res.json()["fired"] == 0 and res.json()["day"] == "2026-01-05"
    # 正式環境不接受假時間
    res = mgr.request("POST", "/api/automations/scan", {"at": "2026-01-12T09:00"})
    assert res.status_code == 400 and "測試環境" in res.json()["error"]["message"]
    assert comments(mgr, task["id"]) == []
    # 測試時鐘（E2E 的 AUTOMATION_TEST_CLOCK=true）
    t.app.state.automation_test_clock = True
    assert mgr.get("/api/automations/schedule").json()["testClock"] is True
    res = mgr.request("POST", "/api/automations/scan", {"at": "2026-01-12T09:00"})
    assert res.status_code == 200 and res.json() == {"day": "2026-01-12", "fired": 1, "success": 1, "failed": 0, "skipped": 0}
    assert comments(mgr, task["id"])
    assert mgr.request("POST", "/api/automations/scan", {"at": "not-a-date"}).status_code == 400
    assert member.request("POST", "/api/automations/scan", {"at": "2026-01-12T09:00"}).status_code == 403
    # 手動檢查不影響每天的排程紀錄
    assert sched.get_state(t.db.conn, "lastScanDay") is None


def test_cli_automation_scan(tmp_path, capsys):
    path = str(tmp_path / "cli.db")
    db = create_db(path)
    run_migrations(db)
    run_seed(db)
    t, clock, alice, a = setup(db=db)
    task = mk(a, "CLI 逾期", dueDate="2026-01-05")
    grule(a, {"type": "overdue"}, [{"type": "add_comment", "target": "trigger", "body": "CLI 提醒"}])
    assert cli.main(["automation-scan", "--db", path, "--at", "2026-01-06T08:00"]) == 0
    assert "2026-01-06：觸發 1 次（成功 1" in capsys.readouterr().out
    assert comments(a, task["id"]) == ["CLI 提醒"]
    assert cli.main(["automation-scan", "--db", path, "--at", "2026-01-06T08:00"]) == 0
    assert "觸發 0 次" in capsys.readouterr().out
    assert cli.main(["automation-scan", "--db", path, "--at", "昨天"]) == 1


# ── 全域規則開放給成員：只能改自己建立的 ───────────────────


def test_members_manage_only_their_own_global_rules():
    t, clock, boss, mgr = setup(role="manager")
    m1 = login_as(t, create_test_user(t.db, display_name="成員一", role="user"))
    m2u = create_test_user(t.db, display_name="成員二", role="user")
    m2 = login_as(t, m2u)
    mine = grule(m1, {"type": "overdue"}, name="成員一的規則")
    theirs = grule(m2, {"type": "task_created"}, name="成員二的規則")
    assert mine["createdBy"] != theirs["createdBy"] == m2u["id"]
    # 自己的：可改、可停用、可刪
    assert m1.request("PATCH", f"/api/automations/{mine['id']}", {"name": "改名"}).status_code == 200
    assert m1.request("PATCH", f"/api/automations/{mine['id']}", {"enabled": False}).status_code == 200
    # 別人的：不行（訊息說明原因）
    res = m1.request("PATCH", f"/api/automations/{theirs['id']}", {"enabled": False})
    assert res.status_code == 403 and "自己建立" in res.json()["error"]["message"]
    assert m1.request("DELETE", f"/api/automations/{theirs['id']}").status_code == 403
    # 管理者可以管理全部
    assert mgr.request("PATCH", f"/api/automations/{theirs['id']}", {"enabled": False}).status_code == 200
    assert mgr.request("DELETE", f"/api/automations/{mine['id']}").status_code == 200
    # root 收回成員的 automations.manage 後，連自己的也不能改、不能新增
    root = login_as(t, create_test_user(t.db, role="root"))
    assert root.request("PUT", "/api/admin/permissions", {"changes": [{"role": "user", "capability": "automations.manage", "allowed": False}]}).status_code == 200
    assert m2.request("PATCH", f"/api/automations/{theirs['id']}", {"enabled": True}).status_code == 403
    grule(m2, {"type": "overdue"}, expect=403)
    # 授予成員 automations.manage_all 後可以管理別人的
    root.request(
        "PUT",
        "/api/admin/permissions",
        {"changes": [{"role": "user", "capability": "automations.manage", "allowed": True}, {"role": "user", "capability": "automations.manage_all", "allowed": True}]},
    )
    assert m1.request("PATCH", f"/api/automations/{theirs['id']}", {"enabled": True}).status_code == 200
