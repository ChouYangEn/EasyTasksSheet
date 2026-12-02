"""回報箱（/api/feedback；docs/design/report-box.md）"""

import shutil
from pathlib import Path

from server.app.data_transfer import normalize_feedback_items
from server.app.db import MIGRATIONS_DIR, create_db, run_migrations
from server.app.features.feedback import derive_feedback_status

from .helpers import FakeClock, client, create_test_app, create_test_user, login_as


#: 本功能的 migration 編號（與其他分支合併時可能改號）
MIGRATION_PREFIX = "0026_"


def setup():
    clock = FakeClock()
    t = create_test_app(now=clock.now)
    alice = create_test_user(t.db, display_name="Alice")
    bob = create_test_user(t.db, display_name="Bob")
    mgr = create_test_user(t.db, display_name="Manager", role="manager")
    a = login_as(t, alice)
    b = login_as(t, bob)
    m = login_as(t, mgr)

    def change_rows():
        return [
            dict(r)
            for r in t.db.all("SELECT entity_type, entity_id, action, actor_id, created_at FROM changes ORDER BY id")
        ]

    return t, clock, alice, bob, mgr, a, b, m, change_rows


def test_derive_feedback_status():
    """resolved 優先；有關聯任務即 converted；其餘 open（排程日不再影響狀態）"""
    assert derive_feedback_status(False, None) == "open"
    assert derive_feedback_status(False, 12) == "converted"
    assert derive_feedback_status(True, 12) == "resolved"
    assert derive_feedback_status(True, None) == "resolved"


def test_unauthenticated_401():
    t, *_ = setup()
    assert client(t).get("/api/feedback").status_code == 401


def test_create_needs_only_kind_and_title():
    """只需 kind + title 即可建立；reporter 為自己、狀態為 open；驗證錯誤回 400"""
    _t, clock, alice, _bob, _mgr, a, _b, _m, change_rows = setup()
    res = a.request("POST", "/api/feedback", {"kind": "problem", "title": "  離心機溫度異常 "})
    assert res.status_code == 201
    item = res.json()
    assert item == {
        "id": item["id"],
        "projectId": None,
        "kind": "problem",
        "title": "離心機溫度異常",
        "body": "",
        "status": "open",
        "scheduledDate": None,
        "reporterId": alice["id"],
        "reporterName": "Alice",
        "assigneeId": None,
        "updatedBy": alice["id"],
        "createdAt": clock.now(),
        "updatedAt": clock.now(),
        "taskId": None,
        "taskTitle": None,
        "taskDeleted": False,
        "convertedAt": None,
        "convertedBy": None,
    }
    rows = change_rows()
    assert len(rows) == 1
    assert rows[0]["entity_type"] == "feedback" and rows[0]["entity_id"] == item["id"]
    assert rows[0]["action"] == "create" and rows[0]["actor_id"] == alice["id"]

    assert a.request("POST", "/api/feedback", {"kind": "problem", "title": "  "}).status_code == 400
    assert a.request("POST", "/api/feedback", {"kind": "bug", "title": "x"}).status_code == 400
    assert a.request("POST", "/api/feedback", {"title": "x"}).status_code == 400
    assert a.request("POST", "/api/feedback", {"kind": "feedback", "title": "x", "assigneeId": 999}).status_code == 400
    assert (
        a.request("POST", "/api/feedback", {"kind": "feedback", "title": "x", "scheduledDate": "2026-02-30"}).status_code
        == 400
    )
    bad = a.request("POST", "/api/feedback", {"kind": "bug", "title": "x"}).json()
    assert bad["error"]["code"] == "VALIDATION_ERROR"
    # 舊版排程日仍可寫入（相容），但不再改變狀態
    sched = a.request("POST", "/api/feedback", {"kind": "feedback", "title": "週報", "scheduledDate": "2026-11-26"}).json()
    assert sched["status"] == "open" and sched["scheduledDate"] == "2026-11-26"


