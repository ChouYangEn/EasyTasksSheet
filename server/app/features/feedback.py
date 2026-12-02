"""/api/feedback：回報箱（docs/design/report-box.md）。

所有成員可讀、可新增回報；編輯 / 刪除 / 標記已解決限回報者本人或具 `feedback.manage`（預設管理者以上）。
「轉成任務」需 `feedback.manage` 與 `tasks.edit`：同一個 transaction 建立任務、寫稽核、把回報標記為已轉任務並連到該任務。

status 由後端推導：resolved 優先；否則有關聯任務（task_id）即 converted，其餘 open。
舊版的排程日（scheduled_date）保留不動，只用來顯示「原排程」與轉任務時預填到期日；舊的 scheduled 狀態由 0024 改為 open。
刪除為實際刪除。
"""

from __future__ import annotations

import re
import sqlite3
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import AfterValidator, BaseModel, StringConstraints

from .. import audit_events
from ..changes import record_change
from ..context import get_ctx
from ..db import row_to_dict
from ..errors import bad_request, conflict, forbidden, not_found, validation_error
from ..permissions import can, denied
from ..schemas import DATE_PATTERN, DateString, DbId, Title
from ..validate import parse_id, present, read_json
from .tasks import insert_task, task_out

router = APIRouter()

NOT_FOUND = "此項目不存在或已被刪除"
NOT_OWNER = "只能修改自己回報的項目（管理者可處理所有回報）"
FEEDBACK_KINDS = ("problem", "feedback")
FEEDBACK_STATUSES = ("open", "converted", "resolved")

FeedbackKind = Literal["problem", "feedback"]


def _check_calendar_date(s: str) -> str:
    """合法的日曆日期（YYYY-MM-DD 且確實存在，例如排除 2026-02-30）"""
    try:
        date.fromisoformat(s)
    except ValueError:
        raise ValueError("日期不存在") from None
    return s


CalendarDate = Annotated[DateString, AfterValidator(_check_calendar_date)]
Body = Annotated[str, StringConstraints(max_length=20_000)]


class FeedbackCreateInput(BaseModel):
    model_config = {"extra": "ignore"}
    kind: FeedbackKind
    title: Title
    body: Body = None  # type: ignore[assignment]
    projectId: DbId | None = None
    assigneeId: DbId | None = None
    #: 舊版排程日（保留相容；介面已不再設定）
    scheduledDate: CalendarDate | None = None


class FeedbackUpdateInput(BaseModel):
    """PATCH 只送改動欄位；status 不可直接寫入，由 resolved 與是否已轉任務推導"""

    model_config = {"extra": "ignore"}
    kind: FeedbackKind = None  # type: ignore[assignment]
    title: Title = None  # type: ignore[assignment]
    body: Body = None  # type: ignore[assignment]
    projectId: DbId | None = None
    assigneeId: DbId | None = None
    scheduledDate: CalendarDate | None = None
    resolved: bool = None  # type: ignore[assignment]


class FeedbackConvertInput(BaseModel):
    """POST /api/feedback/:id/convert：建立任務的內容（標題、描述預設帶入回報內容，由前端預填、可修改）"""

    model_config = {"extra": "ignore"}
    title: Title
    description: Body = None  # type: ignore[assignment]
    projectId: DbId = None  # type: ignore[assignment]
    assigneeId: DbId | None = None
    startDate: CalendarDate | None = None
    dueDate: CalendarDate | None = None


class FeedbackUnconvertInput(BaseModel):
    """POST /api/feedback/:id/unconvert（復原「轉成任務」）：deleteTask = 一併軟刪除轉出的任務"""

    model_config = {"extra": "ignore"}
    deleteTask: bool = False


_COLUMNS = {
    "kind": "kind",
    "title": "title",
    "body": "body",
    "projectId": "project_id",
    "assigneeId": "assignee_id",
    "scheduledDate": "scheduled_date",
}

#: 回報 + 關聯任務的標題 / 是否已刪除 + 回報者名稱（清單、單筆、任務詳情的「來自回報箱」共用）
_SELECT = (
    "SELECT f.*, t.title AS task_title, t.deleted_at AS task_deleted_at, u.display_name AS reporter_name "
    "FROM feedback_items f LEFT JOIN tasks t ON t.id = f.task_id LEFT JOIN users u ON u.id = f.reporter_id"
)


def derive_feedback_status(resolved: bool, task_id: int | None) -> str:
    """由「是否已解決」與是否已轉任務推導狀態"""
    if resolved:
        return "resolved"
    return "converted" if task_id is not None else "open"


