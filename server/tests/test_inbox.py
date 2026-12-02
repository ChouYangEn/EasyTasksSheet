"""站內通知中心（docs/design/notifications.md §15）：收件人、偏好分流（站內 / Email）、已讀、保留期限、
到期提醒、權限（只能讀寫自己的通知）、即時流水只給收件人本人。"""

from __future__ import annotations

import json

from server.app import data_transfer as dt
from server.app import notify, notify_inbox
from server.app.features.sync import read_changes

from .helpers import login_as
from .test_notifications import DONE, Env, comment, mk, patch, ts

DAY = 86_400_000


def inbox(api, query: str = "") -> dict:
    res = api.get("/api/inbox" + query)
    assert res.status_code == 200, res.text
    return res.json()


def read(api, **body) -> dict:
    res = api.request("POST", "/api/inbox/read", body)
    assert res.status_code == 200, res.text
    return res.json()


def rows(e: Env, **where) -> list[dict]:
    sql = "SELECT * FROM inbox_notifications"
    if where:
        sql += " WHERE " + " AND ".join(f"{k} = ?" for k in where)
    return [dict(r) for r in e.t.db.all(sql + " ORDER BY id", tuple(where.values()))]


# ── 收件人與事件 ─────────────────────────────────────────


def test_assigned_goes_to_inbox_without_any_email_setup():
    e = Env()
    bob, bapi = e.user("小華")  # 沒有 email、也沒有寄信設定
    alice, aapi = e.user("小明")
    t1 = mk(aapi, "整理實驗數據", assigneeId=bob["id"])
    data = inbox(bapi)
    assert data["unread"] == 1 and data["hasMore"] is False
    item = data["items"][0]
    assert item["event"] == "assigned" and item["taskId"] == t1["id"] and item["taskTitle"] == "整理實驗數據"
    assert item["actorId"] == alice["id"] and item["actorName"] == "小明"
    assert item["line"] == "小明 建立了這個任務並指派給你" and item["readAt"] is None and item["count"] == 1
    assert e.outbox() == []  # 沒有寄信設定：不寫 email 佇列
    # 動作者本人不收；改標題不算指派
    assert inbox(aapi)["unread"] == 0
    me = alice["id"]
    patch(aapi, t1["id"], assigneeId=me)
    patch(aapi, t1["id"], title="新標題")
    assert inbox(aapi)["unread"] == 0
    # 標題取任務目前的標題
    assert inbox(bapi)["items"][0]["taskTitle"] == "新標題"


def test_mentions_comments_and_merge():
    e = Env()
    owner, oapi = e.user("建立者", username="owner2")
    bob, bapi = e.user("負責人", username="bob2")
    carol, capi = e.user("路人", username="carol2")
    t1 = mk(oapi, "討論任務", assigneeId=bob["id"])
    read(bapi, all=True)
    comment(capi, t1["id"], "請 @bob2 看一下")
    # bob 被提及：站內只收 mentioned（不再收 commented）；建立者收 commented；留言者本人不收
    assert [(r["user_id"], r["event"]) for r in rows(e) if r["read_at"] is None] == [
        (bob["id"], "mentioned"),
        (owner["id"], "commented"),
    ]
    b = inbox(bapi)["items"][0]
    assert b["line"] == "路人 在留言中提到你" and b["excerpt"] == "請 @bob2 看一下"
    # 同一任務尚未讀的「新留言」合併成一則（count 累加、新 id 排在最上面）
    first_id = inbox(oapi)["items"][0]["id"]
    comment(capi, t1["id"], "補充")
    comment(bapi, t1["id"], "收到")
    items = inbox(oapi)["items"]
    assert len(items) == 1 and items[0]["count"] == 3 and items[0]["id"] > first_id
    assert items[0]["line"] == "負責人 留言了" and items[0]["excerpt"] == "收到"
    # 讀過之後的新留言另起一則
    read(oapi, ids=[items[0]["id"]])
    comment(capi, t1["id"], "再一則")
    items = inbox(oapi)["items"]
    assert [i["count"] for i in items] == [1, 3] and inbox(oapi)["unread"] == 1