def test_owner_or_manager_can_edit_delete_resolve():
    """一般成員只能修改 / 刪除 / 解決自己的回報；管理者（feedback.manage）可處理任何人的；每次寫入記錄變更"""
    _t, clock, alice, bob, mgr, a, b, m, change_rows = setup()
    item = a.request("POST", "/api/feedback", {"kind": "problem", "title": "t"}).json()
    iid = item["id"]

    # 他人（一般成員）不可改、不可刪、不可解決
    for body in ({"title": "亂改"}, {"resolved": True}):
        res = b.request("PATCH", f"/api/feedback/{iid}", body)
        assert res.status_code == 403
        assert "自己回報" in res.json()["error"]["message"]
    assert b.request("DELETE", f"/api/feedback/{iid}").status_code == 403

    clock.advance(60_000)
    edited = a.request("PATCH", f"/api/feedback/{iid}", {"title": "新標題", "body": "內容", "assigneeId": bob["id"]}).json()
    assert edited["title"] == "新標題" and edited["body"] == "內容" and edited["assigneeId"] == bob["id"]
    assert edited["status"] == "open" and edited["updatedBy"] == alice["id"] and edited["updatedAt"] == clock.now()

    by_mgr = m.request("PATCH", f"/api/feedback/{iid}", {"kind": "feedback"}).json()
    assert by_mgr["kind"] == "feedback" and by_mgr["updatedBy"] == mgr["id"] and by_mgr["reporterId"] == alice["id"]

    resolved = a.request("PATCH", f"/api/feedback/{iid}", {"resolved": True}).json()
    assert resolved["status"] == "resolved"
    reopened = m.request("PATCH", f"/api/feedback/{iid}", {"resolved": False}).json()
    assert reopened["status"] == "open"

    # 不可直接寫 status
    assert a.request("PATCH", f"/api/feedback/{iid}", {"status": "resolved"}).json()["status"] == "open"
    assert a.request("PATCH", f"/api/feedback/{iid}", {"scheduledDate": "11/26"}).status_code == 400
    assert a.request("PATCH", "/api/feedback/999", {"title": "x"}).status_code == 404
    assert [r["action"] for r in change_rows()] == ["create", "update", "update", "update", "update", "update"]

    # 管理者可刪除他人的回報
    assert m.request("DELETE", f"/api/feedback/{iid}").status_code == 200
    assert a.get(f"/api/feedback/{iid}").status_code == 404


def test_list_order_and_filters():
    """列表依建立時間新→舊；可依 kind / status / 排程區間 / taskId 篩選；舊的 scheduled 狀態不再接受"""
    _t, clock, _alice, _bob, _mgr, a, _b, m, _cr = setup()

    def mk(body):
        clock.advance(1000)
        return a.request("POST", "/api/feedback", body).json()

    p1 = mk({"kind": "problem", "title": "p1"})
    f1 = mk({"kind": "feedback", "title": "f1", "scheduledDate": "2026-11-10"})
    p2 = mk({"kind": "problem", "title": "p2", "scheduledDate": "2026-12-05"})
    a.request("PATCH", f"/api/feedback/{p2['id']}", {"resolved": True})
    conv = m.request("POST", f"/api/feedback/{f1['id']}/convert", {"title": "f1 任務"}).json()

    def ids(qs):
        return [x["id"] for x in a.get(f"/api/feedback{qs}").json()]

    assert ids("") == [p2["id"], f1["id"], p1["id"]]
    assert ids("?kind=problem") == [p2["id"], p1["id"]]
    assert ids("?status=open") == [p1["id"]]
    assert ids("?status=converted") == [f1["id"]]
    assert ids("?kind=problem&status=resolved") == [p2["id"]]
    assert ids("?from=2026-11-01&to=2026-11-30") == [f1["id"]]
    assert ids(f"?taskId={conv['task']['id']}") == [f1["id"]]
    assert ids("?taskId=99999") == []
    assert a.get("/api/feedback?status=scheduled").status_code == 400
    assert a.get("/api/feedback?kind=bug").status_code == 400
    assert a.get("/api/feedback?from=11/01").status_code == 400
    assert a.get("/api/feedback?taskId=abc").status_code == 400