def _out(row: sqlite3.Row | None) -> dict[str, Any] | None:
    out = row_to_dict(row, exclude=("task_deleted_at",))
    if out is None or row is None:
        return out
    if row["task_id"] is None:
        out["taskTitle"] = None
    out["taskDeleted"] = row["task_id"] is not None and (row["task_title"] is None or row["task_deleted_at"] is not None)
    return out


def _check_refs(conn: sqlite3.Connection, fields: dict[str, Any]) -> None:
    """外鍵欄位需指向存在的資料，否則回 400"""
    if fields.get("projectId") is not None and not conn.execute(
        "SELECT 1 FROM projects WHERE id = ?", (fields["projectId"],)
    ).fetchone():
        raise bad_request("專案不存在")
    if fields.get("assigneeId") is not None and not conn.execute(
        "SELECT 1 FROM users WHERE id = ?", (fields["assigneeId"],)
    ).fetchone():
        raise bad_request("負責人不存在")


def _find(conn: sqlite3.Connection, item_id: int) -> sqlite3.Row | None:
    return conn.execute(f"{_SELECT} WHERE f.id = ?", (item_id,)).fetchone()


def _enum_list(name: str, raw: str, allowed: tuple[str, ...]) -> list[str]:
    values = [v for v in raw.split(",") if v]
    for i, v in enumerate(values):
        if v not in allowed:
            raise validation_error(
                [{"path": [name, i], "message": f"須為 {' | '.join(allowed)}", "code": "invalid_enum_value"}]
            )
    return values


def _check_owner(ctx: Any, row: sqlite3.Row) -> None:
    """編輯 / 刪除 / 解決：回報者本人或具 feedback.manage"""
    if row["reporter_id"] == ctx.user["id"] or can(ctx.user, "feedback.manage", ctx.db):
        return
    raise forbidden(NOT_OWNER)


@router.get("")
async def list_feedback(request: Request):
    """篩選：kind、status 皆為逗號分隔多值；from / to 限制（舊）排程日區間（含）；taskId = 由該任務轉出的回報"""
    qp = request.query_params
    conds: list[str] = []
    params: list[Any] = []
    for name, column, allowed in (("kind", "f.kind", FEEDBACK_KINDS), ("status", "f.status", FEEDBACK_STATUSES)):
        raw = qp.get(name)
        if raw is None:
            continue
        values = _enum_list(name, raw, allowed)
        if values:
            conds.append(f"{column} IN ({','.join('?' * len(values))})")
            params.extend(values)
    for name, op in (("from", ">="), ("to", "<=")):
        raw = qp.get(name)
        if raw is None:
            continue
        if not re.fullmatch(DATE_PATTERN, raw):
            raise validation_error([{"path": [name], "message": "日期格式須為 YYYY-MM-DD", "code": "invalid_string"}])
        conds.append(f"f.scheduled_date {op} ?")
        params.append(raw)
    raw_task = qp.get("taskId")
    if raw_task is not None:
        conds.append("f.task_id = ?")
        params.append(parse_id(raw_task))
    where = f"WHERE {' AND '.join(conds)}" if conds else ""
    rows = get_ctx(request).db.all(f"{_SELECT} {where} ORDER BY f.created_at DESC, f.id DESC", tuple(params))
    return [_out(r) for r in rows]


@router.post("")
async def create_feedback(request: Request):
    ctx = get_ctx(request)
    data = await read_json(request, FeedbackCreateInput)
    fields = present(data)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        _check_refs(conn, fields)
        t = ctx.now()
        sets = {_COLUMNS[k]: v for k, v in fields.items()}
        sets.update(
            status=derive_feedback_status(False, None),
            reporter_id=uid,
            updated_by=uid,
            created_at=t,
            updated_at=t,
        )
        cur = conn.execute(
            f"INSERT INTO feedback_items ({', '.join(sets)}) VALUES ({', '.join('?' * len(sets))})",
            tuple(sets.values()),
        )
        fid = int(cur.lastrowid)  # type: ignore[arg-type]
        record_change(conn, "feedback", fid, "create", uid, t)
        row = _find(conn, fid)
    return JSONResponse(_out(row), status_code=201)


@router.get("/{id}")
async def get_feedback(request: Request, id: str):
    ctx = get_ctx(request)
    fid = parse_id(id)
    with ctx.db.lock:
        row = _find(ctx.db.conn, fid)
    if row is None:
        raise not_found(NOT_FOUND)
    return _out(row)


