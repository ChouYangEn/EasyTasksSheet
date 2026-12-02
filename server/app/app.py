"""建立 FastAPI app。所有 feature router 在此一次掛好；各軌道只需修改自己的 features/<name>.py。"""

from __future__ import annotations

import asyncio
import contextlib
import time
from pathlib import Path
from typing import Any, Callable

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse

from .config import config
from .db import Database
from .errors import HttpError, error_body, error_response, install_error_handlers
from .permissions import guard_write
from .security import csrf_check, require_session
from .settings import auth_settings_from
from .stub import ALL_METHODS
from .features import admin, auth, data_admin, eng, feedback, overview, personal, profile, projects, properties, sync, tasks, users
from .features import permissions_admin
from .features import eng_attach
from .features import presence
from .features import sync_push
from .features import eng_paste, eng_status
from .features import task_relations
from .features import dependencies
from .features import task_checklist
from .features import audit_log
from .features import task_comments
from .features import site_pack
from .features import automations
from .features import insights
from .features import notifications
from .features import inbox
from . import automation_schedule, background as background_jobs, notify_dispatch
from .notify_send import Senders, origin_hosts

#: 不需登入的路由。/api/eng/worktrees/report 由端點自行以 WORKTREE_REPORT_TOKEN 驗證（仍受 CSRF 檢查約束）
PUBLIC_PATHS = {
    "/api/health",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/eng/worktrees/report",
    # 多台電腦同步：以同步來源金鑰驗證（server/app/features/sync_push.py）
    "/api/sync/push",
    # 整站搬家包：狀態查詢與「全新 server」的還原（後端自行檢查只在全新時可用）
    "/api/setup/status",
    "/api/setup/restore",
}


def _real_now() -> int:
    return int(time.time() * 1000)


