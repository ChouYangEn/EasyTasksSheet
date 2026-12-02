"""自動化規則（server/app/automations.py、features/automations.py；docs/design/automations.md）：
觸發、條件、各動作、循環保護、停用 / 刪除的安全處理、執行紀錄、稽核、變更流水、權限、匯出入。"""

from __future__ import annotations

from server.app import automations as engine
from server.app import data_transfer as dt

from .helpers import MIN, FakeClock, TestApp, client, create_test_user, login_as

# 種子狀態：1 待辦（todo）、2 進行中（doing）、3 審查中（doing）、4 完成（done）
TODO, DOING, REVIEW, DONE = 1, 2, 3, 4


def setup(role: str = "manager"):
    clock = FakeClock()
    t = TestApp(now=clock.now)
    alice = create_test_user(t.db, display_name="Alice", role=role)
    a = login_as(t, alice)
    return t, clock, alice, a


def mk(a, title: str, **extra) -> dict:
    res = a.request("POST", "/api/tasks", {"title": title, **extra})
    assert res.status_code == 201, res.text
    return res.json()


def get(a, tid: int) -> dict:
    return a.get(f"/api/tasks/{tid}").json()


def patch(a, tid: int, **fields) -> dict:
    res = a.request("PATCH", f"/api/tasks/{tid}", fields)
    assert res.status_code == 200, res.text
    return res.json()


def rule(a, expect: int = 200, **body) -> dict:
    res = a.request("POST", "/api/automations", body)
    assert res.status_code == expect, res.text
    return res.json()


def task_rule(a, owner: int, watch: int, actions: list[dict], **trigger) -> dict:
    """單一任務規則：當 watch 的狀態改變（trigger 設定）時執行 actions"""
    return rule(
        a,
        scope="task",
        taskId=owner,
        name=f"規則-{owner}-{watch}",
        trigger={"type": "status_changed", "taskId": watch, **trigger},
        actions=actions,
    )


def runs(a, rid: int) -> list[dict]:
    res = a.get(f"/api/automations/{rid}/runs")
    assert res.status_code == 200, res.text
    return res.json()


# ── 核心情境：B 完成 → A（審查）自動完成 ────────────────────


def test_task_rule_completes_review_task_when_other_done():
    t, clock, alice, a = setup()
    review, work = mk(a, "A 審查"), mk(a, "B 實作")
    r = task_rule(a, review["id"], work["id"], [{"type": "set_status", "target": "task", "taskId": review["id"], "statusId": DONE}], toCategory="done")
    assert r["scope"] == "task" and r["taskId"] == review["id"] and r["enabled"] is True
    assert r["trigger"] == {"type": "status_changed", "taskId": work["id"], "fromStatusId": None, "toStatusId": None, "toCategory": "done"}
    assert r["tasks"][str(work["id"])]["title"] == "B 實作"

    clock.advance(MIN)
    patch(a, work["id"], statusId=DOING)  # 還沒完成：不觸發
    assert get(a, review["id"])["statusId"] == TODO
    assert runs(a, r["id"]) == []

    clock.advance(MIN)
    patch(a, work["id"], statusId=DONE)
    after = get(a, review["id"])
    assert after["statusId"] == DONE and after["completedAt"] == clock.now()
    # 由自動化更新的標記：updatedBy 為空、auto_at 等於 updated_at
    assert after["updatedBy"] is None and after["autoRuleId"] == r["id"] and after["autoAt"] == after["updatedAt"]
    assert after["autoRuleName"] == r["name"]

    log = runs(a, r["id"])
    assert len(log) == 1 and log[0]["status"] == "success" and log[0]["taskId"] == work["id"]
    assert "進行中 → 完成" in log[0]["event"] and "完成" in log[0]["message"]
    assert log[0]["actorId"] == alice["id"] and log[0]["depth"] == 0
    rr = a.get(f"/api/automations/{r['id']}").json()
    assert rr["lastRunStatus"] == "success" and rr["lastRunAt"] == clock.now()

    # 變更流水：A 的修改 actor 為空（所有分頁都當成他人變更即時重抓）；規則執行另記 automation 流水
    rows = t.db.all("SELECT entity_type, entity_id, actor_id FROM changes WHERE created_at = ?", (clock.now(),))
    assert ("task", review["id"], None) in [tuple(x) for x in rows]
    assert ("task", work["id"], alice["id"]) in [tuple(x) for x in rows]
    assert ("automation", r["id"], None) in [tuple(x) for x in rows]

    # 稽核：source = automation、可還原、摘要標示規則名稱，出現在 A 的活動歷史
    hist = a.get(f"/api/tasks/{review['id']}/history").json()["items"]
    auto = [e for e in hist if e["source"] == "automation"]
    assert len(auto) == 1 and auto[0]["actorId"] is None and auto[0]["actorName"] == f"自動化「{r['name']}」"
    assert auto[0]["summary"].startswith(f"自動化「{r['name']}」：") and auto[0]["revertable"] is True


