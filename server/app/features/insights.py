"""/api/insights：團隊排程頁（需要留意 + 每人每週負載）。需 insights.view。

規格見 docs/design/admin-oversight.md §4.4；計算在 insights_compute.py（純函式）。
一次鎖內讀取狀態、成員、未刪除的任務、依賴圖與最後留言時間，不逐筆查詢。
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from ..config import config
from ..context import get_ctx
from ..db import rows_to_dicts
from ..dependency_calc import Edge, downstream_counts, today_local
from ..insights_compute import compute_insights, parse_weeks
from ..permissions import require
from ..task_focus import last_comment_times, status_categories
from .dependencies import _project, apply_projection_fields, build_dependency_edges

router = APIRouter()

_TASK_SELECT = (
    "SELECT id, title, status_id, assignee_id, project_id, start_date, due_date, estimate_hours, progress, updated_at "
    "FROM tasks WHERE deleted_at IS NULL ORDER BY id"
)


@router.get("", dependencies=[Depends(require("insights.view"))])
async def get_insights(request: Request):
    ctx = get_ctx(request)
    weeks = parse_weeks(request.query_params.get("weeks"))
    now = ctx.now()
    today = today_local(now)
    with ctx.db.lock:
        conn = ctx.db.conn
        categories = status_categories(conn)
        users = [
            {"id": r[0], "username": r[1], "displayName": r[2], "isActive": bool(r[3]), "inOverview": bool(r[4])}
            for r in conn.execute("SELECT id, username, display_name, is_active, in_overview FROM users")
        ]
        tasks = rows_to_dicts(conn.execute(_TASK_SELECT).fetchall())
        graph_tasks, deps, proj = _project(conn, today)
        last_comments = last_comment_times(conn)
    tasks = apply_projection_fields(tasks, proj)
    edges = build_dependency_edges(graph_tasks, deps, proj)
    downstream = downstream_counts(Edge(e["blockerId"], e["blockedId"], e["lagDays"]) for e in edges)
    return compute_insights(
        categories=categories,
        users=users,
        tasks=tasks,
        edge_states=edges,
        downstream=downstream,
        last_comments=last_comments,
        today=today,
        now=now,
        time_zone=config.TZ,
        weeks=weeks,
    )