def create_app(
    db: Database,
    now: Callable[[], int] | None = None,
    settings: dict[str, Any] | None = None,
    static_dir: str | None = None,
    base_path: str = "",
    background: bool = False,
) -> FastAPI:
    """建立 app。now：可注入時鐘（unix ms）；settings：AuthSettings 欄位覆寫（測試用）；
    static_dir：正式模式提供前端靜態檔與 SPA fallback 的目錄（None = 不提供）；
    base_path：子路徑前綴（BASE_PATH，例如 /easytasks；空 = 根目錄）；
    background：啟動常駐的背景迴圈（background.py：通知發送、自動化的日期觸發排程）。正式進入點 main.py 為 True；
    測試建立的 app 不啟動，改直接呼叫 Dispatcher.tick() / Scheduler.tick()。"""

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):  # type: ignore[no-untyped-def]
        task = None
        jobs: list[background_jobs.Job] = []
        if background and config.NOTIFY_ENABLED:
            dispatcher = notify_dispatch.Dispatcher(
                app.state.db, lambda: app.state.now(), lambda: app.state.notify_senders, app.state.notify_dispatch_settings
            )
            jobs.append(notify_dispatch.background_job(dispatcher))
        if background and config.AUTOMATION_SCHEDULE_ENABLED:
            scheduler = automation_schedule.Scheduler(
                app.state.db, lambda: app.state.now(), app.state.automation_schedule_settings
            )
            jobs.append(automation_schedule.background_job(scheduler))
        if jobs:
            task = asyncio.create_task(background_jobs.run_jobs(jobs))
        try:
            yield
        finally:
            if task is not None:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.db = db
    app.state.now = now or _real_now
    # 通知串聯（docs/design/notifications.md）：測試可換成假的發送器
    app.state.notify_senders = Senders(
        allow_private=config.NOTIFY_WEBHOOK_ALLOW_PRIVATE,
        self_hosts=origin_hosts(config.APP_ORIGIN, config.PUBLIC_BASE_URL),
    )
    app.state.notify_dispatch_settings = notify_dispatch.DispatchSettings()
    # 自動化的日期觸發（docs/design/automations.md §13）：排程設定；test_clock 僅限 E2E（允許「立即檢查」指定假時間）
    app.state.automation_schedule_settings = automation_schedule.ScheduleSettings()
    app.state.automation_schedule_enabled = background and config.AUTOMATION_SCHEDULE_ENABLED
    app.state.automation_test_clock = config.AUTOMATION_TEST_CLOCK
    app.state.settings = auth_settings_from(config).with_overrides(**(settings or {}))
    install_error_handlers(app)

    @app.middleware("http")
    async def api_guard(request: Request, call_next):  # type: ignore[no-untyped-def]
        # 與路由器比對同一個值（scope["path"]：已解碼、不含 root_path / query）；request.url.path 會重新編碼，
        # 兩者不一致時可能讓授權判斷與實際命中的路由不同
        path = request.scope["path"]
        if path == "/api" or path.startswith("/api/"):
            st = request.app.state
            try:
                csrf_check(request, st.settings)
                if path not in PUBLIC_PATHS:
                    user, session = require_session(st.db, st.settings, request, st.now())
                    request.state.user = user
                    request.state.session = session
                    # 一般協作權限（任務、回饋…）依權限設定的有效矩陣檢查（server/app/permissions.py）
                    denied = guard_write(user, request.method, path, st.db)
                    if denied is not None:
                        raise denied
            except HttpError as err:
                return error_response(err)
        return await call_next(request)

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "time": app.state.now()}

    app.include_router(auth.router, prefix="/api/auth")
    app.include_router(users.router, prefix="/api/users")
    app.include_router(profile.router, prefix="/api/profile")
    app.include_router(projects.router, prefix="/api/projects")
    app.include_router(projects.statuses_router, prefix="/api/statuses")
    # 任務依賴 / 延遲鏈：須在 tasks.router 之前（/api/tasks/delay-chains 不可被 /{id} 攔截）
    app.include_router(dependencies.router, prefix="/api/tasks")
    app.include_router(tasks.router, prefix="/api/tasks")
    app.include_router(task_relations.router, prefix="/api/tasks")
    app.include_router(task_checklist.router, prefix="/api/tasks")
    app.include_router(audit_log.task_router, prefix="/api/tasks")
    app.include_router(task_comments.router, prefix="/api/tasks")
    app.include_router(automations.task_router, prefix="/api/tasks")
    app.include_router(automations.router, prefix="/api/automations")
    app.include_router(properties.router, prefix="/api/properties")
    app.include_router(overview.router, prefix="/api/overview")
    app.include_router(feedback.router, prefix="/api/feedback")
    app.include_router(personal.router, prefix="/api/personal")
    app.include_router(eng.router, prefix="/api/eng")
    app.include_router(eng_status.router, prefix="/api/eng")
    app.include_router(eng_paste.router, prefix="/api/eng")
    app.include_router(eng_attach.router, prefix="/api/eng")
    app.include_router(eng_attach.files_router, prefix="/api/attachments")
    # 須在 admin.router 之前：admin 有 /api/admin/* 的 fallback
    app.include_router(site_pack.setup_router, prefix="/api/setup")
    app.include_router(site_pack.admin_router, prefix="/api/admin/data/pack")
    app.include_router(data_admin.router, prefix="/api/admin/data")
    app.include_router(permissions_admin.router, prefix="/api/admin/permissions")
    app.include_router(sync_push.admin_router, prefix="/api/admin/sync")
    app.include_router(audit_log.router, prefix="/api/admin/audit")
    app.include_router(sync_push.push_router, prefix="/api/sync")
    app.include_router(notifications.admin_router, prefix="/api/admin/integrations")
    app.include_router(admin.router, prefix="/api/admin")
    app.include_router(sync.changes_router, prefix="/api/changes")
    app.include_router(sync.events_router, prefix="/api/events")
    app.include_router(presence.router, prefix="/api/presence")
    app.include_router(insights.router, prefix="/api/insights")
    app.include_router(notifications.router, prefix="/api/notifications")
    # 站內通知中心（只讀寫自己的通知）
    app.include_router(inbox.router, prefix="/api/inbox")

    # 未知的 /api/* 一律回 JSON 404（放在所有 API 之後、SPA fallback 之前）
    async def api_not_found() -> JSONResponse:
        return JSONResponse(error_body("NOT_FOUND", "找不到 API"), status_code=404)

    app.add_api_route("/api", api_not_found, methods=ALL_METHODS, include_in_schema=False)
    app.add_api_route("/api/{rest:path}", api_not_found, methods=ALL_METHODS, include_in_schema=False)

    if static_dir is not None:
        _mount_spa(app, Path(static_dir))
    if base_path:
        # 最外層：先去掉子路徑前綴，內部所有路由與檢查仍以 /api/... 為準
        app.add_middleware(StripBasePath, base_path=base_path)
    return app


class StripBasePath:
    """子路徑部署（BASE_PATH=/easytasks）：請求路徑若帶前綴就去掉。

    nginx 以 `proxy_pass http://127.0.0.1:PORT/;`（結尾斜線）轉發時前綴已被去掉，這裡不做任何事；
    直接連後端（http://127.0.0.1:PORT/easytasks/）或 proxy_pass 不去前綴時，由這裡去掉。兩種都能用。
    """

    def __init__(self, app: Any, base_path: str) -> None:
        self.app = app
        self.base = base_path

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] in ("http", "websocket"):
            path: str = scope.get("path", "")
            if path == self.base or path.startswith(self.base + "/"):
                scope = dict(scope)
                scope["path"] = path[len(self.base) :] or "/"
                raw = scope.get("raw_path")
                if isinstance(raw, bytes | bytearray) and raw.startswith(self.base.encode()):
                    scope["raw_path"] = bytes(raw[len(self.base) :]) or b"/"
        await self.app(scope, receive, send)


def _mount_spa(app: FastAPI, root: Path) -> None:
    """正式模式：同一行程提供前端靜態檔，非 /api 路徑回退到 index.html（SPA）"""
    root = root.resolve()
    index_html = (root / "index.html").read_text(encoding="utf-8")

    async def spa(rest: str = ""):  # type: ignore[no-untyped-def]
        if rest:
            candidate = (root / rest).resolve()
            if candidate.is_relative_to(root) and candidate.is_file():
                return FileResponse(candidate)
        return HTMLResponse(index_html)

    app.add_api_route("/", spa, methods=["GET", "HEAD"], include_in_schema=False)
    app.add_api_route("/{rest:path}", spa, methods=["GET", "HEAD"], include_in_schema=False)