def test_task_rule_only_watches_its_task_and_from_to_status():
    t, clock, alice, a = setup()
    own, watched, other = mk(a, "本任務"), mk(a, "被監看"), mk(a, "無關")
    r = task_rule(
        a,
        own["id"],
        watched["id"],
        [{"type": "set_status", "target": "task", "taskId": own["id"], "statusId": DOING}],
        fromStatusId=TODO,
        toStatusId=REVIEW,
    )
    patch(a, other["id"], statusId=REVIEW)  # 其他任務：不觸發
    patch(a, watched["id"], statusId=DOING)  # 待辦 → 進行中：不符
    patch(a, watched["id"], statusId=REVIEW)  # 進行中 → 審查中：from 不符
    assert get(a, own["id"])["statusId"] == TODO and runs(a, r["id"]) == []
    patch(a, watched["id"], statusId=TODO)
    patch(a, watched["id"], statusId=REVIEW)  # 待辦 → 審查中：符合
    assert get(a, own["id"])["statusId"] == DOING


def test_to_category_means_becoming_done_not_moving_between_done_statuses():
    t, clock, alice, a = setup()
    done2 = a.request("POST", "/api/statuses", {"name": "結案", "color": "green", "category": "done"}).json()["id"]
    own, w = mk(a, "本"), mk(a, "被監看", statusId=DONE)
    r = task_rule(a, own["id"], w["id"], [{"type": "add_comment", "target": "task", "taskId": own["id"], "body": "完成了"}], toCategory="done")
    patch(a, w["id"], statusId=done2)  # 完成 → 結案：本來就是完成類，不算「變成完成」
    assert runs(a, r["id"]) == []
    patch(a, w["id"], statusId=DOING)
    patch(a, w["id"], statusId=done2)
    assert [x["status"] for x in runs(a, r["id"])] == ["success"]


# ── 全域規則、條件、其他觸發 ───────────────────────────────


def test_global_rule_with_conditions():
    t, clock, alice, a = setup()
    bob = create_test_user(t.db, display_name="Bob")
    proj2 = a.request("POST", "/api/projects", {"name": "專案二"}).json()["id"]
    r = rule(
        a,
        scope="global",
        name="完成後清空負責人",
        trigger={"type": "status_changed", "toCategory": "done"},
        conditions={"projectIds": [proj2], "assigneeIds": [bob["id"]], "priorities": ["high", "urgent"]},
        actions=[{"type": "set_assignee", "target": "trigger", "assigneeId": None}],
    )
    assert r["conditions"] == {"projectIds": [proj2], "assigneeIds": [bob["id"]], "priorities": ["high", "urgent"]}
    t1 = mk(a, "預設專案", assigneeId=bob["id"], priority="high")
    t2 = mk(a, "專案二低優先", projectId=proj2, assigneeId=bob["id"], priority="low")
    t3 = mk(a, "專案二高優先", projectId=proj2, assigneeId=bob["id"], priority="urgent")
    for x in (t1, t2, t3):
        patch(a, x["id"], statusId=DONE)
    assert get(a, t1["id"])["assigneeId"] == bob["id"]
    assert get(a, t2["id"])["assigneeId"] == bob["id"]
    # PATCH 的回應已含自動化的改動（同一個 transaction）
    assert get(a, t3["id"])["assigneeId"] is None
    assert [x["taskId"] for x in runs(a, r["id"])] == [t3["id"]]