def test_completed_is_opt_in_and_rule_action_defaults_to_inbox():
    e = Env()
    creator, capi = e.user("建立者")
    bob, bapi = e.user("負責人")
    t1 = mk(capi, "報告", assigneeId=bob["id"])
    patch(bapi, t1["id"], statusId=DONE)
    assert [r["event"] for r in rows(e)] == ["assigned"]  # 完成預設關
    res = capi.request("PATCH", "/api/notifications/prefs", {"inboxEvents": {"completed": True}})
    assert res.status_code == 200 and res.json()["inboxEvents"]["completed"] is True
    patch(bapi, t1["id"], statusId=1)
    patch(bapi, t1["id"], statusId=DONE)
    assert [r["user_id"] for r in rows(e, event="completed")] == [creator["id"]]
    # 自動化「通知成員」：沒有指定 channels → 只有站內；觸發者本人也會收到
    res = e.root.request(
        "POST",
        "/api/automations",
        {
            "name": "完成時通知",
            "scope": "global",
            "trigger": {"type": "status_changed", "toCategory": "done"},
            "actions": [{"type": "notify_users", "to": ["assignee"], "message": "{task} 已完成"}],
        },
    )
    assert res.status_code == 200, res.text
    rule = res.json()
    assert rule["actions"][0]["channels"] == ["inbox"]
    bad = e.root.request(
        "POST",
        "/api/automations",
        {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "notify_users", "to": ["assignee"], "channels": []}]},
    )
    assert bad.status_code == 400 and bad.json()["error"]["details"][0]["path"] == ["actions", 0, "channels"]
    patch(bapi, t1["id"], statusId=1)
    patch(bapi, t1["id"], statusId=DONE)
    r = rows(e, event="rule")
    assert [x["user_id"] for x in r] == [bob["id"]] and r[0]["line"] == "自動化「完成時通知」：報告 已完成"
    runs = e.root.get(f"/api/automations/{rule['id']}/runs").json()
    assert runs[0]["status"] == "success" and "站內通知 負責人" in runs[0]["message"]
    assert e.outbox() == []


def test_rule_action_email_channel_reports_missing_smtp_and_legacy_rules_use_both():
    e = Env()
    bob, bapi = e.user("負責人", "bob@lab.example")
    res = e.root.request(
        "POST",
        "/api/automations",
        {
            "name": "只寄信",
            "scope": "global",
            "trigger": {"type": "task_created"},
            "actions": [{"type": "notify_users", "to": ["assignee"], "channels": ["email"]}],
        },
    )
    assert res.status_code == 200, res.text
    rule = res.json()
    mk(bapi, "一", assigneeId=bob["id"])
    runs = e.root.get(f"/api/automations/{rule['id']}/runs").json()
    assert "尚未設定寄信" in runs[0]["message"]
    assert rows(e, event="rule") == []
    # 第一期建立、沒有 channels 欄位的舊規則：站內與 Email 都送
    cfg = json.loads(e.t.db.one("SELECT actions FROM automation_rules WHERE id = ?", (rule["id"],))["actions"])
    cfg[0].pop("channels")
    e.t.db.execute("UPDATE automation_rules SET actions = ? WHERE id = ?", (json.dumps(cfg), rule["id"]))
    e.configure_email()
    mk(bapi, "二", assigneeId=bob["id"])
    assert [r["user_id"] for r in rows(e, event="rule")] == [bob["id"]]
    assert [r["user_id"] for r in e.outbox(event="rule")] == [bob["id"]]


# ── 偏好分流 ─────────────────────────────────────────────


def test_prefs_route_each_event_to_inbox_and_or_email():
    e = Env()
    e.configure_email()
    bob, bapi = e.user("小華", "bob@lab.example")
    _, aapi = e.user("小明")
    # 預設：站內與 Email 都收
    mk(aapi, "預設", assigneeId=bob["id"])
    assert len(rows(e, user_id=bob["id"])) == 1 and len(e.outbox(user_id=bob["id"])) == 1
    # 只要 Email：關掉站內的「指派」
    res = bapi.request("PATCH", "/api/notifications/prefs", {"inboxEvents": {"assigned": False}})
    assert res.status_code == 200
    row = e.t.db.one("SELECT events, inbox_events FROM notification_prefs WHERE user_id = ?", (bob["id"],))
    assert json.loads(row["inbox_events"]) == {"assigned": False} and json.loads(row["events"]) == {}
    mk(aapi, "只寄信", assigneeId=bob["id"])
    assert len(rows(e, user_id=bob["id"])) == 1 and len(e.outbox(user_id=bob["id"])) == 2
    # 只要站內：Email 關掉、站內打開
    bapi.request("PATCH", "/api/notifications/prefs", {"inboxEvents": {"assigned": True}, "events": {"assigned": False}})
    mk(aapi, "只站內", assigneeId=bob["id"])
    assert len(rows(e, user_id=bob["id"])) == 2 and len(e.outbox(user_id=bob["id"])) == 2
    # Email 整個關閉不影響站內
    bapi.request("PATCH", "/api/notifications/prefs", {"emailMode": "off", "events": {"assigned": True}})
    mk(aapi, "寄信關閉", assigneeId=bob["id"])
    assert len(rows(e, user_id=bob["id"])) == 3 and len(e.outbox(user_id=bob["id"])) == 2
    assert bapi.request("PATCH", "/api/notifications/prefs", {"inboxEvents": {"nope": True}}).status_code == 400


