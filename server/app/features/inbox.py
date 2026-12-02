"""站內通知中心 API（docs/design/notifications.md §15）。登入即可；一律只讀寫「自己」的通知，沒有讀別人通知的路徑。

- GET  /api/inbox?before=&after=&unread=1&limit=：通知清單（新到舊；before 載入更多、after 取比某 id 新的）
  回 { items, hasMore, unread, latestId }
- GET  /api/inbox/summary：{ unread, latestId }（頂欄鈴鐺；SSE 收到 notification 流水時重抓）
- POST /api/inbox/read：{ ids: [...] } 或 { taskId } 或 { all: true } → 標為已讀，回 { updated, unread, latestId }

標為已讀不受權限設定的寫入守門（permissions.WRITE_GUARDS 沒有這個路徑）：唯讀成員也能清除自己的未讀。
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import notify_inbox
from ..context import get_ctx
from ..errors import bad_request
from ..validate import ID_MAX, read_json

router = APIRouter()

READ_IDS_MAX = 500


def _int_param(request: Request, name: str, lo: int = 1, hi: int = ID_MAX) -> int | None:
    raw = request.query_params.get(name)
    if raw is None or raw == "":
        return None
    if not raw.isdigit() or not lo <= int(raw) <= hi:
        raise bad_request(f"{name} 必須是 {lo}～{hi} 的整數", {"field": name})
    return int(raw)


def _summary(conn: Any, uid: int) -> dict[str, int]:
    return {"unread": notify_inbox.unread_count(conn, uid), "latestId": notify_inbox.latest_id(conn, uid)}


@router.get("")
async def list_inbox(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    before = _int_param(request, "before")
    after = _int_param(request, "after", lo=0)
    limit = _int_param(request, "limit", hi=notify_inbox.PAGE_MAX) or 20
    unread_only = request.query_params.get("unread") in ("1", "true")
    uid = ctx.user["id"]
    with ctx.db.lock:
        conn = ctx.db.conn
        items, has_more = notify_inbox.list_items(
            conn, uid, before=before, after=after, unread_only=unread_only, limit=limit
        )
        return {"items": items, "hasMore": has_more, **_summary(conn, uid)}


@router.get("/summary")
async def inbox_summary(request: Request) -> dict[str, int]:
    ctx = get_ctx(request)
    with ctx.db.lock:
        return _summary(ctx.db.conn, ctx.user["id"])


class ReadInput(BaseModel):
    model_config = {"extra": "forbid"}
    ids: Annotated[list[Annotated[int, Field(ge=1, le=ID_MAX)]], Field(max_length=READ_IDS_MAX)] | None = None
    taskId: Annotated[int, Field(ge=1, le=ID_MAX)] | None = None
    all: bool = False


@router.post("/read")
async def mark_read(request: Request) -> dict[str, int]:
    ctx = get_ctx(request)
    data = await read_json(request, ReadInput)
    if not data.all and data.taskId is None and not data.ids:
        raise bad_request("請指定要標為已讀的通知")
    uid = ctx.user["id"]
    with ctx.db.tx() as conn:
        n = notify_inbox.mark_read(conn, uid, ctx.now(), ids=data.ids, task_id=data.taskId, all_=data.all)
        return {"updated": n, **_summary(conn, uid)}