def test_condition_on_select_property_label_and_unassigned():
    t, clock, alice, a = setup()
    prop = a.request(
        "POST",
        "/api/properties",
        {"name": "標籤", "type": "multi_select", "options": [{"id": "bug", "label": "Bug", "color": "red"}, {"id": "doc", "label": "文件", "color": "blue"}]},
    )
    assert prop.status_code in (200, 201), prop.text
    pid = prop.json()["id"]
    r = rule(
        a,
        scope="global",
        trigger={"type": "status_changed", "toStatusId": DOING},
        conditions={"property": {"propertyId": pid, "optionIds": ["bug"]}, "assigneeIds": [None]},
        actions=[{"type": "add_comment", "target": "trigger", "body": "開始處理 {task}（{status}），由 {actor} 觸發"}],
    )
    tagged = mk(a, "有 bug 標籤", custom={str(pid): ["bug", "doc"]})
    plain = mk(a, "沒有標籤")
    assigned = mk(a, "已指派", custom={str(pid): ["bug"]}, assigneeId=alice["id"])
    for x in (tagged, plain, assigned):
        patch(a, x["id"], statusId=DOING)
    assert [x["taskId"] for x in runs(a, r["id"])] == [tagged["id"]]
    threads = a.get(f"/api/tasks/{tagged['id']}/comments").json()["threads"]
    assert len(threads) == 1
    c = threads[0]
    assert c["authorId"] is None and c["systemLabel"] == "自動化「自動化規則」"
    assert c["body"] == "開始處理 有 bug 標籤（進行中），由 Alice 觸發"
    # 系統訊息對所有人都算未讀
    assert get(a, tagged["id"])["unreadComments"] == 1


def test_assignee_and_created_triggers():
    t, clock, alice, a = setup()
    bob = create_test_user(t.db, display_name="Bob")
    on_assign = rule(
        a,
        scope="global",
        name="指派給 Bob 就開始",
        trigger={"type": "assignee_changed", "assigneeId": bob["id"]},
        actions=[{"type": "set_status", "target": "trigger", "statusId": DOING}],
    )
    on_create = rule(
        a,
        scope="global",
        name="新任務歡迎",
        trigger={"type": "task_created"},
        actions=[{"type": "add_comment", "target": "trigger", "body": "已建立"}],
    )
    x = mk(a, "建立時就指派給 Bob", assigneeId=bob["id"])
    # 建立回應已含規則的改動
    assert x["statusId"] == DOING
    y = mk(a, "之後才指派")
    patch(a, y["id"], assigneeId=alice["id"])  # 指派給別人：不符
    assert get(a, y["id"])["statusId"] == TODO
    patch(a, y["id"], assigneeId=bob["id"])
    assert get(a, y["id"])["statusId"] == DOING
    patch(a, y["id"], assigneeId=None)  # 取消指派不算「被指派」
    assert len(runs(a, on_assign["id"])) == 2
    assert len(runs(a, on_create["id"])) == 2


# ── 動作目標、連鎖、循環保護 ───────────────────────────────


def test_chain_of_task_rules():
    t, clock, alice, a = setup()
    a1, b1, c1 = mk(a, "甲"), mk(a, "乙"), mk(a, "丙")
    done = lambda tid: [{"type": "set_status", "target": "task", "taskId": tid, "statusId": DONE}]  # noqa: E731
    r1 = task_rule(a, b1["id"], a1["id"], done(b1["id"]), toCategory="done")
    r2 = task_rule(a, c1["id"], b1["id"], done(c1["id"]), toCategory="done")
    patch(a, a1["id"], statusId=DONE)
    assert get(a, b1["id"])["statusId"] == DONE and get(a, c1["id"])["statusId"] == DONE
    assert runs(a, r2["id"])[0]["depth"] == 1 and runs(a, r2["id"])[0]["actorId"] is None
    assert runs(a, r1["id"])[0]["depth"] == 0