def test_convert_to_task():
    """管理者轉成任務：同一個 transaction 建立任務（帶入欄位、稽核紀錄含來源）、回報標記已轉任務並連到該任務"""
    t, clock, alice, bob, mgr, a, _b, m, change_rows = setup()
    item = a.request(
        "POST", "/api/feedback", {"kind": "problem", "title": "離心機異常", "body": "讀數偏高", "scheduledDate": "2026-12-09"}
    ).json()
    project_id = t.db.scalar("SELECT id FROM projects ORDER BY id LIMIT 1")
    before = len(change_rows())
    clock.advance(5000)
    res = m.request(
        "POST",
        f"/api/feedback/{item['id']}/convert",
        {
            "title": "修好離心機",
            "description": "讀數偏高\n\n（來自回報箱，回報人：Alice）",
            "projectId": project_id,
            "assigneeId": bob["id"],
            "dueDate": "2026-12-09",
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    task, fb = body["task"], body["feedback"]
    assert task["title"] == "修好離心機" and task["assigneeId"] == bob["id"] and task["dueDate"] == "2026-12-09"
    assert task["projectId"] == project_id and task["description"].startswith("讀數偏高")
    assert task["createdBy"] == mgr["id"]
    assert fb["status"] == "converted" and fb["taskId"] == task["id"] and fb["taskTitle"] == "修好離心機"
    assert fb["taskDeleted"] is False and fb["convertedBy"] == mgr["id"] and fb["convertedAt"] == clock.now()
    # 既有資料保留：排程日、回報者、內容不變
    assert fb["scheduledDate"] == "2026-12-09" and fb["reporterId"] == alice["id"] and fb["body"] == "讀數偏高"
    # 任務出現在任務清單；變更流水：任務 create + 回報 update
    assert task["id"] in [x["id"] for x in a.get("/api/tasks").json()]
    new_rows = change_rows()[before:]
    assert {(r["entity_type"], r["action"]) for r in new_rows} >= {("task", "create"), ("feedback", "update")}
    # 稽核：建立任務那筆寫明來源
    audit = t.db.all("SELECT action, entity_type, note FROM audit_log WHERE task_id = ?", (task["id"],))
    assert [(r["entity_type"], r["action"]) for r in audit] == [("task", "create")]
    assert "回報箱" in audit[0]["note"] and "離心機異常" in audit[0]["note"] and "Alice" in audit[0]["note"]

    # 已轉過 → 409；回報不重複建立任務
    assert m.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "x"}).status_code == 409
    # 解決 / 重新開啟後仍是已轉任務
    assert m.request("PATCH", f"/api/feedback/{item['id']}", {"resolved": True}).json()["status"] == "resolved"
    assert m.request("PATCH", f"/api/feedback/{item['id']}", {"resolved": False}).json()["status"] == "converted"

    # 任務被刪除 → 回報顯示任務已刪除，可重新轉換
    assert m.request("DELETE", f"/api/tasks/{task['id']}").status_code == 200
    got = a.get(f"/api/feedback/{item['id']}").json()
    assert got["status"] == "converted" and got["taskDeleted"] is True
    again = m.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "再轉一次"})
    assert again.status_code == 201 and again.json()["feedback"]["taskId"] != task["id"]

    # 驗證：缺標題 400、不存在的專案 400、不存在的回報 404
    other = a.request("POST", "/api/feedback", {"kind": "feedback", "title": "建議"}).json()
    assert m.request("POST", f"/api/feedback/{other['id']}/convert", {}).status_code == 400
    assert m.request("POST", f"/api/feedback/{other['id']}/convert", {"title": "x", "projectId": 999}).status_code == 400
    assert m.request("POST", "/api/feedback/9999/convert", {"title": "x"}).status_code == 404
    assert a.get(f"/api/feedback/{other['id']}").json()["status"] == "open"


def test_convert_permissions():
    """轉成任務需 feedback.manage（預設管理者以上）且有 tasks.edit；一般成員 403、不建立任務"""
    t, _clock, _alice, _bob, _mgr, a, b, m, _cr = setup()
    root = create_test_user(t.db, display_name="Root", role="root")
    r = login_as(t, root)
    item = a.request("POST", "/api/feedback", {"kind": "problem", "title": "成員回報"}).json()
    tasks_before = t.db.scalar("SELECT count(*) FROM tasks")
    for c in (a, b):
        res = c.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "x"})
        assert res.status_code == 403
        assert c.request("POST", f"/api/feedback/{item['id']}/unconvert", {"deleteTask": True}).status_code == 403
    assert t.db.scalar("SELECT count(*) FROM tasks") == tasks_before
    assert "feedback.manage" in m.get("/api/auth/me").json()["capabilities"]
    assert "feedback.manage" not in a.get("/api/auth/me").json()["capabilities"]

    # 管理者被收回 tasks.edit → 也不能轉
    res = r.request(
        "PUT", "/api/admin/permissions", {"changes": [{"role": "manager", "capability": "tasks.edit", "allowed": False}]}
    )
    assert res.status_code == 200, res.text
    assert m.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "x"}).status_code == 403
    assert t.db.scalar("SELECT count(*) FROM tasks") == tasks_before