@router.patch("/{id}")
async def update_feedback(request: Request, id: str):
    ctx = get_ctx(request)
    fid = parse_id(id)
    data = await read_json(request, FeedbackUpdateInput)
    fields = present(data)
    resolved = fields.pop("resolved", None)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        current = _find(conn, fid)
        if current is None:
            raise not_found(NOT_FOUND)
        _check_owner(ctx, current)
        _check_refs(conn, fields)
        is_resolved = resolved if resolved is not None else current["status"] == "resolved"
        t = ctx.now()
        sets = {_COLUMNS[k]: v for k, v in fields.items()}
        sets.update(status=derive_feedback_status(is_resolved, current["task_id"]), updated_by=uid, updated_at=t)
        conn.execute(
            f"UPDATE feedback_items SET {', '.join(f'{c} = ?' for c in sets)} WHERE id = ?", (*sets.values(), fid)
        )
        record_change(conn, "feedback", fid, "update", uid, t)
        row = _find(conn, fid)
    return _out(row)


@router.delete("/{id}")
async def delete_feedback(request: Request, id: str):
    ctx = get_ctx(request)
    fid = parse_id(id)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        current = _find(conn, fid)
        if current is None:
            raise not_found(NOT_FOUND)
        _check_owner(ctx, current)
        conn.execute("DELETE FROM feedback_items WHERE id = ?", (fid,))
        record_change(conn, "feedback", fid, "delete", uid, ctx.now())
    return {"ok": True}


@router.post("/{id}/convert")
async def convert_feedback(request: Request, id: str):
    """回報 → 任務（同一個 transaction）：建立任務（寫稽核、執行自動化）、回報標記為已轉任務並連到該任務。
    已轉成任務（且任務仍在）→ 409；關聯的任務已被刪除時可以重新轉換。"""
    ctx = get_ctx(request)
    if not can(ctx.user, "feedback.manage", ctx.db) or not can(ctx.user, "tasks.edit", ctx.db):
        raise denied()
    fid = parse_id(id)
    data = await read_json(request, FeedbackConvertInput)
    fields = present(data)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        current = _find(conn, fid)
        if current is None:
            raise not_found(NOT_FOUND)
        if current["task_id"] is not None and current["task_title"] is not None and current["task_deleted_at"] is None:
            raise conflict("這則回報已轉成任務")
        t = ctx.now()
        # 日期送 null 等同不設定；負責人 null = 未指派
        task_fields = {k: v for k, v in fields.items() if v is not None or k == "assigneeId"}
        note = f"從回報箱轉成任務（回報：「{current['title']}」，回報人：{current['reporter_name'] or '—'}）"
        tid, auto = insert_task(conn, ctx.user, task_fields, None, t, audit_note=note)
        conn.execute(
            "UPDATE feedback_items SET task_id = ?, converted_at = ?, converted_by = ?, status = ?, "
            "updated_by = ?, updated_at = ? WHERE id = ?",
            (tid, t, uid, derive_feedback_status(current["status"] == "resolved", tid), uid, t, fid),
        )
        record_change(conn, "feedback", fid, "update", uid, t)
        out = {"feedback": _out(_find(conn, fid)), "task": task_out(conn, tid, uid, t)}
    auto.run_after_commit(ctx.db)
    return JSONResponse(out, status_code=201)


@router.post("/{id}/unconvert")
async def unconvert_feedback(request: Request, id: str):
    """取消「轉成任務」（復原用）：清除關聯、回到待處理；deleteTask 時一併軟刪除轉出的任務（寫稽核）。"""
    ctx = get_ctx(request)
    if not can(ctx.user, "feedback.manage", ctx.db):
        raise denied()
    fid = parse_id(id)
    data = await read_json(request, FeedbackUnconvertInput)
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        current = _find(conn, fid)
        if current is None:
            raise not_found(NOT_FOUND)
        t = ctx.now()
        tid = current["task_id"]
        if data.deleteTask and tid is not None:
            if not can(ctx.user, "tasks.edit", ctx.db):
                raise denied()
            task = conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (tid,)).fetchone()
            if task is not None:
                conn.execute(
                    "UPDATE tasks SET deleted_at = ?, updated_by = ?, updated_at = ? WHERE id = ?", (t, uid, t, tid)
                )
                record_change(conn, "task", tid, "delete", uid, t)
                audit_events.task_deleted(conn, ctx.user, task, t)
        conn.execute(
            "UPDATE feedback_items SET task_id = NULL, converted_at = NULL, converted_by = NULL, status = ?, "
            "updated_by = ?, updated_at = ? WHERE id = ?",
            (derive_feedback_status(current["status"] == "resolved", None), uid, t, fid),
        )
        record_change(conn, "feedback", fid, "update", uid, t)
        row = _find(conn, fid)
    return _out(row)