def test_ping_pong_rules_stop_and_log_skipped():
    """兩條規則互相把同一個任務的狀態改來改去：同一連串變動中同規則×同任務只執行一次"""
    t, clock, alice, a = setup()
    x = mk(a, "被改來改去")
    to_doing = rule(
        a,
        scope="global",
        name="完成就改回進行中",
        trigger={"type": "status_changed", "toStatusId": DONE},
        actions=[{"type": "set_status", "target": "trigger", "statusId": DOING}],
    )
    to_done = rule(
        a,
        scope="global",
        name="進行中就改成完成",
        trigger={"type": "status_changed", "toStatusId": DOING},
        actions=[{"type": "set_status", "target": "trigger", "statusId": DONE}],
    )
    res = a.request("PATCH", f"/api/tasks/{x['id']}", {"statusId": DONE})
    assert res.status_code == 200
    # 完成 →(規則1) 進行中 →(規則2) 完成 →(規則1 第二次：略過)
    assert get(a, x["id"])["statusId"] == DONE
    assert [r["status"] for r in reversed(runs(a, to_doing["id"]))] == ["success", "skipped"]
    assert "避免循環" in runs(a, to_doing["id"])[0]["message"]
    assert [r["status"] for r in runs(a, to_done["id"])] == ["success"]


def test_depth_limit_stops_long_chain():
    t, clock, alice, a = setup()
    tasks = [mk(a, f"鏈{i}") for i in range(engine.MAX_CHAIN_DEPTH + 3)]
    rules = []
    for prev, nxt in zip(tasks, tasks[1:]):
        rules.append(
            task_rule(a, nxt["id"], prev["id"], [{"type": "set_status", "target": "task", "taskId": nxt["id"], "statusId": DONE}], toCategory="done")
        )
    patch(a, tasks[0]["id"], statusId=DONE)
    statuses = [get(a, x["id"])["statusId"] for x in tasks]
    # 使用者第 0 層 + 規則造成 MAX_CHAIN_DEPTH 層
    assert statuses[: engine.MAX_CHAIN_DEPTH + 1] == [DONE] * (engine.MAX_CHAIN_DEPTH + 1)
    assert statuses[engine.MAX_CHAIN_DEPTH + 1] == TODO
    stopped = runs(a, rules[engine.MAX_CHAIN_DEPTH]["id"])
    assert stopped[0]["status"] == "skipped" and "連鎖超過" in stopped[0]["message"]
    assert runs(a, rules[engine.MAX_CHAIN_DEPTH + 1]["id"]) == []


# ── 失敗、停用、刪除 ───────────────────────────────────────


def test_failed_action_rolls_back_whole_rule_but_not_user_write():
    t, clock, alice, a = setup()
    own, w, gone = mk(a, "本"), mk(a, "被監看"), mk(a, "會被刪掉")
    r = task_rule(
        a,
        own["id"],
        w["id"],
        [
            {"type": "set_status", "target": "task", "taskId": own["id"], "statusId": DONE},
            {"type": "add_comment", "target": "task", "taskId": gone["id"], "body": "通知"},
        ],
        toCategory="done",
    )
    assert a.request("DELETE", f"/api/tasks/{gone['id']}").status_code == 200
    res = a.request("PATCH", f"/api/tasks/{w['id']}", {"statusId": DONE})
    assert res.status_code == 200 and res.json()["statusId"] == DONE  # 使用者的操作照常完成
    assert get(a, own["id"])["statusId"] == TODO  # 規則的第一個動作也一併撤回
    log = runs(a, r["id"])
    assert log[0]["status"] == "failed" and f"#{gone['id']}" in log[0]["message"]
    assert t.db.scalar("SELECT count(*) FROM audit_log WHERE source = 'automation'") == 0