def test_filter_recipients_inbox_channel_rules():
    users = {1: {"id": 1, "email": None, "is_active": 1}, 2: {"id": 2, "email": None, "is_active": 0}, 3: {"id": 3, "email": "x@y.tw", "is_active": 1}}
    prefs = {3: notify.Prefs("off", {}, 9, None, {"mentioned": False})}
    f = notify.filter_recipients
    # 站內不需要 email、不看 Email 的 off；停用帳號與動作者照樣排除
    assert f("assigned", [1, 2, 3], actor_id=None, users=users, prefs=prefs, channel="inbox") == [1, 3]
    assert f("assigned", [1, 2, 3], actor_id=1, users=users, prefs=prefs, channel="inbox") == [3]
    assert f("mentioned", [1, 3], actor_id=None, users=users, prefs=prefs, channel="inbox") == [1]
    assert f("assigned", [1, 2, 3], actor_id=None, users=users, prefs=prefs, channel="email") == []
    # 非內建事件（自動化規則）不受逐項開關影響
    assert f("rule", [3], actor_id=3, users=users, prefs=prefs, channel="inbox", exclude_actor=False) == [3]


def test_inactive_member_and_batch_import_get_nothing(monkeypatch):
    e = Env()
    bob, _ = e.user("小華", username="bobinbox")
    _, aapi = e.user("小明")
    e.t.db.execute("UPDATE users SET is_active = 0 WHERE id = ?", (bob["id"],))
    mk(aapi, "給停用的人", assigneeId=bob["id"])
    assert rows(e) == []
    # 匯入（含指派）不經過任務 API，不發通知
    src = Env()
    sb, sapi = src.user("小華", username="bobimp2")
    mk(sapi, "匯入的任務", assigneeId=sb["id"])
    doc = dt.export_document(src.t.db, src.clock.now())
    dt.apply_import(
        e.t.db,
        dt.parse_document(doc),
        dt.ApplyOptions(mode="merge", missing_users="create"),
        actor_id=e.root_user["id"],
        now=e.clock.now(),
        backup_dir=None,
    )
    assert rows(e) == []
    assert "inbox" not in json.dumps(list(doc.keys()))
    # 總開關關閉：什麼都不寫
    e.t.db.execute("UPDATE users SET is_active = 1 WHERE id = ?", (bob["id"],))
    monkeypatch.setattr(notify.RUNTIME, "enabled", False)
    mk(aapi, "總開關關閉", assigneeId=bob["id"])
    assert rows(e) == []


def test_failure_does_not_break_main_operation(monkeypatch):
    e = Env()
    bob, _ = e.user("小華")
    _, aapi = e.user("小明")

    def boom(*a, **k):
        raise RuntimeError("故意失敗")

    monkeypatch.setattr(notify_inbox, "add", boom)
    t1 = mk(aapi, "照常建立", assigneeId=bob["id"])
    assert e.t.db.one("SELECT title FROM tasks WHERE id = ?", (t1["id"],))["title"] == "照常建立"
    assert rows(e) == []


# ── 已讀、分頁、權限 ─────────────────────────────────────


