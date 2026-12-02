"""通知串聯第一期（docs/design/notifications.md）：收件人規則、偏好、合併與限流、outbox 重試、加密、SSRF、
兩種自動化動作。全部用假的發送器 / 假 SMTP / 假 HTTP，不連外。"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import smtplib
from datetime import datetime, timedelta, timezone

import pytest

from server.app import notify, notify_secrets
from server.app import data_transfer as dt
from server.app.notify_dispatch import (
    CHANNEL_SPACING_MS,
    FAIL_PAUSE_MS,
    PAUSE_UNTIL_RETESTED,
    RETRY_DELAYS_MS,
    Dispatcher,
    DispatchSettings,
)
from server.app.notify_send import SendError, Senders, SmtpConfig, check_channel_url, send_email, build_email
from server.app.link_preview import Target

from .helpers import MIN, FakeClock, TestApp, create_test_user, login_as

TZ8 = timezone(timedelta(hours=8))
HOUR = 60 * MIN
DONE = 4
BASE = "https://lab.example/easytasks"


def ts(y, m, d, h, mi=0) -> int:
    return int(datetime(y, m, d, h, mi, tzinfo=TZ8).timestamp() * 1000)


class FakeSenders(Senders):
    """記錄送出的內容；errors 依序丟出（None = 成功）"""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.emails: list = []
        self.posts: list = []
        self.errors: list = []

    def _next_error(self):
        if self.errors:
            e = self.errors.pop(0)
            if e is not None:
                raise e

    def send_email(self, cfg, msg):
        self._next_error()
        self.emails.append((cfg, msg))

    def post_json(self, kind, url, body, headers=None):
        self._next_error()
        self.posts.append((kind, url, json.loads(body), headers or {}))
        return 200


class Env:
    def __init__(self, start: int | None = None, daily_cap: int = 300):
        self.clock = FakeClock(start if start is not None else ts(2026, 1, 5, 7, 0))
        self.t = TestApp(now=self.clock.now)
        self.fake = FakeSenders()
        self.t.app.state.notify_senders = self.fake
        self.root_user = create_test_user(self.t.db, role="root", display_name="管理員", email="root@lab.example")
        self.root = login_as(self.t, self.root_user)
        self.settings = DispatchSettings(daily_cap=daily_cap, tz="Asia/Taipei", base=lambda: BASE)
        self.t.app.state.notify_dispatch_settings = self.settings
        self.disp = Dispatcher(self.t.db, self.clock.now, lambda: self.fake, self.settings)

    def user(self, name: str, email: str | None = None, role: str = "user", **kw):
        u = create_test_user(self.t.db, role=role, display_name=name, email=email, **kw)
        return u, login_as(self.t, u)

    def configure_email(self, **over):
        body = {
            "host": "smtp.gmail.com",
            "port": 587,
            "security": "starttls",
            "username": "lab.notify@gmail.com",
            "password": "abcd efgh ijkl mnop",
            "fromName": "EasyTasks 通知",
            **over,
        }
        res = self.root.request("PUT", "/api/admin/integrations/email", body)
        assert res.status_code == 200, res.text
        return res.json()

    def add_channel(self, kind="discord", url="https://discord.com/api/webhooks/1/abcdEFGH", **over):
        res = self.root.request("POST", "/api/admin/integrations/channels", {"kind": kind, "name": f"{kind} 頻道", "url": url, **over})
        assert res.status_code == 201, res.text
        return res.json()

    def outbox(self, **where):
        sql = "SELECT * FROM notify_outbox"
        if where:
            sql += " WHERE " + " AND ".join(f"{k} = ?" for k in where)
        return [dict(r) for r in self.t.db.all(sql + " ORDER BY id", tuple(where.values()))]

    def tick_after(self, ms: int = 0):
        self.clock.advance(ms)
        self.disp.tick()


def mk(api, title: str, **extra) -> dict:
    res = api.request("POST", "/api/tasks", {"title": title, **extra})
    assert res.status_code == 201, res.text
    return res.json()


def patch(api, tid: int, **fields) -> dict:
    res = api.request("PATCH", f"/api/tasks/{tid}", fields)
    assert res.status_code == 200, res.text
    return res.json()


def comment(api, tid: int, body: str, **extra) -> dict:
    res = api.request("POST", f"/api/tasks/{tid}/comments", {"body": body, **extra})
    assert res.status_code == 201, res.text
    return res.json()


# ── 收件人規則（純函式）─────────────────────────────────


def _u(uid, email="a@x.tw", active=1):
    return {"id": uid, "email": email, "is_active": active}


def test_filter_recipients_rules():
    users = {1: _u(1), 2: _u(2), 3: _u(3, active=0), 4: _u(4, email=None), 5: _u(5), 6: _u(6), 7: _u(7)}
    prefs = {
        5: notify.Prefs("off"),
        6: notify.Prefs("instant", {"assigned": False}),
        7: notify.Prefs("digest"),
    }
    f = notify.filter_recipients
    # 1. 動作者本人排除；2. 停用、沒 email、off、關掉該事件排除；digest 模式仍算收件人（之後併入摘要）
    assert f("assigned", [1, 2, 3, 4, 5, 6, 7, None], actor_id=1, users=users, prefs=prefs) == [2, 7]
    # 去重、保持順序
    assert f("commented", [2, 2, 1, 2], actor_id=None, users=users, prefs=prefs) == [2, 1]
    # 3. exclude（同一則留言已收提及的人不再收新留言）
    assert f("commented", [1, 2], actor_id=None, users=users, prefs=prefs, exclude=[2]) == [1]
    # 自動化規則的通知不排除觸發者
    assert f("rule", [1], actor_id=1, users=users, prefs=prefs, exclude_actor=False) == [1]
    # 未知的使用者略過；completed 預設關閉
    assert f("assigned", [99], actor_id=None, users=users, prefs=prefs) == []
    assert f("completed", [1], actor_id=None, users=users, prefs=prefs) == []
    assert f("completed", [6], actor_id=None, users=users, prefs={6: notify.Prefs("instant", {"completed": True})}) == [6]


def test_normalize_email():
    assert notify.normalize_email("  Alice@Lab.Example ") == "alice@lab.example"
    assert notify.normalize_email("") is None and notify.normalize_email(None) is None
    for bad in ("nope", "a@b", "a b@c.d", "x" * 250 + "@a.tw"):
        with pytest.raises(ValueError):
            notify.normalize_email(bad)


# ── 偏好 API ─────────────────────────────────────────────


def test_prefs_defaults_and_update():
    e = Env()
    _, api = e.user("小明")
    p = api.get("/api/notifications/prefs").json()
    assert p == {
        "email": None,
        "emailMode": "instant",
        "events": {"assigned": True, "mentioned": True, "commented": True, "completed": False, "due": True},
        "inboxEvents": {"assigned": True, "mentioned": True, "commented": True, "completed": False, "due": True},
        "digestHour": 9,
        "emailConfigured": False,
        "enabled": True,
    }
    bad = api.request("PATCH", "/api/notifications/prefs", {"email": "not-an-email"})
    assert bad.status_code == 400 and bad.json()["error"]["details"]["field"] == "email"
    assert api.request("PATCH", "/api/notifications/prefs", {"events": {"nope": True}}).status_code == 400
    res = api.request(
        "PATCH",
        "/api/notifications/prefs",
        {"email": " Ming@Lab.Example ", "emailMode": "digest", "events": {"commented": False, "completed": True}, "digestHour": 8},
    )
    assert res.status_code == 200, res.text
    p = res.json()
    assert p["email"] == "ming@lab.example" and p["emailMode"] == "digest" and p["digestHour"] == 8
    assert p["events"]["commented"] is False and p["events"]["completed"] is True and p["events"]["assigned"] is True
    # 只存與預設不同的鍵
    row = e.t.db.one("SELECT events FROM notification_prefs")
    assert json.loads(row["events"]) == {"commented": False, "completed": True}
    # 改 email 留稽核；email 不出現在全員可見的成員清單
    audit = e.t.db.one("SELECT summary FROM audit_log WHERE entity_type = 'user' ORDER BY id DESC LIMIT 1")
    assert "Email" in audit["summary"]
    assert all("email" not in u for u in api.get("/api/users").json())
    assert api.get("/api/profile").json()["email"] == "ming@lab.example"


def test_admin_can_set_member_email():
    e = Env()
    res = e.root.request("POST", "/api/admin/users", {"username": "newbie2", "displayName": "新人", "email": "New@Lab.Example"})
    assert res.status_code == 201, res.text
    u = res.json()["user"]
    assert u["email"] == "new@lab.example"
    res = e.root.request("PATCH", f"/api/admin/users/{u['id']}", {"email": "bad"})
    assert res.status_code == 400
    res = e.root.request("PATCH", f"/api/admin/users/{u['id']}", {"email": ""})
    assert res.status_code == 200 and res.json()["email"] is None


# ── 內建事件 → outbox ────────────────────────────────────


def test_assigned_enqueues_only_when_email_configured():
    e = Env()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    mk(alice, "沒設定寄信", assigneeId=bob["id"])
    assert e.outbox() == []  # 寄信尚未設定：不寫佇列
    e.configure_email()
    t1 = mk(alice, "整理實驗數據", assigneeId=bob["id"])
    rows = e.outbox()
    assert len(rows) == 1
    r = rows[0]
    assert r["event"] == "assigned" and r["user_id"] == bob["id"] and r["status"] == "pending"
    assert r["group_key"] == f"u{bob['id']}:t{t1['id']}" and r["not_before"] == e.clock.now() + 120_000
    p = json.loads(r["payload"])
    assert p["subject"] == "[EasyTasks] 小明把「整理實驗數據」指派給你" and "建立了這個任務並指派給你" in p["line"]
    # 自己指派給自己不通知；改成同一人不重複
    me = e.t.db.one("SELECT id FROM users WHERE display_name = '小明'")["id"]
    patch(alice, t1["id"], assigneeId=me)
    patch(alice, t1["id"], title="改標題")
    assert len(e.outbox()) == 1
    patch(alice, t1["id"], assigneeId=bob["id"])
    assert len(e.outbox()) == 2


def test_completed_is_opt_in_and_notifies_creator_and_assignee():
    e = Env()
    e.configure_email()
    creator, capi = e.user("建立者", "c@lab.example")
    bob, bapi = e.user("負責人", "b@lab.example")
    t1 = mk(capi, "報告", assigneeId=bob["id"])
    patch(bapi, t1["id"], statusId=DONE)
    assert [r["event"] for r in e.outbox()] == ["assigned"]  # completed 預設關閉
    capi.request("PATCH", "/api/notifications/prefs", {"events": {"completed": True}})
    patch(bapi, t1["id"], statusId=1)
    patch(bapi, t1["id"], statusId=DONE)
    done = e.outbox(event="completed")
    assert [r["user_id"] for r in done] == [creator["id"]]  # 負責人是動作者本人：排除
    assert "從「待辦」改為「完成」" in json.loads(done[0]["payload"])["line"]


def test_comments_mentioned_and_commented():
    e = Env()
    e.configure_email()
    owner, oapi = e.user("建立者", "o@lab.example", username="owner1")
    bob, bapi = e.user("負責人", "b@lab.example", username="bob1")
    carol, capi = e.user("路人", "c@lab.example", username="carol1")
    t1 = mk(oapi, "討論任務", assigneeId=bob["id"])
    e.t.db.execute("DELETE FROM notify_outbox")
    root = comment(capi, t1["id"], "請 @bob1 看一下")
    rows = e.outbox()
    by_user = {r["user_id"]: r["event"] for r in rows}
    # bob 被提及只收 mentioned；建立者收 commented；留言者本人不收
    assert by_user == {bob["id"]: "mentioned", owner["id"]: "commented"}
    assert json.loads(rows[0]["payload"])["excerpt"] == "請 @bob1 看一下"
    e.t.db.execute("DELETE FROM notify_outbox")
    # 回覆：同討論串的參與者（carol）也會收到
    reply = comment(bapi, t1["id"], "好", parentId=root["id"])
    assert {r["user_id"] for r in e.outbox()} == {owner["id"], carol["id"]}
    e.t.db.execute("DELETE FROM notify_outbox")
    # 編輯：只通知新增的 @
    res = bapi.request("PATCH", f"/api/tasks/{t1['id']}/comments/{reply['id']}", {"body": "好 @carol1 @owner1"})
    assert res.status_code == 200
    assert {(r["user_id"], r["event"]) for r in e.outbox()} == {(carol["id"], "mentioned"), (owner["id"], "mentioned")}
    e.t.db.execute("DELETE FROM notify_outbox")
    bapi.request("PATCH", f"/api/tasks/{t1['id']}/comments/{reply['id']}", {"body": "好 @carol1 @owner1 補充"})
    assert e.outbox() == []


def test_notification_failure_does_not_break_main_operation(monkeypatch):
    e = Env()
    e.configure_email()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")

    def boom(*a, **k):
        raise RuntimeError("故意失敗")

    monkeypatch.setattr(notify, "enqueue_users", boom)
    t1 = mk(alice, "照常建立", assigneeId=bob["id"])
    assert e.t.db.one("SELECT title FROM tasks WHERE id = ?", (t1["id"],))["title"] == "照常建立"
    assert e.outbox() == []
    # 主操作失敗（驗證錯誤）時也不會留下通知
    monkeypatch.undo()
    res = alice.request("PATCH", f"/api/tasks/{t1['id']}", {"assigneeId": 999999})
    assert res.status_code >= 400 and e.outbox() == []


def test_batch_sources_do_not_notify():
    """JSON 匯入（含指派）不經過任務 API，不發通知；成員 email 只補空值"""
    src = Env()
    sb, sapi = src.user("小華", "old@x.tw", username="bobimp")
    sc, _ = src.user("小美", "carol@x.tw", username="carolimp")
    mk(sapi, "匯入的任務", assigneeId=sb["id"])
    mk(sapi, "匯入的任務二", assigneeId=sc["id"])
    doc = dt.export_document(src.t.db, src.clock.now())
    assert {u["username"]: u["email"] for u in doc["users"]}["carolimp"] == "carol@x.tw"
    e = Env()
    e.configure_email()
    e.user("小華", "bob@lab.example", username="bobimp")
    dt.apply_import(
        e.t.db,
        dt.parse_document(doc),
        dt.ApplyOptions(mode="merge", missing_users="create"),
        actor_id=e.root_user["id"],
        now=e.clock.now(),
        backup_dir=None,
    )
    assert e.t.db.scalar("SELECT count(*) FROM tasks WHERE title LIKE '匯入的任務%'") == 2
    assert e.outbox() == []
    emails = {r["username"]: r["email"] for r in e.t.db.all("SELECT username, email FROM users")}
    assert emails["bobimp"] == "bob@lab.example" and emails["carolimp"] == "carol@x.tw"


def test_disabled_runtime_writes_nothing(monkeypatch):
    e = Env()
    e.configure_email()
    monkeypatch.setattr(notify.RUNTIME, "enabled", False)
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    mk(alice, "總開關關閉", assigneeId=bob["id"])
    assert e.outbox() == []


# ── 發送迴圈：合併、重試、限流 ───────────────────────────


def test_coalesce_two_changes_into_one_email():
    e = Env()
    e.configure_email()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example", username="ming")
    t1 = mk(alice, "整理實驗數據", assigneeId=bob["id"])
    e.tick_after(60_000)  # 合併等待期 120 秒未到
    assert e.fake.emails == []
    e.clock.advance(30_000)
    comment(alice, t1["id"], "資料在共用資料夾")
    e.tick_after(30_000)  # 第一筆到期：同組（含尚未到期的第二筆）一起寄
    assert len(e.fake.emails) == 1
    cfg, msg = e.fake.emails[0]
    assert msg["To"] == "bob@lab.example"
    assert msg["Subject"] == "[EasyTasks]「整理實驗數據」有 2 項更新"
    assert msg["Auto-Submitted"] == "auto-generated" and msg["References"] == f"<task-{t1['id']}@easytasks>"
    text = msg.get_body(("plain",)).get_content()
    assert "小明 建立了這個任務並指派給你" in text and "小明 留言了" in text
    assert "資料在共用資料夾" not in text  # 預設不附留言內文
    assert "負責人：小華" in text and f"{BASE}/tasks/list?task={t1['id']}" in text and "校內網路" in text
    assert cfg.password == "abcdefghijklmnop"  # Gmail 應用程式密碼去掉空白後加密保存
    assert {r["status"] for r in e.outbox()} == {"sent"}
    assert len({r["batch_id"] for r in e.outbox()}) == 1
    # 開啟「附上留言內文」
    assert e.root.request("PUT", "/api/admin/integrations/settings", {"includeCommentBody": True}).status_code == 200
    comment(alice, t1["id"], "第二則內文")
    e.tick_after(121_000)
    assert "第二則內文" in e.fake.emails[-1][1].get_body(("plain",)).get_content()


def test_retry_schedule_then_failed():
    e = Env()
    e.configure_email()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    mk(alice, "重試", assigneeId=bob["id"])
    e.fake.errors = [SendError("連線逾時", "retry")] * 5
    e.tick_after(121_000)
    r = e.outbox()[0]
    assert r["status"] == "pending" and r["attempts"] == 1 and r["next_attempt_at"] == e.clock.now() + RETRY_DELAYS_MS[0]
    for i in range(1, 5):
        e.tick_after(RETRY_DELAYS_MS[i - 1])
    r = e.outbox()[0]
    assert r["status"] == "failed" and r["attempts"] == 5 and r["last_error"] == "連線逾時"
    assert e.fake.emails == []
    # 手動重送（時鐘已過了好幾小時：重新登入）
    e.root = login_as(e.t, e.root_user)
    res = e.root.request("POST", f"/api/admin/integrations/outbox/{r['id']}/retry", {})
    assert res.status_code == 200, res.text
    e.clock.advance(FAIL_PAUSE_MS)  # 連續失敗 5 次的暫停已過
    e.disp.tick()
    assert len(e.fake.emails) == 1 and e.outbox()[0]["status"] == "sent"


def test_auth_failure_pauses_until_retested_and_429_waits():
    e = Env()
    e.configure_email()
    ch = e.add_channel()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    mk(alice, "認證失敗", assigneeId=bob["id"])
    e.fake.errors = [SendError("SMTP 帳號或密碼錯誤", "auth")]
    e.tick_after(121_000)
    assert e.outbox()[0]["status"] == "failed"
    email_ch = e.t.db.one("SELECT * FROM notify_channels WHERE kind = 'email'")
    assert email_ch["paused_until"] == PAUSE_UNTIL_RETESTED
    info = e.root.get("/api/admin/integrations").json()
    assert info["email"]["paused"] is True and "密碼錯誤" in info["email"]["lastError"]
    # 暫停中的管道不送新的通知
    mk(alice, "暫停中", assigneeId=bob["id"])
    e.tick_after(121_000)
    assert e.outbox()[-1]["status"] == "pending" and e.fake.emails == []
    # 重新測試成功 → 解除暫停
    res = e.root.request("POST", "/api/admin/integrations/email/test", {"to": "root@lab.example"})
    assert res.json()["ok"] is True
    e.disp.tick()
    assert e.outbox(event="assigned")[-1]["status"] == "sent"
    # webhook 429：依 Retry-After 等待，不算失敗次數
    rule = e.root.request(
        "POST",
        "/api/automations",
        {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "post_to_channel", "channelId": ch["id"]}]},
    )
    assert rule.status_code == 200, rule.text
    mk(alice, "限速")
    e.fake.errors = [SendError("限速", "rate", 30)]
    e.tick_after(121_000)
    r = e.outbox(channel_id=ch["id"])[-1]
    assert r["status"] == "pending" and r["attempts"] == 0 and r["next_attempt_at"] == e.clock.now() + 30_000
    e.tick_after(30_000)
    assert e.outbox(channel_id=ch["id"])[-1]["status"] == "sent" and len(e.fake.posts) == 1


def test_consecutive_failures_pause_channel_for_an_hour():
    e = Env()
    e.configure_email()
    _, alice = e.user("小明", "alice@lab.example")
    users = [e.user(f"成員{i}", f"m{i}@lab.example")[0] for i in range(5)]
    for i, u in enumerate(users):
        mk(alice, f"任務{i}", assigneeId=u["id"])
    e.fake.errors = [SendError("伺服器錯誤", "retry")] * 5
    e.tick_after(121_000)
    ch = e.t.db.one("SELECT * FROM notify_channels WHERE kind = 'email'")
    assert ch["paused_until"] == e.clock.now() + FAIL_PAUSE_MS


def test_hourly_cap_per_user_moves_overflow_to_digest():
    e = Env()
    e.configure_email()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    for i in range(notify.HOURLY_CAP_PER_USER + 2):
        mk(alice, f"任務{i}", assigneeId=bob["id"])
    e.tick_after(121_000)
    e.disp.tick()
    assert len(e.fake.emails) == notify.HOURLY_CAP_PER_USER
    assert len(e.outbox(status="digest")) == 2
    assert "一小時內已寄" in e.outbox(status="digest")[0]["last_error"]


def test_daily_cap_and_digest_delivery():
    e = Env(daily_cap=2)
    e.configure_email()
    _, alice = e.user("小明", "alice@lab.example")
    users = [e.user(f"成員{i}", f"m{i}@lab.example")[0] for i in range(3)]
    for i, u in enumerate(users):
        mk(alice, f"任務{i}", assigneeId=u["id"])
    e.tick_after(121_000)
    assert len(e.fake.emails) == 2
    over = e.outbox(status="digest")
    assert len(over) == 1 and "每日上限" in over[0]["last_error"]
    assert e.root.get("/api/admin/integrations").json()["usage"]["capReached"] is True
    # 隔天 09:00 的每日摘要寄出
    e.clock.set(ts(2026, 1, 6, 9, 0))
    e.disp.tick()
    assert len(e.fake.emails) == 3
    assert e.fake.emails[-1][1]["Subject"].startswith("[EasyTasks] 每日摘要 2026-01-06")
    assert e.outbox(id=over[0]["id"])[0]["status"] == "sent"


def test_digest_mode_with_due_tasks():
    e = Env()
    e.configure_email()
    bob, bapi = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    bapi.request("PATCH", "/api/notifications/prefs", {"emailMode": "digest", "digestHour": 8})
    mk(alice, "摘要任務", assigneeId=bob["id"], dueDate="2026-01-04")
    mk(alice, "今天到期", assigneeId=bob["id"], dueDate="2026-01-05")
    mk(alice, "下週到期", assigneeId=bob["id"], dueDate="2026-01-12")
    assert {r["status"] for r in e.outbox(user_id=bob["id"])} == {"digest"}
    e.tick_after(121_000)  # 07:02：還沒到摘要時間
    assert e.fake.emails == []
    e.clock.set(ts(2026, 1, 5, 8, 0))
    e.disp.tick()
    assert len(e.fake.emails) == 1
    msg = e.fake.emails[0][1]
    text = msg.get_body(("plain",)).get_content()
    assert msg["Subject"] == "[EasyTasks] 每日摘要 2026-01-05：3 項更新、2 個任務到期或逾期"
    assert "「摘要任務」已逾期" in text and "「今天到期」今天到期" in text and "下週到期」今天" not in text
    # 同一天不重寄
    e.clock.advance(2 * MIN)
    e.disp.tick()
    assert len(e.fake.emails) == 1


def test_off_mode_skips_pending_and_recover_sending():
    e = Env()
    e.configure_email()
    bob, bapi = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    mk(alice, "會被略過", assigneeId=bob["id"])
    bapi.request("PATCH", "/api/notifications/prefs", {"emailMode": "off"})
    assert e.outbox()[0]["status"] == "skipped"
    e.t.db.execute("UPDATE notify_outbox SET status = 'sending', batch_id = 'b1'")
    assert e.disp.recover() == 1 and e.outbox()[0]["status"] == "pending"


def test_deleted_task_is_skipped_and_prune():
    e = Env()
    e.configure_email()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    t1 = mk(alice, "會被刪掉", assigneeId=bob["id"])
    assert alice.request("DELETE", f"/api/tasks/{t1['id']}").status_code in (200, 204)
    e.tick_after(121_000)
    assert e.outbox()[0]["status"] == "skipped" and e.fake.emails == []
    e.clock.advance(31 * 24 * HOUR)
    assert e.disp.prune() == 1


def test_stale_pending_is_skipped():
    """超過 24 小時還沒寄出的即時通知（例如管道長期暫停、從別台機器還原）不再寄"""
    e = Env()
    e.configure_email()
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    mk(alice, "過時", assigneeId=bob["id"])
    e.t.db.execute("UPDATE notify_channels SET paused_until = ? WHERE kind = 'email'", (e.clock.now() + 25 * HOUR,))
    e.tick_after(25 * HOUR + MIN)
    r = e.outbox()[0]
    assert r["status"] == "skipped" and "24 小時" in r["last_error"] and e.fake.emails == []


# ── 加密與「API 不回傳機密」─────────────────────────────


def test_secret_roundtrip_and_wrong_key():
    k1, k2 = b"1" * 32, b"2" * 32
    tok = notify_secrets.encrypt(k1, "app-password")
    assert tok.startswith("v1:") and "app-password" not in tok
    assert notify_secrets.decrypt(k1, tok) == "app-password"
    with pytest.raises(notify_secrets.SecretUnavailable):
        notify_secrets.decrypt(k2, tok)
    assert notify_secrets.load_key(":memory:", "env-key") == hashlib.sha256(b"env-key").digest()


def test_key_file_created_next_to_db(tmp_path):
    db_path = str(tmp_path / "app.db")
    k = notify_secrets.load_key(db_path, None)
    assert len(k) == 32 and (tmp_path / "notify.key").exists()
    notify_secrets._cache.clear()
    assert notify_secrets.load_key(db_path, None) == k


def test_api_never_returns_secrets_and_detects_unreadable(monkeypatch):
    e = Env()
    e.configure_email(password="secret-app-pass")
    ch = e.add_channel(url="https://discord.com/api/webhooks/123/TOKENxyz9")
    raw = e.root.get("/api/admin/integrations").text
    assert "secret-app-pass" not in raw and "TOKENxyz9" not in raw and "/api/webhooks/123" not in raw
    info = json.loads(raw)
    assert info["email"]["hasPassword"] is True and info["email"]["secretHint"] == "…pass"
    assert info["channels"][0]["urlHint"] == "discord.com/…xyz9"
    db_row = e.t.db.one("SELECT secret_enc FROM notify_channels WHERE id = ?", (ch["id"],))
    assert "TOKENxyz9" not in db_row["secret_enc"]
    # 稽核不記機密
    assert all("secret-app-pass" not in (r["after_json"] or "") for r in e.t.db.all("SELECT after_json FROM audit_log"))
    # 修改時沒帶密碼 = 沿用
    body = {"host": "smtp.gmail.com", "port": 465, "security": "ssl", "username": "lab.notify@gmail.com"}
    assert e.root.request("PUT", "/api/admin/integrations/email", body).json()["hasPassword"] is True
    # 換了金鑰（模擬還原到新機器）→ 需要重新輸入
    monkeypatch.setattr("server.app.notify_dispatch.secret_key", lambda db, env=None: b"9" * 32)
    monkeypatch.setattr("server.app.features.notifications.secret_key", lambda db, env=None: b"9" * 32)
    info = e.root.get("/api/admin/integrations").json()
    assert info["email"]["needsSecret"] is True and info["channels"][0]["needsSecret"] is True


def test_non_root_cannot_manage_integrations():
    e = Env()
    _, mgr = e.user("管理者", role="manager")
    assert mgr.get("/api/admin/integrations").status_code == 403
    assert mgr.request("PUT", "/api/admin/integrations/email", {"host": "x", "port": 1, "security": "none"}).status_code == 403
    # 頻道名稱清單（給規則編輯器）全員可讀，不含網址
    e.add_channel()
    names = mgr.get("/api/notifications/channels").json()
    assert names == [{"id": names[0]["id"], "kind": "discord", "name": "discord 頻道", "enabled": True}]


def test_email_settings_validation():
    e = Env()
    put = lambda body: e.root.request("PUT", "/api/admin/integrations/email", body)  # noqa: E731
    res = put({"host": "localhost", "port": 25, "security": "none", "username": "", "password": "x", "fromAddress": "a@b.tw"})
    assert res.status_code == 400 and res.json()["error"]["details"]["field"] == "security"
    res = put({"host": "smtp.example.com", "port": 587, "security": "starttls", "username": "notmail"})
    assert res.status_code == 400 and res.json()["error"]["details"]["field"] == "fromAddress"
    res = put({"host": "bad host!", "port": 587, "security": "starttls", "fromAddress": "a@b.tw"})
    assert res.status_code == 400


# ── 測試信 / 測試訊息 ───────────────────────────────────


def test_admin_test_email_and_personal_rate_limit():
    e = Env()
    e.configure_email()
    res = e.root.request("POST", "/api/admin/integrations/email/test", {"to": "Someone@Lab.Example"})
    assert res.json() == {"ok": True, "error": None, "to": "someone@lab.example"}
    assert e.fake.emails[-1][1]["Subject"] == "[EasyTasks] 測試信"
    e.fake.errors = [SendError("SMTP 帳號或密碼錯誤", "auth")]
    res = e.root.request("POST", "/api/admin/integrations/email/test", {})
    assert res.json()["ok"] is False and "密碼錯誤" in res.json()["error"]
    # 個人測試信：要先填 email；每 10 分鐘 3 次
    _, api = e.user("小明")
    assert api.request("POST", "/api/notifications/test", {}).status_code == 400
    api.request("PATCH", "/api/notifications/prefs", {"email": "ming@lab.example"})
    for _ in range(3):
        assert api.request("POST", "/api/notifications/test", {}).json()["ok"] is True
    assert api.request("POST", "/api/notifications/test", {}).status_code == 429
    log = e.root.get("/api/admin/integrations/outbox?status=sent").json()
    assert any(r["event"] == "test" for r in log)


def test_channel_test_and_generic_webhook_signature():
    e = Env()
    bad = e.root.request(
        "POST", "/api/admin/integrations/channels", {"kind": "webhook", "name": "n8n", "url": "https://hooks.example.org/x"}
    )
    assert bad.status_code == 400 and bad.json()["error"]["details"]["field"] == "signingSecret"
    secret = "whsec_" + base64.b64encode(b"k" * 24).decode()
    ch = e.add_channel(kind="webhook", url="https://hooks.example.org/x", signingSecret=secret)
    res = e.root.request("POST", f"/api/admin/integrations/channels/{ch['id']}/test", {})
    assert res.json() == {"ok": True, "error": None}
    kind, url, body, headers = e.fake.posts[-1]
    assert kind == "webhook" and url == "https://hooks.example.org/x" and body["type"] == "test"
    raw = json.dumps(body, ensure_ascii=False).encode()
    expect = base64.b64encode(
        hmac.new(b"k" * 24, f"{headers['webhook-id']}.{headers['webhook-timestamp']}.".encode() + raw, hashlib.sha256).digest()
    ).decode()
    assert headers["webhook-signature"] == "v1," + expect


# ── SSRF ─────────────────────────────────────────────────


def test_check_channel_url_rules():
    ok = lambda kind, url, **kw: check_channel_url(kind, url, kw.get("allow", False), kw.get("hosts", ()))  # noqa: E731
    ok("discord", "https://discord.com/api/webhooks/1/x")
    ok("slack", "https://hooks.slack.com/services/T/B/x")
    ok("google_chat", "https://chat.googleapis.com/v1/spaces/x/messages?key=1")
    ok("teams", "https://prod-01.westus.logic.azure.com/workflows/x")
    cases = [
        ("webhook", "http://hooks.example.org/x", "https"),
        ("discord", "https://evil.example/api/webhooks/1", "discord.com"),
        ("discord", "https://discord.com/other", "api/webhooks"),
        ("slack", "https://hooks.slack.com.evil.tw/x", "hooks.slack.com"),
        ("webhook", "https://user:pw@hooks.example.org/x", "帳號密碼"),
        ("webhook", "ftp://hooks.example.org/x", "https"),
    ]
    for kind, url, msg in cases:
        with pytest.raises(ValueError, match=msg):
            ok(kind, url)
    # 指向本系統所在的主機（例如 152 的公開 IP）一律拒絕，連不同埠也一樣
    with pytest.raises(ValueError, match="本系統"):
        ok("webhook", "https://140.112.180.152:3000/hook", hosts=("140.112.180.152",))
    with pytest.raises(ValueError, match="本系統"):
        ok("webhook", "https://2356196504/hook", hosts=("140.112.180.152",))  # 十進位 IP 寫法
    # 允許內網時才放行 http
    ok("webhook", "http://127.0.0.1:9000/hook", allow=True)


def _senders(resolve_to: list[str], status: int = 200, headers: dict | None = None, hosts=()):
    calls = []

    def transport(target: Target, body, h, timeout):
        calls.append(target)
        return status, headers or {}

    s = Senders(allow_private=False, self_hosts=hosts, resolver=lambda host, port: resolve_to, transport=transport)
    return s, calls


@pytest.mark.parametrize(
    "ips",
    [["127.0.0.1"], ["10.0.0.5"], ["169.254.169.254"], ["192.168.1.1"], ["::1"], ["::ffff:127.0.0.1"], ["8.8.8.8", "10.1.1.1"]],
)
def test_post_json_rejects_private_addresses(ips):
    s, calls = _senders(ips)
    with pytest.raises(SendError) as ei:
        s.post_json("webhook", "https://hooks.example.org/x", b"{}")
    assert ei.value.kind == "fatal" and calls == []


def test_post_json_pins_ip_no_redirects_and_status_mapping():
    s, calls = _senders(["93.184.216.34"])
    assert s.post_json("slack", "https://hooks.slack.com/services/x", b"{}") == 200
    assert calls[0].ip == "93.184.216.34" and calls[0].host == "hooks.slack.com"
    # 不跟隨轉址
    s, calls = _senders(["93.184.216.34"], 302, {"location": "http://127.0.0.1/"})
    with pytest.raises(SendError) as ei:
        s.post_json("webhook", "https://hooks.example.org/x", b"{}")
    assert ei.value.kind == "fatal" and "轉址" in ei.value.message and len(calls) == 1
    for status, kind in ((429, "rate"), (401, "auth"), (404, "auth"), (500, "retry"), (408, "retry"), (400, "fatal")):
        s, _ = _senders(["93.184.216.34"], status, {"retry-after": "7"})
        with pytest.raises(SendError) as ei:
            s.post_json("webhook", "https://hooks.example.org/x", b"{}")
        assert ei.value.kind == kind
        if kind == "rate":
            assert ei.value.retry_after == 7
    # 解析到本系統的 IP 也拒絕（主機名不同但同一台）
    s, calls = _senders(["140.112.180.152"], hosts=("140.112.180.152",))
    with pytest.raises(SendError, match="本系統"):
        s.post_json("webhook", "https://alias.example.org/x", b"{}")
    assert calls == []


def test_channel_api_rejects_bad_urls():
    e = Env()
    e.t.app.state.notify_senders = FakeSenders(self_hosts=("lab.example",))
    for url in ("http://hooks.example.org/x", "https://lab.example/easytasks/hook", "https://127.0.0.1.nip.io@x/"):
        res = e.root.request("POST", "/api/admin/integrations/channels", {"kind": "teams", "name": "t", "url": url})
        assert res.status_code == 400, (url, res.text)
        assert res.json()["error"]["details"]["field"] == "url"


# ── SMTP（假 SMTP 物件，不連網）─────────────────────────


class FakeSMTP:
    def __init__(self, fail: Exception | None = None):
        self.calls: list[str] = []
        self.fail = fail

    def ehlo(self):
        self.calls.append("ehlo")

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, u, p):
        self.calls.append(f"login:{u}")
        if self.fail:
            raise self.fail

    def send_message(self, msg):
        self.calls.append(f"send:{msg['To']}")

    def quit(self):
        self.calls.append("quit")


def test_send_email_starttls_and_error_mapping():
    cfg = SmtpConfig("smtp.gmail.com", 587, "starttls", "lab@gmail.com", "pw", "lab@gmail.com", "EasyTasks 通知")
    msg = build_email(cfg, "bob@lab.example", "主旨", "內文", None, "task-1")
    fake = FakeSMTP()
    send_email(cfg, msg, lambda c: fake)
    assert fake.calls == ["ehlo", "starttls", "ehlo", "login:lab@gmail.com", "send:bob@lab.example", "quit"]
    assert "EasyTasks" in msg["From"] and "lab@gmail.com" in msg["From"]
    with pytest.raises(SendError) as ei:
        send_email(cfg, msg, lambda c: FakeSMTP(smtplib.SMTPAuthenticationError(535, b"bad")))
    assert ei.value.kind == "auth" and "應用程式密碼" in ei.value.message
    with pytest.raises(SendError) as ei:
        send_email(cfg, msg, lambda c: FakeSMTP(smtplib.SMTPResponseException(451, b"later")))
    assert ei.value.kind == "retry"

    def refuse(c):
        raise ConnectionRefusedError()

    with pytest.raises(SendError) as ei:
        send_email(cfg, msg, refuse)
    assert ei.value.kind == "retry"
    plain = SmtpConfig("127.0.0.1", 25, "none", "", "pw", "a@b.tw", "")
    with pytest.raises(SendError, match="未加密"):
        send_email(plain, msg, lambda c: FakeSMTP())


# ── 自動化規則的兩個動作 ─────────────────────────────────


def test_notify_users_action():
    e = Env()
    e.configure_email()
    mgr, _ = e.user("管理者甲", "mgr@lab.example", role="manager")
    bob, bapi = e.user("負責人", "bob@lab.example")
    _, nomail = e.user("沒信箱")
    bad = e.root.request(
        "POST", "/api/automations",
        {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "notify_users", "to": ["boss"]}]},
    )
    assert bad.status_code == 400 and bad.json()["error"]["details"][0]["path"] == ["actions", 0, "to", 0]
    res = e.root.request(
        "POST",
        "/api/automations",
        {
            "name": "完成時通知",
            "scope": "global",
            "trigger": {"type": "status_changed", "toCategory": "done"},
            "actions": [
                {"type": "notify_users", "to": ["assignee", "role:manager"], "channels": ["email", "inbox"], "message": "{task} 已完成"}
            ],
        },
    )
    assert res.status_code == 200, res.text
    rule = res.json()
    assert rule["actions"] == [
        {"type": "notify_users", "to": ["assignee", "role:manager"], "channels": ["inbox", "email"], "message": "{task} 已完成"}
    ]
    t1 = mk(bapi, "實作", assigneeId=bob["id"])
    e.t.db.execute("DELETE FROM notify_outbox")
    patch(bapi, t1["id"], statusId=DONE)
    rows = e.outbox(event="rule")
    # 觸發者（負責人本人）也會收到：規則的通知不排除觸發者
    assert {r["user_id"] for r in rows} == {bob["id"], mgr["id"]}
    assert json.loads(rows[0]["payload"])["line"] == "自動化「完成時通知」：實作 已完成"
    runs = e.root.get(f"/api/automations/{rule['id']}/runs").json()
    assert runs[0]["status"] == "success" and "已排入 Email 給" in runs[0]["message"]
    # 同時也進了站內通知（不需要 email）
    assert {r["user_id"] for r in e.t.db.all("SELECT user_id FROM inbox_notifications WHERE event = 'rule'")} == {bob["id"], mgr["id"]}
    e.tick_after(121_000)
    assert {m[1]["To"] for m in e.fake.emails} == {"bob@lab.example", "mgr@lab.example"}


def test_post_to_channel_action_and_rollback_when_disabled():
    e = Env()
    ch = e.add_channel(kind="slack", url="https://hooks.slack.com/services/T/B/xyz")
    _, alice = e.user("小明", "alice@lab.example")
    assert e.root.request(
        "POST", "/api/automations",
        {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "post_to_channel", "channelId": 999}]},
    ).status_code == 400
    res = e.root.request(
        "POST",
        "/api/automations",
        {
            "name": "完成貼頻道",
            "scope": "global",
            "trigger": {"type": "status_changed", "toCategory": "done"},
            "actions": [
                {"type": "post_to_channel", "channelId": ch["id"]},
                {"type": "add_comment", "target": "trigger", "body": "已通知頻道"},
            ],
        },
    )
    assert res.status_code == 200, res.text
    rule = res.json()
    t1 = mk(alice, "上線")
    patch(alice, t1["id"], statusId=DONE)
    rows = e.outbox(channel_id=ch["id"])
    assert len(rows) == 1 and rows[0]["event"] == "rule" and rows[0]["group_key"] == f"c{ch['id']}:t{t1['id']}"
    e.tick_after(121_000)
    kind, url, body, _ = e.fake.posts[-1]
    assert kind == "slack" and "「上線」" in body["text"] and "自動化「完成貼頻道」" in body["text"] and "狀態：完成" in body["text"]
    # 頻道停用 → 動作失敗、整條規則撤回（留言也不留）
    e.root.request("PATCH", f"/api/admin/integrations/channels/{ch['id']}", {"enabled": False})
    t2 = mk(alice, "第二個")
    patch(alice, t2["id"], statusId=DONE)
    run = e.root.get(f"/api/automations/{rule['id']}/runs").json()[0]
    assert run["status"] == "failed" and "停用" in run["message"]
    assert e.t.db.scalar("SELECT count(*) FROM task_comments WHERE task_id = ?", (t2["id"],)) == 0
    assert len(e.outbox(channel_id=ch["id"])) == 1


def test_channel_spacing_one_message_per_second():
    e = Env()
    ch = e.add_channel()
    _, alice = e.user("小明", "alice@lab.example")
    e.root.request(
        "POST", "/api/automations",
        {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "post_to_channel", "channelId": ch["id"]}]},
    )
    mk(alice, "A")
    mk(alice, "B")
    e.tick_after(121_000)
    assert len(e.fake.posts) == 1
    e.tick_after(CHANNEL_SPACING_MS)
    assert len(e.fake.posts) == 2
    assert e.fake.posts[0][2]["allowed_mentions"] == {"parse": []}


def test_links_use_base_path(monkeypatch):
    """子路徑部署（152：BASE_PATH=/easytasks）：信裡的連結帶前綴、不重複"""
    import dataclasses

    from server.app import notify_render
    from server.app.config import config as real

    monkeypatch.setattr(
        notify_render, "config", dataclasses.replace(real, APP_ORIGIN="https://140.112.180.152", BASE_PATH="/easytasks", PUBLIC_BASE_URL=None)
    )
    base = notify_render.public_base()
    assert base == "https://140.112.180.152/easytasks"
    assert notify_render.task_url(base, 5) == "https://140.112.180.152/easytasks/tasks/list?task=5"
    monkeypatch.setattr(notify_render, "config", dataclasses.replace(real, APP_ORIGIN=None, PUBLIC_BASE_URL="https://lab.example/x/"))
    assert notify_render.public_base() == "https://lab.example/x"
    monkeypatch.setattr(notify_render, "config", dataclasses.replace(real, APP_ORIGIN=None, PUBLIC_BASE_URL=None))
    assert notify_render.public_base() is None and notify_render.task_url(None, 5) is None


def test_header_injection_and_chat_mentions_are_neutralized():
    e = Env()
    e.configure_email()
    ch = e.add_channel(kind="slack", url="https://hooks.slack.com/services/T/B/x")
    bob, _ = e.user("小華", "bob@lab.example")
    _, alice = e.user("小明", "alice@lab.example")
    e.root.request(
        "POST", "/api/automations",
        {"scope": "global", "trigger": {"type": "task_created"}, "actions": [{"type": "post_to_channel", "channelId": ch["id"]}]},
    )
    t1 = mk(alice, "標題 <!channel>", assigneeId=bob["id"])
    e.t.db.execute("UPDATE tasks SET title = ? WHERE id = ?", ("第一行" + chr(10) + "Bcc: evil@x.tw", t1["id"]))
    e.tick_after(121_000)
    msg = e.fake.emails[-1][1]
    assert chr(10) not in msg["Subject"] and msg["Bcc"] is None
    text = e.fake.posts[-1][2]["text"]
    assert "<!channel>" not in text