def test_disabled_rule_and_deleted_owner_do_not_run():
    t, clock, alice, a = setup()
    own, w = mk(a, "本"), mk(a, "被監看")
    r = task_rule(a, own["id"], w["id"], [{"type": "set_status", "target": "task", "taskId": own["id"], "statusId": DONE}], toCategory="done")
    res = a.request("PATCH", f"/api/automations/{r['id']}", {"enabled": False})
    assert res.status_code == 200 and res.json()["enabled"] is False
    patch(a, w["id"], statusId=DONE)
    assert get(a, own["id"])["statusId"] == TODO and runs(a, r["id"]) == []

    a.request("PATCH", f"/api/automations/{r['id']}", {"enabled": True})
    patch(a, w["id"], statusId=TODO)
    a.request("DELETE", f"/api/tasks/{own['id']}")  # 所屬任務軟刪除：規則保留但不執行
    patch(a, w["id"], statusId=DONE)
    assert runs(a, r["id"]) == []
    a.request("POST", f"/api/tasks/{own['id']}/restore")
    patch(a, w["id"], statusId=TODO)
    patch(a, w["id"], statusId=DONE)
    assert get(a, own["id"])["statusId"] == DONE


def test_deleted_status_in_action_fails_cleanly():
    t, clock, alice, a = setup()
    sid = a.request("POST", "/api/statuses", {"name": "暫時", "color": "gray", "category": "todo"}).json()["id"]
    r = rule(
        a,
        scope="global",
        trigger={"type": "status_changed", "toStatusId": DOING},
        actions=[{"type": "set_status", "target": "trigger", "statusId": sid}],
    )
    with t.db.tx() as conn:  # 模擬狀態已不存在（API 會擋使用中的狀態，這裡直接刪）
        conn.execute("DELETE FROM statuses WHERE id = ?", (sid,))
    x = mk(a, "任務")
    patch(a, x["id"], statusId=DOING)
    assert runs(a, r["id"])[0]["status"] == "failed" and "已被刪除" in runs(a, r["id"])[0]["message"]


def test_runs_are_capped_per_rule():
    t, clock, alice, a = setup()
    r = rule(a, scope="global", trigger={"type": "task_created"}, actions=[{"type": "add_comment", "target": "trigger", "body": "hi"}])
    for i in range(engine.RUNS_KEEP_PER_RULE + 5):
        mk(a, f"t{i}")
    res = a.get(f"/api/automations/{r['id']}/runs?limit=200").json()
    assert len(res) == engine.RUNS_KEEP_PER_RULE
    recent = a.get("/api/automations/runs?limit=3").json()
    assert len(recent) == 3 and recent[0]["ruleName"] == "自動化規則"


def test_engine_error_does_not_break_user_write(monkeypatch):
    t, clock, alice, a = setup()
    rule(a, scope="global", trigger={"type": "task_created"}, actions=[{"type": "add_comment", "target": "trigger", "body": "hi"}])

    def boom(*_args, **_kw):
        raise RuntimeError("壞掉了")

    monkeypatch.setattr(engine, "_candidate_rules", boom)
    x = mk(a, "照常建立")
    assert get(a, x["id"])["title"] == "照常建立"


# ── 擴充：自訂動作與 commit 後執行 ───────────────────────────


def test_custom_action_handler_and_after_commit(monkeypatch):
    calls: list[str] = []

    class Ping(engine.ActionHandler):
        type = "test_ping"
        label = "測試通知"
        has_target = False

        def validate(self, conn, cfg, scope):
            if not cfg.get("to"):
                raise engine.RuleError("缺少收件者", ["to"])
            return {"to": cfg["to"]}

        def run(self, ctx, cfg):
            title = ctx.event.after["title"]
            ctx.after_commit(lambda db: calls.append(f"{cfg['to']}:{title}:{db.scalar('SELECT count(*) FROM tasks')}"))
            return f"已排定通知 {cfg['to']}"

    monkeypatch.setitem(engine.ACTION_HANDLERS, "test_ping", Ping())
    monkeypatch.setattr(engine.Outcome, "run_after_commit", lambda self, db, background=True: [fn(db) for fn in self.after_commit])
    t, clock, alice, a = setup()
    bad = a.request("POST", "/api/automations", {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "test_ping"}]})
    assert bad.status_code == 400 and bad.json()["error"]["details"][0]["path"] == ["actions", 0, "to"]
    r = rule(a, scope="global", trigger={"type": "task_created"}, actions=[{"type": "test_ping", "to": "lab"}])
    assert r["actions"] == [{"type": "test_ping", "to": "lab"}]
    mk(a, "新任務")
    assert calls == ["lab:新任務:1"]
    assert runs(a, r["id"])[0]["message"] == "已排定通知 lab"