def test_unconvert_for_undo():
    """復原轉成任務：清除關聯回到待處理；deleteTask 一併軟刪除轉出的任務"""
    t, _clock, _alice, _bob, _mgr, a, _b, m, _cr = setup()
    item = a.request("POST", "/api/feedback", {"kind": "problem", "title": "要復原"}).json()
    task = m.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "任務"}).json()["task"]
    res = m.request("POST", f"/api/feedback/{item['id']}/unconvert", {"deleteTask": True})
    assert res.status_code == 200
    fb = res.json()
    assert fb["status"] == "open" and fb["taskId"] is None and fb["convertedAt"] is None
    assert t.db.scalar("SELECT deleted_at FROM tasks WHERE id = ?", (task["id"],)) is not None
    # 重做（再轉一次）會建立新任務
    again = m.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "任務"}).json()
    assert again["feedback"]["status"] == "converted" and again["task"]["id"] != task["id"]
    # 不刪任務只解除關聯
    kept = m.request("POST", f"/api/feedback/{item['id']}/unconvert", {}).json()
    assert kept["taskId"] is None
    assert t.db.scalar("SELECT deleted_at FROM tasks WHERE id = ?", (again["task"]["id"],)) is None


def test_task_detail_lookup_by_task_id():
    """任務詳情「來自回報箱」：以 taskId 查回報（含回報者名稱）"""
    _t, _clock, _alice, _bob, _mgr, a, b, m, _cr = setup()
    item = a.request("POST", "/api/feedback", {"kind": "feedback", "title": "建議加月曆"}).json()
    task = m.request("POST", f"/api/feedback/{item['id']}/convert", {"title": "做月曆"}).json()["task"]
    rows = b.get(f"/api/feedback?taskId={task['id']}").json()
    assert [(r["id"], r["title"], r["reporterName"]) for r in rows] == [(item["id"], "建議加月曆", "Alice")]


def test_get_and_delete_single():
    """GET / DELETE 單筆（本人）；刪除後 404 並記錄變更"""
    _t, _clock, alice, _bob, _mgr, a, b, _m, change_rows = setup()
    item = a.request("POST", "/api/feedback", {"kind": "feedback", "title": "要刪"}).json()
    got = b.get(f"/api/feedback/{item['id']}").json()
    assert got["id"] == item["id"] and got["title"] == "要刪"
    res = a.request("DELETE", f"/api/feedback/{item['id']}")
    assert res.status_code == 200 and res.json() == {"ok": True}
    assert a.get(f"/api/feedback/{item['id']}").status_code == 404
    assert a.request("DELETE", f"/api/feedback/{item['id']}").status_code == 404
    assert a.get("/api/feedback").json() == []
    last = change_rows()[-1]
    assert last["entity_id"] == item["id"] and last["action"] == "delete" and last["actor_id"] == alice["id"]
    assert a.get("/api/feedback/abc").status_code == 400


def test_migration_keeps_scheduled_data(tmp_path):
    """0026 升級：舊的「已排程」改為待處理，排程日、更新時間與其他欄位原封保留；新增欄位為空"""
    old = tmp_path / "migrations"
    old.mkdir()
    for f in Path(MIGRATIONS_DIR).glob("*.sql"):
        if f.name < MIGRATION_PREFIX:
            shutil.copy(f, old / f.name)
    db = create_db(":memory:")
    run_migrations(db, old)
    with db.tx() as conn:
        for title, status, day in (
            ("排程", "scheduled", "2026-11-28"),
            ("解決", "resolved", "2026-11-20"),
            ("未排", "open", None),
        ):
            conn.execute(
                "INSERT INTO feedback_items (kind, title, body, status, scheduled_date, created_at, updated_at) "
                "VALUES ('problem', ?, '內容', ?, ?, 1, 777)",
                (title, status, day),
            )
    applied = run_migrations(db)
    assert any(n.startswith(MIGRATION_PREFIX) for n in applied)
    rows = {r["title"]: dict(r) for r in db.all("SELECT * FROM feedback_items")}
    assert rows["排程"]["status"] == "open" and rows["排程"]["scheduled_date"] == "2026-11-28"
    assert rows["解決"]["status"] == "resolved" and rows["解決"]["scheduled_date"] == "2026-11-20"
    assert rows["未排"]["status"] == "open"
    for r in rows.values():
        assert r["updated_at"] == 777 and r["body"] == "內容"
        assert r["task_id"] is None and r["converted_at"] is None and r["converted_by"] is None


def test_normalize_imported_status():
    """匯入 / sync-push：舊版 scheduled → open；有 taskUid → converted；converted 沒有 taskUid → open；resolved 不變"""
    items = [
        {"status": "scheduled", "taskUid": None},
        {"status": "open", "taskUid": "abc"},
        {"status": "converted", "taskUid": None},
        {"status": "resolved", "taskUid": "abc"},
    ]
    normalize_feedback_items(items)
    assert [i["status"] for i in items] == ["open", "converted", "open", "resolved"]