def test_read_by_id_task_and_all_and_pagination():
    e = Env()
    bob, bapi = e.user("小華")
    _, aapi = e.user("小明")
    tasks = [mk(aapi, f"任務 {i}", assigneeId=bob["id"]) for i in range(5)]
    page = inbox(bapi, "?limit=2")
    assert [i["taskTitle"] for i in page["items"]] == ["任務 4", "任務 3"] and page["hasMore"] is True
    assert page["unread"] == 5 and page["latestId"] == page["items"][0]["id"]
    more = inbox(bapi, f"?limit=2&before={page['items'][-1]['id']}")
    assert [i["taskTitle"] for i in more["items"]] == ["任務 2", "任務 1"]
    newer = inbox(bapi, f"?after={more['items'][0]['id']}")
    assert [i["taskTitle"] for i in newer["items"]] == ["任務 4", "任務 3"]
    r = read(bapi, ids=[page["items"][0]["id"]])
    assert r == {"updated": 1, "unread": 4, "latestId": page["latestId"]}
    assert read(bapi, taskId=tasks[0]["id"])["unread"] == 3
    assert [i["taskTitle"] for i in inbox(bapi, "?unread=1")["items"]] == ["任務 3", "任務 2", "任務 1"]
    assert read(bapi, all=True) == {"updated": 3, "unread": 0, "latestId": page["latestId"]}
    assert bapi.get("/api/inbox/summary").json() == {"unread": 0, "latestId": page["latestId"]}
    # 格式錯誤
    assert bapi.request("POST", "/api/inbox/read", {}).status_code == 400
    assert bapi.request("POST", "/api/inbox/read", {"ids": ["x"]}).status_code == 400
    assert bapi.get("/api/inbox?limit=0").status_code == 400
    assert bapi.get("/api/inbox?before=abc").status_code == 400


def test_only_own_notifications_are_readable_and_markable():
    e = Env()
    bob, bapi = e.user("小華")
    carol, capi = e.user("小美")
    _, aapi = e.user("小明")
    mk(aapi, "給小華", assigneeId=bob["id"])
    bob_item = inbox(bapi)["items"][0]
    # 別人看不到、也標不了
    assert inbox(capi)["items"] == [] and inbox(capi)["unread"] == 0
    assert read(capi, ids=[bob_item["id"]])["updated"] == 0
    assert read(capi, all=True)["updated"] == 0
    assert inbox(bapi)["unread"] == 1
    # 管理員也一樣只能看自己的（沒有讀別人通知的 API）
    assert inbox(e.root)["items"] == []
    # 未登入
    from .helpers import Client

    assert Client(e.t).get("/api/inbox").status_code == 401
    # 唯讀成員（收回協作權限）也能標自己的已讀
    e.t.db.execute("UPDATE users SET role = 'user' WHERE id = ?", (bob["id"],))
    assert read(bapi, ids=[bob_item["id"]])["unread"] == 0


def test_change_feed_only_shows_notification_changes_to_recipient():
    e = Env()
    bob, _ = e.user("小華")
    carol, _ = e.user("小美")
    _, aapi = e.user("小明")
    mk(aapi, "給小華", assigneeId=bob["id"])
    for_bob = read_changes(e.t.db, 0, bob["id"])
    for_carol = read_changes(e.t.db, 0, carol["id"])
    notes = [c for c in for_bob["changes"] if c["entityType"] == "notification"]
    assert [c["entityId"] for c in notes] == [bob["id"]]
    assert not [c for c in for_carol["changes"] if c["entityType"] == "notification"]
    assert for_bob["latestId"] == for_carol["latestId"]
    # /api/changes 也一樣
    res = e.root.get("/api/changes?since=0").json()
    assert not [c for c in res["changes"] if c["entityType"] == "notification"]


def test_deleted_task_hides_notifications_until_restored():
    e = Env()
    bob, bapi = e.user("小華")
    _, aapi = e.user("小明")
    t1 = mk(aapi, "會被刪除", assigneeId=bob["id"])
    mk(aapi, "留著", assigneeId=bob["id"])
    assert inbox(bapi)["unread"] == 2
    assert aapi.request("DELETE", f"/api/tasks/{t1['id']}").status_code in (200, 204)
    data = inbox(bapi)
    assert data["unread"] == 1 and [i["taskTitle"] for i in data["items"]] == ["留著"]
    assert aapi.request("POST", f"/api/tasks/{t1['id']}/restore").status_code == 200
    assert inbox(bapi)["unread"] == 2


# ── 保留期限與到期提醒 ───────────────────────────────────