# ── 驗證與 API ─────────────────────────────────────────────


def test_validation_errors():
    t, clock, alice, a = setup()
    x = mk(a, "任務")

    def bad(body, path):
        res = a.request("POST", "/api/automations", body)
        assert res.status_code == 400, res.text
        assert res.json()["error"]["details"][0]["path"] == path, res.text

    base = {"scope": "global", "trigger": {"type": "status_changed"}, "actions": [{"type": "set_status", "target": "trigger", "statusId": DONE}]}
    bad({**base, "trigger": {"type": "nope"}}, ["trigger", "type"])
    bad({**base, "actions": []}, ["actions"])
    bad({**base, "actions": [{"type": "nope"}]}, ["actions", 0, "type"])
    bad({**base, "actions": [{"type": "set_status", "target": "trigger", "statusId": 999}]}, ["actions", 0, "statusId"])
    bad({**base, "actions": [{"type": "set_status", "target": "task", "statusId": DONE}]}, ["actions", 0, "taskId"])
    bad({**base, "trigger": {"type": "status_changed", "toStatusId": DONE, "toCategory": "done"}}, ["trigger", "toCategory"])
    bad({**base, "conditions": {"priorities": ["meh"]}}, ["conditions", "priorities"])
    bad({**base, "actions": [{"type": "add_comment", "target": "trigger", "body": "  "}]}, ["actions", 0, "body"])
    bad({**base, "scope": "task", "taskId": x["id"]}, ["trigger", "taskId"])
    bad({**base, "scope": "task", "taskId": x["id"], "trigger": {"type": "task_created", "taskId": x["id"]}}, ["trigger", "type"])
    assert a.request("POST", "/api/automations", {**base, "scope": "task"}).status_code == 400
    assert a.request("POST", "/api/automations", {**base, "scope": "task", "taskId": 9999}).status_code == 404


def test_task_automations_endpoint_lists_own_and_related():
    t, clock, alice, a = setup()
    own, w, other = mk(a, "本"), mk(a, "被監看"), mk(a, "其他")
    r = task_rule(a, own["id"], w["id"], [{"type": "set_status", "target": "task", "taskId": own["id"], "statusId": DONE}], toCategory="done")
    task_rule(a, other["id"], other["id"], [{"type": "add_comment", "target": "trigger", "body": "x"}])
    res = a.get(f"/api/tasks/{own['id']}/automations").json()
    assert [x["id"] for x in res["rules"]] == [r["id"]] and res["related"] == []
    res = a.get(f"/api/tasks/{w['id']}/automations").json()
    assert res["rules"] == [] and [x["id"] for x in res["related"]] == [r["id"]]
    assert a.get("/api/tasks/9999/automations").status_code == 404
    lst = a.get("/api/automations?scope=task").json()
    assert {x["id"] for x in lst} >= {r["id"]}
    assert a.get("/api/automations?scope=bad").status_code == 400


def test_update_delete_and_audit():
    t, clock, alice, a = setup()
    own, w = mk(a, "本"), mk(a, "被監看")
    r = task_rule(a, own["id"], w["id"], [{"type": "set_status", "target": "task", "taskId": own["id"], "statusId": DONE}], toCategory="done")
    res = a.request(
        "PATCH",
        f"/api/automations/{r['id']}",
        {"name": "改名", "actions": [{"type": "set_assignee", "target": "task", "taskId": own["id"], "assigneeId": alice["id"]}]},
    )
    assert res.status_code == 200 and res.json()["name"] == "改名" and res.json()["actions"][0]["type"] == "set_assignee"
    patch(a, w["id"], statusId=DONE)
    assert get(a, own["id"])["assigneeId"] == alice["id"] and get(a, own["id"])["statusId"] == TODO
    assert a.request("DELETE", f"/api/automations/{r['id']}").status_code == 200
    assert a.get(f"/api/automations/{r['id']}").status_code == 404
    assert t.db.scalar("SELECT count(*) FROM automation_runs") == 0  # 執行紀錄隨規則刪除
    summaries = [e["summary"] for e in a.get(f"/api/tasks/{own['id']}/history").json()["items"] if e["entityType"] == "automation"]
    assert summaries == ["刪除了自動化規則『改名』", "修改了自動化規則『改名』", f"建立了自動化規則『{r['name']}』"]
    assert t.db.scalar("SELECT count(*) FROM changes WHERE entity_type = 'automation'") >= 3


