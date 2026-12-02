"""/api/automations：自動化規則的 CRUD 與執行紀錄（docs/design/automations.md）。

權限：
- 讀取（規則、執行紀錄）：登入即可。
- 寫入一律需 `tasks.edit`（permissions.WRITE_GUARDS）；全域規則（scope = global）另需 `automations.manage`
  （預設全員）。修改 / 停用 / 刪除**別人建立的**全域規則再需 `automations.manage_all`（預設管理者以上）。
- 單一任務規則（scope = task）的所屬任務必須存在且未刪除。
- 日期觸發（到期前 N 天、已逾期、開始日到了）：`GET /schedule` 排程設定（登入即可）；`POST /scan`「立即檢查」
  需 `automations.manage_all`，body 的 `at`（假的現在時間）只有 AUTOMATION_TEST_CLOCK=true（E2E）時接受。

每次寫入：記一筆 `automation` 變更流水（SSE 即時更新）與稽核紀錄（不可還原；task_id = 所屬任務，出現在該任務的活動歷史）。
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Literal

from datetime import datetime

from fastapi import APIRouter, Request
from starlette.concurrency import run_in_threadpool

from .. import audit, automation_schedule
from ..automations import (
    RuleError,
    normalize_actions,
    normalize_conditions,
    normalize_name,
    normalize_trigger,
)
from ..changes import record_change
from ..context import Ctx, get_ctx
from ..errors import bad_request, forbidden, not_found, validation_error
from ..permissions import can, check, denied
from ..timeutil import get_zone
from ..schemas import _Input
from ..validate import parse_id, read_json

router = APIRouter()
task_router = APIRouter()

SCOPE_LABELS = {"global": "全域", "task": "單一任務"}
RUNS_LIMIT_MAX = 200


class RuleCreateInput(_Input):
    name: str | None = None
    enabled: bool = True
    scope: Literal["global", "task"] = "task"
    taskId: int | None = None
    trigger: dict[str, Any]
    conditions: dict[str, Any] | None = None
    actions: list[dict[str, Any]]


class RuleUpdateInput(_Input):
    name: str | None = None
    enabled: bool | None = None
    trigger: dict[str, Any] | None = None
    conditions: dict[str, Any] | None = None
    actions: list[dict[str, Any]] | None = None


def _rule_error(e: RuleError) -> Exception:
    return validation_error([{"path": e.path, "message": e.message, "code": "invalid_rule"}])


class ScanInput(_Input):
    #: 僅限 AUTOMATION_TEST_CLOCK=true：假的現在時間（站台時區的 YYYY-MM-DDTHH:MM，或 unix ms）
    at: str | int | None = None


def _check_scope_permission(ctx: Ctx, scope: str, row: sqlite3.Row | None = None) -> None:
    """全域規則：建立需 automations.manage；修改 / 刪除既有規則時，別人建立的另需 automations.manage_all"""
    if scope != "global":
        return
    if not can(ctx.user, "automations.manage", ctx.db):
        raise denied()
    if row is not None and row["created_by"] != ctx.user["id"] and not can(ctx.user, "automations.manage_all", ctx.db):
        raise forbidden("只能修改或刪除自己建立的全域規則（管理他人的規則需要「管理所有全域自動化」權限）")


def _task_refs(conn: sqlite3.Connection, ids: set[int]) -> dict[str, dict[str, Any]]:
    if not ids:
        return {}
    rows = conn.execute(
        f"SELECT id, title, status_id, deleted_at FROM tasks WHERE id IN ({','.join('?' * len(ids))})", tuple(ids)
    ).fetchall()
    out = {str(i): {"id": i, "title": None, "statusId": None, "deleted": True} for i in ids}
    for r in rows:
        out[str(r["id"])] = {
            "id": r["id"],
            "title": r["title"],
            "statusId": r["status_id"],
            "deleted": r["deleted_at"] is not None,
        }
    return out


def _referenced_task_ids(row: sqlite3.Row) -> set[int]:
    ids: set[int] = set()
    if row["task_id"] is not None:
        ids.add(int(row["task_id"]))
    trig = json.loads(row["trigger_config"] or "{}")
    if isinstance(trig.get("taskId"), int):
        ids.add(trig["taskId"])
    for a in json.loads(row["actions"] or "[]"):
        if isinstance(a, dict) and isinstance(a.get("taskId"), int):
            ids.add(a["taskId"])
    return ids


def rule_to_dict(conn: sqlite3.Connection, row: sqlite3.Row, refs: dict[str, Any] | None = None) -> dict[str, Any]:
    trigger = {"type": row["trigger_type"], **json.loads(row["trigger_config"] or "{}")}
    if refs is None:
        refs = _task_refs(conn, _referenced_task_ids(row))
    my_refs = {str(i): refs[str(i)] for i in _referenced_task_ids(row) if str(i) in refs}
    return {
        "id": row["id"],
        "name": row["name"],
        "enabled": bool(row["enabled"]),
        "scope": row["scope"],
        "taskId": row["task_id"],
        "trigger": trigger,
        "conditions": json.loads(row["conditions"] or "{}"),
        "actions": json.loads(row["actions"] or "[]"),
        "createdBy": row["created_by"],
        "updatedBy": row["updated_by"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "lastRunAt": row["last_run_at"],
        "lastRunStatus": row["last_run_status"],
        # 規則提到的任務（所屬、監看、動作目標）的標題與是否已刪除，供畫面組句子
        "tasks": my_refs,
    }


def rules_to_dicts(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    ids: set[int] = set()
    for r in rows:
        ids |= _referenced_task_ids(r)
    refs = _task_refs(conn, ids)
    return [rule_to_dict(conn, r, refs) for r in rows]


def run_to_dict(r: sqlite3.Row) -> dict[str, Any]:
    out = {
        "id": r["id"],
        "ruleId": r["rule_id"],
        "ts": r["ts"],
        "status": r["status"],
        "taskId": r["task_id"],
        "taskTitle": r["task_title"],
        "event": r["event"],
        "message": r["message"],
        "depth": r["depth"],
        "actorId": r["actor_id"],
    }
    if "rule_name" in r.keys():
        out["ruleName"] = r["rule_name"]
    return out


def _find(conn: sqlite3.Connection, rule_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM automation_rules WHERE id = ?", (rule_id,)).fetchone()
    if row is None:
        raise not_found("此自動化規則不存在或已被刪除")
    return row


def _audit_rule(
    conn: sqlite3.Connection, ctx: Ctx, row: sqlite3.Row, action: str, summary: str, before: Any, after: Any, t: int
) -> None:
    audit.record_audit(
        conn,
        actor=ctx.user,
        entity_type="automation",
        entity_id=row["id"],
        entity_uid=row["uid"],
        action=action,
        summary=summary,
        before=before,
        after=after,
        task_id=row["task_id"],
        revertable=False,
        entity_label=row["name"],
        note="自動化規則的改動不提供一鍵還原，請直接在規則上修改",
        ts=t,
    )


def _snap(row: sqlite3.Row) -> dict[str, Any]:
    return {"name": row["name"], "enabled": bool(row["enabled"]), "scope": SCOPE_LABELS.get(row["scope"], row["scope"])}


# ── 讀取 ─────────────────────────────────────────────────


@router.get("")
async def list_rules(request: Request):
    """?scope=global|task（省略 = 全部）"""
    ctx = get_ctx(request)
    scope = request.query_params.get("scope")
    if scope is not None and scope not in ("global", "task"):
        raise bad_request("scope 只能是 global 或 task")
    with ctx.db.lock:
        conn = ctx.db.conn
        sql = "SELECT * FROM automation_rules"
        params: tuple[Any, ...] = ()
        if scope:
            sql += " WHERE scope = ?"
            params = (scope,)
        rows = conn.execute(sql + " ORDER BY scope, id", params).fetchall()
        return rules_to_dicts(conn, rows)


@router.get("/runs")
async def recent_runs(request: Request):
    """全部規則最近的執行紀錄（新到舊）；?limit=（預設 50，最多 200）"""
    ctx = get_ctx(request)
    limit = _limit(request)
    with ctx.db.lock:
        rows = ctx.db.conn.execute(
            "SELECT x.*, r.name AS rule_name FROM automation_runs x JOIN automation_rules r ON r.id = x.rule_id "
            "ORDER BY x.id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [run_to_dict(r) for r in rows]


def _limit(request: Request) -> int:
    raw = request.query_params.get("limit", "50")
    if not raw.isdigit() or not 1 <= int(raw) <= RUNS_LIMIT_MAX:
        raise bad_request(f"limit 須為 1–{RUNS_LIMIT_MAX}")
    return int(raw)


@router.get("/schedule")
async def schedule_status(request: Request):
    """日期觸發的排程：是否啟用、每天幾點（站台時區）、最後一次排定掃描的時間與結果"""
    ctx = get_ctx(request)
    st = request.app.state
    out = automation_schedule.status(ctx.db, st.automation_schedule_settings, bool(st.automation_schedule_enabled))
    out["testClock"] = bool(st.automation_test_clock)
    return out


@router.post("/scan")
async def scan_now(request: Request):
    """立即檢查一次日期觸發的規則（不影響每天的排程；同一個日期已觸發過的不會重複）"""
    ctx = check(get_ctx(request), "automations.manage_all")
    data = await read_json(request, ScanInput)
    st = request.app.state
    settings = st.automation_schedule_settings
    now = ctx.now()
    if data.at is not None:
        if not st.automation_test_clock:
            raise bad_request("只有測試環境（AUTOMATION_TEST_CLOCK=true）可以指定時間")
        now = _parse_at(data.at, settings.tz)
    result = await run_in_threadpool(automation_schedule.scan, ctx.db, now, settings.tz)
    return result.to_dict()


def _parse_at(v: str | int, tz: str) -> int:
    if isinstance(v, int):
        return v
    try:
        d = datetime.fromisoformat(v)
    except ValueError:
        raise bad_request("at 格式須為 YYYY-MM-DDTHH:MM") from None
    if d.tzinfo is None:
        d = d.replace(tzinfo=get_zone(tz))
    return int(d.timestamp() * 1000)


@router.get("/{id}")
async def get_rule(request: Request, id: str):
    ctx = get_ctx(request)
    with ctx.db.lock:
        return rule_to_dict(ctx.db.conn, _find(ctx.db.conn, parse_id(id)))


@router.get("/{id}/runs")
async def rule_runs(request: Request, id: str):
    ctx = get_ctx(request)
    rid = parse_id(id)
    limit = _limit(request)
    with ctx.db.lock:
        _find(ctx.db.conn, rid)
        rows = ctx.db.conn.execute(
            "SELECT * FROM automation_runs WHERE rule_id = ? ORDER BY id DESC LIMIT ?", (rid, limit)
        ).fetchall()
    return [run_to_dict(r) for r in rows]


@task_router.get("/{id}/automations")
async def task_rules(request: Request, id: str):
    """任務詳情的「自動化」區：本任務的規則（rules），以及其他任務的規則中監看或會改到本任務的（related）"""
    ctx = get_ctx(request)
    tid = parse_id(id)
    with ctx.db.lock:
        conn = ctx.db.conn
        if conn.execute("SELECT 1 FROM tasks WHERE id = ? AND deleted_at IS NULL", (tid,)).fetchone() is None:
            raise not_found("此任務不存在或已被刪除")
        own = conn.execute("SELECT * FROM automation_rules WHERE task_id = ? ORDER BY id", (tid,)).fetchall()
        others = conn.execute(
            "SELECT r.* FROM automation_rules r JOIN tasks o ON o.id = r.task_id AND o.deleted_at IS NULL "
            "WHERE r.scope = 'task' AND r.task_id != ? ORDER BY r.id",
            (tid,),
        ).fetchall()
        related = [r for r in others if tid in _referenced_task_ids(r)]
        return {"rules": rules_to_dicts(conn, own), "related": rules_to_dicts(conn, related)}


# ── 寫入 ─────────────────────────────────────────────────


@router.post("")
async def create_rule(request: Request):
    ctx = get_ctx(request)
    data = await read_json(request, RuleCreateInput)
    _check_scope_permission(ctx, data.scope)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        owner = None
        if data.scope == "task":
            if data.taskId is None:
                raise bad_request("單一任務規則需指定所屬任務（taskId）")
            owner = conn.execute(
                "SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL", (data.taskId,)
            ).fetchone()
            if owner is None:
                raise not_found("此任務不存在或已被刪除")
        try:
            name = normalize_name(data.name)
            kind, trig = normalize_trigger(conn, data.trigger, data.scope)
            cond = normalize_conditions(conn, data.conditions)
            actions = normalize_actions(conn, data.actions, data.scope)
        except RuleError as e:
            raise _rule_error(e) from None
        t = ctx.now()
        cur = conn.execute(
            "INSERT INTO automation_rules (name, enabled, scope, task_id, trigger_type, trigger_config, conditions, "
            "actions, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                name,
                1 if data.enabled else 0,
                data.scope,
                owner["id"] if owner else None,
                kind,
                json.dumps(trig, ensure_ascii=False),
                json.dumps(cond, ensure_ascii=False),
                json.dumps(actions, ensure_ascii=False),
                uid,
                uid,
                t,
                t,
            ),
        )
        rid = int(cur.lastrowid)  # type: ignore[arg-type]
        record_change(conn, "automation", rid, "create", uid, t)
        row = _find(conn, rid)
        scope_text = "全域" if data.scope == "global" else ""
        _audit_rule(conn, ctx, row, "create", f"建立了{scope_text}自動化規則{audit.quote(name)}", None, _snap(row), t)
        return rule_to_dict(conn, row)


@router.patch("/{id}")
async def update_rule(request: Request, id: str):
    ctx = get_ctx(request)
    rid = parse_id(id)
    data = await read_json(request, RuleUpdateInput)
    fields = data.model_dump(exclude_unset=True)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        current = _find(conn, rid)
        _check_scope_permission(ctx, current["scope"], current)
        scope = current["scope"]
        sets: dict[str, Any] = {}
        try:
            if "name" in fields:
                sets["name"] = normalize_name(fields["name"])
            if fields.get("enabled") is not None:
                sets["enabled"] = 1 if fields["enabled"] else 0
            if fields.get("trigger") is not None:
                trig_in = dict(fields["trigger"])
                kind, trig = normalize_trigger(conn, trig_in, scope)
                sets["trigger_type"] = kind
                sets["trigger_config"] = json.dumps(trig, ensure_ascii=False)
            if "conditions" in fields:
                sets["conditions"] = json.dumps(normalize_conditions(conn, fields["conditions"]), ensure_ascii=False)
            if fields.get("actions") is not None:
                sets["actions"] = json.dumps(normalize_actions(conn, fields["actions"], scope), ensure_ascii=False)
        except RuleError as e:
            raise _rule_error(e) from None
        if not sets:
            return rule_to_dict(conn, current)
        t = ctx.now()
        sets.update(updated_by=uid, updated_at=t)
        conn.execute(f"UPDATE automation_rules SET {', '.join(f'{c} = ?' for c in sets)} WHERE id = ?", (*sets.values(), rid))
        record_change(conn, "automation", rid, "update", uid, t)
        row = _find(conn, rid)
        if set(sets) - {"updated_by", "updated_at"} == {"enabled"}:
            verb = "啟用" if row["enabled"] else "停用"
            summary = f"{verb}了自動化規則{audit.quote(row['name'])}"
        else:
            summary = f"修改了自動化規則{audit.quote(row['name'])}"
        b, a = audit.diff_fields(_snap(current), _snap(row))
        if not b:
            b, a = {"description": "（舊設定）"}, {"description": "已修改觸發、條件或動作"}
        _audit_rule(conn, ctx, row, "update", summary, b, a, t)
        return rule_to_dict(conn, row)


@router.delete("/{id}")
async def delete_rule(request: Request, id: str):
    ctx = get_ctx(request)
    rid = parse_id(id)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        current = _find(conn, rid)
        _check_scope_permission(ctx, current["scope"], current)
        t = ctx.now()
        _audit_rule(conn, ctx, current, "delete", f"刪除了自動化規則{audit.quote(current['name'])}", _snap(current), None, t)
        conn.execute("DELETE FROM automation_rules WHERE id = ?", (rid,))
        record_change(conn, "automation", rid, "delete", uid, t)
    return {"ok": True}