def test_prune_read_after_90_days_unread_after_365():
    e = Env()
    bob, bapi = e.user("小華")
    _, aapi = e.user("小明")
    mk(aapi, "舊的已讀", assigneeId=bob["id"])
    mk(aapi, "舊的未讀", assigneeId=bob["id"])
    first = inbox(bapi)["items"][-1]
    read(bapi, ids=[first["id"]])
    e.clock.advance(89 * DAY)
    with e.t.db.tx() as conn:
        assert notify_inbox.prune(conn, e.clock.now()) == 0
    e.clock.advance(2 * DAY)
    assert e.disp.prune() == 1
    bapi = login_as(e.t, bob)  # 時間跳太久，session 已過期
    assert [i["taskTitle"] for i in inbox(bapi)["items"]] == ["舊的未讀"]
    e.clock.advance(275 * DAY)
    assert e.disp.prune() == 1
    assert rows(e) == []


def test_due_reminders_once_a_day_and_superseded():
    e = Env(start=ts(2026, 1, 5, 8, 0))
    bob, bapi = e.user("小華")
    _, aapi = e.user("小明")
    mk(aapi, "今天到期", assigneeId=bob["id"], dueDate="2026-01-05")
    mk(aapi, "逾期", assigneeId=bob["id"], dueDate="2026-01-02")
    mk(aapi, "還沒到", assigneeId=bob["id"], dueDate="2026-01-09")
    t4 = mk(aapi, "已完成", assigneeId=bob["id"], dueDate="2026-01-01")
    patch(aapi, t4["id"], statusId=DONE)
    read(bapi, all=True)
    assert e.disp.inbox_due() == 0  # 還沒到 9 點
    e.clock.advance(61 * 60_000)
    assert e.disp.inbox_due() == 2
    bapi = login_as(e.t, bob)
    due = {i["taskTitle"]: i["line"] for i in inbox(bapi, "?unread=1")["items"]}
    assert due == {"今天到期": "今天到期", "逾期": "已逾期 3 天（到期日 2026-01-02）"}
    assert e.disp.inbox_due() == 0  # 同一天只產生一次
    # 隔天：沒讀的舊提醒被取代（不會疊兩則）
    e.clock.advance(DAY)
    assert e.disp.inbox_due() == 2
    bapi = login_as(e.t, bob)
    assert inbox(bapi)["unread"] == 2 and len(rows(e, event="due")) == 2
    # 個人關掉站內的到期提醒
    bapi.request("PATCH", "/api/notifications/prefs", {"inboxEvents": {"due": False}})
    e.clock.advance(DAY)
    assert e.disp.inbox_due() == 0
    # tick 也會產生（不需要寄信設定）
    bapi = login_as(e.t, bob)
    bapi.request("PATCH", "/api/notifications/prefs", {"inboxEvents": {"due": True}, "digestHour": 7})
    e.clock.advance(DAY)
    e.disp.tick()
    assert len(rows(e, event="due")) == 2 and notify_inbox.unread_count(e.t.db.conn, bob["id"]) == 2


def test_due_line():
    assert notify_inbox.due_line("2026-01-05", "2026-01-05") == "今天到期"
    assert notify_inbox.due_line("2026-01-04", "2026-01-05") == "已逾期 1 天（到期日 2026-01-04）"
    assert notify_inbox.due_line("bad", "2026-01-05") == "已逾期（到期日 bad）"


def test_rule_notifications_are_capped_per_hour():
    """全域規則全員都能建：自動化的站內通知每人每小時最多 RULE_HOURLY_CAP 則"""
    e = Env()
    bob, _ = e.user("小華")
    _, aapi = e.user("小明")
    t1 = mk(aapi, "被規則洗版的任務")
    cap = notify_inbox.RULE_HOURLY_CAP

    def fire() -> list[int]:
        with e.t.db.tx() as conn:
            return notify.deliver(
                conn,
                event="rule",
                task_id=t1["id"],
                candidates=[bob["id"]],
                actor_id=None,
                actor_name="自動化「洗版」",
                line="洗版",
                subject="洗版",
                now=e.clock.now(),
                exclude_actor=False,
                channels=["inbox"],
            ).inbox

    for _ in range(cap):
        assert fire() == [bob["id"]]
    assert fire() == []
    assert len(rows(e, event="rule")) == cap
    # 一小時後恢復；其他事件不受影響
    e.clock.advance(61 * 60_000)
    assert fire() == [bob["id"]]