# ── 權限 ───────────────────────────────────────────────────


def test_permissions_global_vs_task_rules():
    t, clock, boss, mgr = setup(role="manager")
    member_user = create_test_user(t.db, display_name="成員", role="user")
    member = login_as(t, member_user)
    own, w = mk(member, "成員的任務"), mk(member, "被監看")
    g = {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "add_comment", "target": "trigger", "body": "x"}]}
    # 成員預設可以建立全域規則（只能改自己的；見 test_automation_schedule.py），也可以建立單一任務規則
    assert member.request("POST", "/api/automations", g).status_code == 200
    tr = task_rule(member, own["id"], w["id"], [{"type": "set_status", "target": "task", "taskId": own["id"], "statusId": DONE}])
    gr = rule(mgr, **g)
    assert member.request("PATCH", f"/api/automations/{gr['id']}", {"enabled": False}).status_code == 403
    assert member.request("DELETE", f"/api/automations/{gr['id']}").status_code == 403
    assert member.get(f"/api/automations/{gr['id']}").status_code == 200  # 讀取全員可
    assert member.request("PATCH", f"/api/automations/{tr['id']}", {"enabled": False}).status_code == 200
    # 收回 tasks.edit 後連單一任務規則也不能改
    root = login_as(t, create_test_user(t.db, role="root"))
    root.request("PUT", "/api/admin/permissions", {"changes": [{"role": "user", "capability": "tasks.edit", "allowed": False}]})
    assert member.request("PATCH", f"/api/automations/{tr['id']}", {"enabled": True}).status_code == 403
    assert member.request("POST", "/api/automations", g).status_code == 403  # 全域規則同樣需要 tasks.edit
    # 收回 automations.manage 後不能建全域規則（單一任務規則照常）
    root.request(
        "PUT",
        "/api/admin/permissions",
        {"changes": [{"role": "user", "capability": "tasks.edit", "allowed": True}, {"role": "user", "capability": "automations.manage", "allowed": False}]},
    )
    assert member.request("POST", "/api/automations", g).status_code == 403
    assert member.request("PATCH", f"/api/automations/{tr['id']}", {"enabled": True}).status_code == 200
    # 未登入
    assert client(t).get("/api/automations").status_code == 401


# ── 匯出入 ─────────────────────────────────────────────────


def test_rules_not_exported_and_cleared_on_replace_import():
    t, clock, alice, a = setup()
    own, w = mk(a, "本"), mk(a, "被監看")
    task_rule(a, own["id"], w["id"], [{"type": "add_comment", "target": "task", "taskId": own["id"], "body": "@" + alice["username"] + " 好了"}], toCategory="done")
    rule(a, scope="global", trigger={"type": "task_created"}, actions=[{"type": "add_comment", "target": "trigger", "body": "x"}])
    patch(a, w["id"], statusId=DONE)
    c = a.get(f"/api/tasks/{own['id']}/comments").json()["threads"][0]
    assert c["mentions"] == [alice["id"]]
    doc = dt.export_document(t.db, clock.now())
    assert "automationRules" not in doc
    sys_comments = [x for x in doc["taskComments"] if x["systemLabel"]]
    assert sys_comments and sys_comments[0]["authorUsername"] is None
    assert t.db.scalar("SELECT count(*) FROM automation_rules") == 2
    dt.apply_import(t.db, dt.parse_document(doc), dt.ApplyOptions(mode="replace", confirm=dt.REPLACE_CONFIRM, missing_users="create"), actor_id=alice["id"], now=clock.now(), backup_dir=None)
    assert t.db.scalar("SELECT count(*) FROM automation_rules") == 0
    assert t.db.scalar("SELECT count(*) FROM task_comments WHERE system_label IS NOT NULL") == len(sys_comments)
