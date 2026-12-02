"""通知串聯的 API（docs/design/notifications.md）。

router（/api/notifications，登入即可、只能改自己）：
- GET / PATCH /prefs：自己的 email 與通知偏好（每類事件分別選站內 / Email、Email 即時 / 每日摘要 / 關閉、提醒時間）
- POST /test：寄一封測試信給自己（每人 10 分鐘 3 次）
- GET /channels：頻道清單（只有名稱與種類，給自動化規則的「貼到頻道」選用）

admin_router（/api/admin/integrations，需 integrations.manage，預設只有 root）：
- GET：寄信設定、頻道、全站設定、今日用量
- PUT /email、POST /email/test：SMTP 設定與測試信
- PUT /settings：全站設定（附上留言內文）
- POST / PATCH / DELETE /channels[/{id}]、POST /channels/{id}/test：頻道 webhook
- GET /outbox、POST /outbox/{id}/retry：發送紀錄與手動重送

機密（SMTP 密碼、webhook 網址、簽章密鑰）一律 AES-GCM 加密存資料庫，API 永遠不回傳，只回遮罩提示；
修改時沒帶新值就沿用舊值。測試信 / 測試訊息在執行緒池送出，不持有資料庫鎖。
"""

from __future__ import annotations

import json
import re
import secrets
import sqlite3
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, StringConstraints
from starlette.concurrency import run_in_threadpool

from .. import audit, audit_events, notify, notify_actions, notify_events, notify_secrets  # noqa: F401（登錄事件訂閱與動作）
from .. import notify_render as render
from ..changes import record_change
from ..context import Ctx, get_ctx
from ..errors import HttpError, bad_request, not_found, too_many_requests
from ..notify_dispatch import PAUSE_UNTIL_RETESTED, daily_usage, decrypt_secret, secret_key, smtp_config, wake
from ..notify_send import SECURITIES, SendError, Senders, build_email, check_channel_url, signed_headers
from ..permissions import require
from ..validate import parse_id, read_json

router = APIRouter()
admin_router = APIRouter()

TEST_LIMIT = 3
TEST_WINDOW_MS = 10 * 60_000
OUTBOX_LIMIT = 200
_HOST_RE = re.compile(r"^[A-Za-z0-9.-]{1,253}$|^\[?[0-9A-Fa-f:.]+\]?$")


def _senders(request: Request) -> Senders:
    return request.app.state.notify_senders  # type: ignore[no-any-return]


def _field(message: str, field: str) -> HttpError:
    return bad_request(message, {"field": field})


def _store_secret(ctx: Ctx, plaintext: str) -> str:
    return notify_secrets.encrypt(secret_key(ctx.db), plaintext)


def _usable(ctx: Ctx, row: sqlite3.Row) -> bool:
    """機密解得開嗎（還原到新機器後會解不開：需要重新輸入）"""
    if not row["secret_enc"]:
        return True
    try:
        decrypt_secret(ctx.db, row)
        return True
    except notify_secrets.SecretUnavailable:
        return False


# ── 個人 ─────────────────────────────────────────────────


class PrefsInput(BaseModel):
    model_config = {"extra": "forbid"}
    email: Annotated[str, StringConstraints(max_length=254)] | None = None
    emailMode: Literal["instant", "digest", "off"] = None  # type: ignore[assignment]
    events: dict[str, bool] = None  # type: ignore[assignment]
    inboxEvents: dict[str, bool] = None  # type: ignore[assignment]
    digestHour: Annotated[int, Field(ge=0, le=23)] = None  # type: ignore[assignment]


def _prefs_out(conn: sqlite3.Connection, user_id: int) -> dict[str, Any]:
    u = conn.execute("SELECT email FROM users WHERE id = ?", (user_id,)).fetchone()
    p = notify.load_prefs(conn, [user_id])[user_id]
    return {
        "email": u["email"] if u is not None else None,
        "emailMode": p.email_mode,
        "events": p.events_full(),
        "inboxEvents": p.inbox_events_full(),
        "digestHour": p.digest_hour,
        "emailConfigured": notify.email_ready(conn),
        "enabled": notify.RUNTIME.enabled,
    }


@router.get("/prefs")
async def get_prefs(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    with ctx.db.lock:
        return _prefs_out(ctx.db.conn, ctx.user["id"])


@router.patch("/prefs")
async def update_prefs(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    data = await read_json(request, PrefsInput)
    sets = data.model_fields_set
    uid = ctx.user["id"]
    email: str | None = None
    if "email" in sets:
        try:
            email = notify.normalize_email(data.email)
        except ValueError as e:
            raise _field(str(e), "email") from None
    for key in ("events", "inboxEvents"):
        if key in sets:
            unknown = [k for k in getattr(data, key) if k not in notify.EVENT_DEFAULTS]
            if unknown:
                raise _field(f"不認得的通知項目：{unknown[0]}", key)
    t = ctx.now()
    with ctx.db.tx() as conn:
        if "email" in sets:
            before = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
            if before["email"] != email:
                conn.execute("UPDATE users SET email = ?, updated_at = ? WHERE id = ?", (email, t, uid))
                record_change(conn, "user", uid, "update", uid, t)
                after = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
                audit_events.profile_updated(conn, after, before, after, t)
        if sets - {"email"}:
            cur = notify.load_prefs(conn, [uid])[uid]
            events, inbox_events = dict(cur.events), dict(cur.inbox_events)
            # 只存與預設不同的鍵
            for key, target in (("events", events), ("inboxEvents", inbox_events)):
                if key in sets:
                    for k, v in getattr(data, key).items():
                        if v == notify.EVENT_DEFAULTS[k]:
                            target.pop(k, None)
                        else:
                            target[k] = v
            mode = data.emailMode if "emailMode" in sets else cur.email_mode
            hour = data.digestHour if "digestHour" in sets else cur.digest_hour
            conn.execute(
                "INSERT INTO notification_prefs (user_id, email_mode, events, inbox_events, digest_hour, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(user_id) DO UPDATE SET email_mode = excluded.email_mode, events = excluded.events, "
                "inbox_events = excluded.inbox_events, digest_hour = excluded.digest_hour, updated_at = excluded.updated_at",
                (uid, mode, json.dumps(events), json.dumps(inbox_events), hour, t),
            )
            if mode != "instant":
                # 改成每日摘要：尚未寄出的即時通知改併入摘要；關閉：直接略過
                conn.execute(
                    "UPDATE notify_outbox SET status = ? WHERE user_id = ? AND status = 'pending'",
                    ("digest" if mode == "digest" else "skipped", uid),
                )
            if mode == "off":
                conn.execute("UPDATE notify_outbox SET status = 'skipped' WHERE user_id = ? AND status = 'digest'", (uid,))
        return _prefs_out(conn, uid)


def _log_test(
    ctx: Ctx, *, user_id: int | None, channel_id: int | None, title: str, ok: bool, error: str | None, actor: str
) -> None:
    t = ctx.now()
    with ctx.db.tx() as conn:
        conn.execute(
            "INSERT INTO notify_outbox (created_at, event, task_id, actor_id, actor_name, user_id, channel_id, payload, group_key, "
            "not_before, status, attempts, next_attempt_at, last_error, sent_at, batch_id) "
            "VALUES (?, 'test', NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)",
            (
                t,
                ctx.user["id"],
                actor,
                user_id,
                channel_id,
                json.dumps({"title": title, "line": "測試"}, ensure_ascii=False),
                f"test:{secrets.token_hex(6)}",
                t,
                "sent" if ok else "failed",
                t,
                error,
                t if ok else None,
                "test:" + secrets.token_hex(8),
            ),
        )
        if channel_id is not None:
            if ok:
                # 測試成功：解除暫停、清除錯誤
                conn.execute(
                    "UPDATE notify_channels SET paused_until = NULL, fail_count = 0, last_ok_at = ?, last_error = NULL, "
                    "last_error_at = NULL WHERE id = ?",
                    (t, channel_id),
                )
            else:
                conn.execute(
                    "UPDATE notify_channels SET last_error = ?, last_error_at = ? WHERE id = ?", (error, t, channel_id)
                )
    if ok:
        wake()


async def _send_test_mail(ctx: Ctx, request: Request, to: str, user_id: int | None) -> dict[str, Any]:
    ch = ctx.db.one("SELECT * FROM notify_channels WHERE kind = 'email'")
    if ch is None:
        raise bad_request("尚未設定寄信")
    try:
        password = decrypt_secret(ctx.db, ch)
    except notify_secrets.SecretUnavailable:
        raise bad_request("SMTP 密碼無法解密（可能是還原到新機器），請重新輸入密碼後再試") from None
    cfg = smtp_config(ch, password)
    mail = render.test_email(render.public_base())
    msg = build_email(cfg, to, mail.subject, mail.text, mail.html)
    senders = _senders(request)
    error: str | None = None
    try:
        await run_in_threadpool(senders.send_email, cfg, msg)
    except SendError as e:
        error = e.message
    _log_test(ctx, user_id=user_id, channel_id=ch["id"], title=f"測試信 → {to}", ok=error is None, error=error, actor=ctx.user["display_name"])
    return {"ok": error is None, "error": error, "to": to}


@router.post("/test")
async def send_my_test(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    uid = ctx.user["id"]
    t = ctx.now()
    with ctx.db.lock:
        email = ctx.db.conn.execute("SELECT email FROM users WHERE id = ?", (uid,)).fetchone()["email"]
        recent = ctx.db.conn.execute(
            "SELECT count(*) FROM notify_outbox WHERE event = 'test' AND user_id = ? AND created_at > ?", (uid, t - TEST_WINDOW_MS)
        ).fetchone()[0]
        ready = notify.email_ready(ctx.db.conn)
    if not email:
        raise _field("請先填寫並儲存你的 Email", "email")
    if not ready:
        raise bad_request("管理員尚未設定寄信，暫時無法寄出")
    if recent >= TEST_LIMIT:
        raise too_many_requests("測試信寄得太頻繁了，請 10 分鐘後再試")
    return await _send_test_mail(ctx, request, email, uid)


@router.get("/channels")
async def list_channel_names(request: Request) -> list[dict[str, Any]]:
    ctx = get_ctx(request)
    rows = ctx.db.all("SELECT id, kind, name, enabled FROM notify_channels WHERE kind <> 'email' ORDER BY id")
    return [{"id": r["id"], "kind": r["kind"], "name": r["name"], "enabled": bool(r["enabled"])} for r in rows]


# ── 後台：寄信設定 ───────────────────────────────────────

_manage = Depends(require("integrations.manage"))


def _paused(row: sqlite3.Row, t: int) -> bool:
    return bool(row["paused_until"] and row["paused_until"] > t)


def _email_out(ctx: Ctx, row: sqlite3.Row | None, t: int) -> dict[str, Any]:
    if row is None:
        return {"configured": False}
    c = notify.channel_config(row)
    return {
        "configured": True,
        "id": row["id"],
        "enabled": bool(row["enabled"]),
        "host": c.get("host") or "",
        "port": c.get("port") or 587,
        "security": c.get("security") or "starttls",
        "username": c.get("username") or "",
        "fromAddress": c.get("fromAddress") or "",
        "fromName": c.get("fromName") or "",
        "hasPassword": bool(row["secret_enc"]),
        "secretHint": row["secret_hint"],
        "needsSecret": not _usable(ctx, row),
        "paused": _paused(row, t),
        "pausedUntil": row["paused_until"],
        "lastOkAt": row["last_ok_at"],
        "lastError": row["last_error"],
        "lastErrorAt": row["last_error_at"],
        "updatedAt": row["updated_at"],
    }


def _url_hint(url: str) -> str:
    from urllib.parse import urlsplit

    try:
        host = urlsplit(url).hostname or ""
    except ValueError:
        host = ""
    return f"{host}/…{url.strip()[-4:]}" if host else notify_secrets.hint(url)


def _channel_out(ctx: Ctx, row: sqlite3.Row, t: int, used: dict[int, int]) -> dict[str, Any]:
    c = notify.channel_config(row)
    return {
        "id": row["id"],
        "kind": row["kind"],
        "name": row["name"],
        "enabled": bool(row["enabled"]),
        "urlHint": row["secret_hint"],
        "hasSigningSecret": bool(c.get("signingSecretEnc")),
        "needsSecret": not _usable(ctx, row),
        "paused": _paused(row, t),
        "pausedUntil": row["paused_until"],
        "failCount": row["fail_count"],
        "lastOkAt": row["last_ok_at"],
        "lastError": row["last_error"],
        "lastErrorAt": row["last_error_at"],
        "usedByRules": used.get(row["id"], 0),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _rules_using_channels(conn: sqlite3.Connection) -> dict[int, int]:
    out: dict[int, int] = {}
    for r in conn.execute("SELECT actions FROM automation_rules"):
        try:
            acts = json.loads(r[0] or "[]")
        except ValueError:
            continue
        for a in acts if isinstance(acts, list) else []:
            if isinstance(a, dict) and a.get("type") == "post_to_channel" and isinstance(a.get("channelId"), int):
                out[a["channelId"]] = out.get(a["channelId"], 0) + 1
    return out


@admin_router.get("")
async def get_integrations(request: Request, ctx: Ctx = _manage) -> dict[str, Any]:
    t = ctx.now()
    senders = _senders(request)
    with ctx.db.lock:
        conn = ctx.db.conn
        used = _rules_using_channels(conn)
        channels = conn.execute("SELECT * FROM notify_channels WHERE kind <> 'email' ORDER BY id").fetchall()
        counts = {
            r["status"]: r["n"]
            for r in conn.execute("SELECT status, count(*) AS n FROM notify_outbox GROUP BY status").fetchall()
        }
        sent_today = daily_usage(conn, t, request.app.state.notify_dispatch_settings.tz)
        cap = request.app.state.notify_dispatch_settings.daily_cap
        members_with_email = conn.execute(
            "SELECT count(*) FROM users WHERE is_active = 1 AND email IS NOT NULL AND email <> ''"
        ).fetchone()[0]
        return {
            "enabled": notify.RUNTIME.enabled,
            "allowPrivate": senders.allow_private,
            "publicBase": render.public_base(),
            "email": _email_out(ctx, notify.email_channel(conn), t),
            "channels": [_channel_out(ctx, r, t, used) for r in channels],
            "settings": {"includeCommentBody": bool(notify.get_setting(conn, "includeCommentBody"))},
            "usage": {
                "sentToday": sent_today,
                "dailyCap": cap,
                "capReached": sent_today >= cap,
                "pending": counts.get("pending", 0) + counts.get("sending", 0),
                "digest": counts.get("digest", 0),
                "failed": counts.get("failed", 0),
                "membersWithEmail": members_with_email,
            },
        }


class EmailInput(BaseModel):
    model_config = {"extra": "forbid"}
    host: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=253)]
    port: Annotated[int, Field(ge=1, le=65535)]
    security: Literal["starttls", "ssl", "none"]
    username: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] = ""
    #: 未送 = 沿用；空字串 = 清除
    password: Annotated[str, StringConstraints(max_length=512)] | None = None
    fromAddress: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] = ""
    fromName: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    enabled: bool = True


@admin_router.put("/email")
async def put_email(request: Request, ctx: Ctx = _manage) -> dict[str, Any]:
    data = await read_json(request, EmailInput)
    if not _HOST_RE.match(data.host):
        raise _field("主機名稱格式不正確", "host")
    if data.security not in SECURITIES:
        raise _field("加密方式不正確", "security")
    from_raw = data.fromAddress or (data.username if "@" in data.username else "")
    try:
        from_addr = notify.normalize_email(from_raw)
    except ValueError:
        raise _field("寄件地址格式不正確", "fromAddress") from None
    if not from_addr:
        raise _field("請填寫寄件地址（用 Gmail 時就是那個 Gmail 帳號）", "fromAddress")
    t = ctx.now()
    with ctx.db.tx() as conn:
        row = notify.email_channel(conn)
        password_given = "password" in data.model_fields_set and data.password is not None
        if password_given:
            pw = data.password.replace(" ", "") if data.host.lower() == "smtp.gmail.com" else data.password  # type: ignore[union-attr]
            secret_enc = _store_secret(ctx, pw) if pw else None
            secret_hint = notify_secrets.hint(pw) if pw else None
        else:
            secret_enc = row["secret_enc"] if row is not None else None
            secret_hint = row["secret_hint"] if row is not None else None
        if data.security == "none" and secret_enc:
            raise _field("未加密的連線不可設定密碼，請改用 STARTTLS（587）或 SSL（465）", "security")
        cfg = {
            "host": data.host,
            "port": data.port,
            "security": data.security,
            "username": data.username,
            "fromAddress": from_addr,
            "fromName": data.fromName or "EasyTasks 通知",
        }
        if row is None:
            cur = conn.execute(
                "INSERT INTO notify_channels (kind, name, config, secret_enc, secret_hint, enabled, created_by, created_at, updated_at) "
                "VALUES ('email', '寄信設定', ?, ?, ?, ?, ?, ?, ?)",
                (json.dumps(cfg, ensure_ascii=False), secret_enc, secret_hint, int(data.enabled), ctx.user["id"], t, t),
            )
            cid = int(cur.lastrowid)  # type: ignore[arg-type]
            action = "create"
        else:
            cid = row["id"]
            # 改了設定就解除暫停（管理員改完通常會按「寄測試信」）
            conn.execute(
                "UPDATE notify_channels SET config = ?, secret_enc = ?, secret_hint = ?, enabled = ?, paused_until = NULL, "
                "fail_count = 0, updated_at = ? WHERE id = ?",
                (json.dumps(cfg, ensure_ascii=False), secret_enc, secret_hint, int(data.enabled), t, cid),
            )
            action = "update"
        audit.record_audit(
            conn,
            actor=ctx.user,
            entity_type="integration",
            entity_id=cid,
            action=action,
            summary=("設定了寄信（SMTP）" if action == "create" else "更新了寄信設定")
            + f"：{data.host}:{data.port}" + ("，並更換密碼" if password_given else ""),
            after={"host": data.host, "port": data.port, "security": data.security, "username": data.username, "enabled": data.enabled},
            entity_label="寄信設定",
            ts=t,
        )
        return _email_out(ctx, notify.email_channel(conn), t)


class EmailTestInput(BaseModel):
    model_config = {"extra": "forbid"}
    to: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] | None = None


@admin_router.post("/email/test")
async def test_email(request: Request, ctx: Ctx = _manage) -> dict[str, Any]:
    data = await read_json(request, EmailTestInput)
    try:
        to = notify.normalize_email(data.to) or notify.normalize_email(
            ctx.db.scalar("SELECT email FROM users WHERE id = ?", (ctx.user["id"],))
        )
    except ValueError:
        raise _field("收件地址格式不正確", "to") from None
    if not to:
        raise _field("請填寫測試信的收件地址", "to")
    return await _send_test_mail(ctx, request, to, None)


class SettingsInput(BaseModel):
    model_config = {"extra": "forbid"}
    includeCommentBody: bool


@admin_router.put("/settings")
async def put_settings(request: Request, ctx: Ctx = _manage) -> dict[str, Any]:
    data = await read_json(request, SettingsInput)
    t = ctx.now()
    with ctx.db.tx() as conn:
        before = bool(notify.get_setting(conn, "includeCommentBody"))
        if before != data.includeCommentBody:
            notify.set_setting(conn, "includeCommentBody", data.includeCommentBody, t)
            audit.record_audit(
                conn,
                actor=ctx.user,
                entity_type="integration",
                entity_id=None,
                action="update",
                summary="通知" + ("開始附上留言內文" if data.includeCommentBody else "不再附上留言內文"),
                before={"includeCommentBody": before},
                after={"includeCommentBody": data.includeCommentBody},
                entity_label="通知設定",
                ts=t,
            )
        return {"includeCommentBody": bool(notify.get_setting(conn, "includeCommentBody"))}


# ── 後台：頻道 ───────────────────────────────────────────

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Url = Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=2048)]
SigningSecret = Annotated[str, StringConstraints(strip_whitespace=True, min_length=16, max_length=200)]


class ChannelCreateInput(BaseModel):
    model_config = {"extra": "forbid"}
    kind: Literal["discord", "slack", "teams", "google_chat", "webhook"]
    name: Name
    url: Url
    signingSecret: SigningSecret | None = None
    enabled: bool = True


class ChannelUpdateInput(BaseModel):
    model_config = {"extra": "forbid"}
    name: Name = None  # type: ignore[assignment]
    url: Url = None  # type: ignore[assignment]
    signingSecret: SigningSecret = None  # type: ignore[assignment]
    enabled: bool = None  # type: ignore[assignment]


def _check_url(request: Request, kind: str, url: str) -> None:
    s = _senders(request)
    try:
        check_channel_url(kind, url, s.allow_private, s.self_hosts)
    except ValueError as e:
        raise _field(str(e), "url") from None


def _channel_row(conn: sqlite3.Connection, cid: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM notify_channels WHERE id = ? AND kind <> 'email'", (cid,)).fetchone()
    if row is None:
        raise not_found("找不到此頻道")
    return row


@admin_router.post("/channels", status_code=201)
async def create_channel(request: Request, ctx: Ctx = _manage) -> dict[str, Any]:
    data = await read_json(request, ChannelCreateInput)
    _check_url(request, data.kind, data.url)
    if data.kind == "webhook" and not data.signingSecret:
        raise _field("通用 webhook 需要簽章密鑰（至少 16 字元，可按「隨機產生」）", "signingSecret")
    t = ctx.now()
    cfg: dict[str, Any] = {}
    if data.kind == "webhook" and data.signingSecret:
        cfg["signingSecretEnc"] = _store_secret(ctx, data.signingSecret)
    with ctx.db.tx() as conn:
        cur = conn.execute(
            "INSERT INTO notify_channels (kind, name, config, secret_enc, secret_hint, enabled, created_by, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (data.kind, data.name, json.dumps(cfg), _store_secret(ctx, data.url), _url_hint(data.url), int(data.enabled), ctx.user["id"], t, t),
        )
        cid = int(cur.lastrowid)  # type: ignore[arg-type]
        audit.record_audit(
            conn,
            actor=ctx.user,
            entity_type="integration",
            entity_id=cid,
            action="create",
            summary=f"新增頻道「{data.name}」（{notify.CHANNEL_KIND_LABELS[data.kind]}）",
            after={"kind": data.kind, "name": data.name, "enabled": data.enabled},
            entity_label=data.name,
            ts=t,
        )
        row = _channel_row(conn, cid)
        return _channel_out(ctx, row, t, {})


@admin_router.patch("/channels/{id}")
async def update_channel(request: Request, id: str, ctx: Ctx = _manage) -> dict[str, Any]:
    cid = parse_id(id)
    data = await read_json(request, ChannelUpdateInput)
    sets = data.model_fields_set
    t = ctx.now()
    with ctx.db.lock:
        row = _channel_row(ctx.db.conn, cid)
    if "url" in sets:
        _check_url(request, row["kind"], data.url)
    with ctx.db.tx() as conn:
        row = _channel_row(conn, cid)
        cols: dict[str, Any] = {}
        changed: list[str] = []
        if "name" in sets and data.name != row["name"]:
            cols["name"] = data.name
            changed.append("名稱")
        if "enabled" in sets and bool(row["enabled"]) != data.enabled:
            cols["enabled"] = int(data.enabled)
            changed.append("啟用" if data.enabled else "停用")
        if "url" in sets:
            cols["secret_enc"] = _store_secret(ctx, data.url)
            cols["secret_hint"] = _url_hint(data.url)
            cols["paused_until"] = None
            cols["fail_count"] = 0
            changed.append("網址")
        if "signingSecret" in sets and row["kind"] == "webhook":
            cfg = notify.channel_config(row)
            cfg["signingSecretEnc"] = _store_secret(ctx, data.signingSecret)
            cols["config"] = json.dumps(cfg)
            changed.append("簽章密鑰")
        if cols:
            cols["updated_at"] = t
            conn.execute(f"UPDATE notify_channels SET {', '.join(f'{k} = ?' for k in cols)} WHERE id = ?", (*cols.values(), cid))
            audit.record_audit(
                conn,
                actor=ctx.user,
                entity_type="integration",
                entity_id=cid,
                action="update",
                summary=f"修改頻道「{data.name if 'name' in cols else row['name']}」：{'、'.join(changed)}",
                entity_label=row["name"],
                ts=t,
            )
        return _channel_out(ctx, _channel_row(conn, cid), t, _rules_using_channels(conn))


@admin_router.delete("/channels/{id}")
async def delete_channel(id: str, ctx: Ctx = _manage) -> dict[str, Any]:
    cid = parse_id(id)
    t = ctx.now()
    with ctx.db.tx() as conn:
        row = _channel_row(conn, cid)
        conn.execute("UPDATE notify_outbox SET status = 'skipped', last_error = '頻道已刪除' WHERE channel_id = ? AND status IN ('pending', 'sending')", (cid,))
        conn.execute("DELETE FROM notify_channels WHERE id = ?", (cid,))
        audit.record_audit(
            conn,
            actor=ctx.user,
            entity_type="integration",
            entity_id=cid,
            action="delete",
            summary=f"刪除頻道「{row['name']}」（{notify.CHANNEL_KIND_LABELS.get(row['kind'], row['kind'])}）",
            before={"kind": row["kind"], "name": row["name"]},
            entity_label=row["name"],
            ts=t,
        )
    return {"ok": True}


@admin_router.post("/channels/{id}/test")
async def test_channel(request: Request, id: str, ctx: Ctx = _manage) -> dict[str, Any]:
    cid = parse_id(id)
    with ctx.db.lock:
        row = _channel_row(ctx.db.conn, cid)
    try:
        url = decrypt_secret(ctx.db, row)
        signing_enc = notify.channel_config(row).get("signingSecretEnc")
        signing = notify_secrets.decrypt(secret_key(ctx.db), signing_enc) if signing_enc else None
    except notify_secrets.SecretUnavailable:
        raise bad_request("網址或簽章密鑰無法解密（可能是還原到新機器），請重新輸入後再試") from None
    if not url:
        raise bad_request("這個頻道沒有設定網址")
    t = ctx.now()
    msg_id = "msg_" + secrets.token_hex(12)
    body = json.dumps(render.test_payload(row["kind"], msg_id, t, render.public_base()), ensure_ascii=False).encode("utf-8")
    headers = signed_headers(signing, msg_id, t // 1000, body) if row["kind"] == "webhook" else {}
    error: str | None = None
    try:
        await run_in_threadpool(_senders(request).post_json, row["kind"], url, body, headers)
    except SendError as e:
        error = e.message
    _log_test(ctx, user_id=None, channel_id=cid, title=f"測試訊息 → {row['name']}", ok=error is None, error=error, actor=ctx.user["display_name"])
    return {"ok": error is None, "error": error}


# ── 後台：發送紀錄 ───────────────────────────────────────

_STATUSES = ("pending", "sending", "sent", "failed", "skipped", "digest")


@admin_router.get("/outbox")
async def list_outbox(request: Request, ctx: Ctx = _manage) -> list[dict[str, Any]]:
    status = request.query_params.get("status")
    where, args = "", []
    if status:
        if status not in _STATUSES:
            raise bad_request("status 不正確")
        where, args = "WHERE o.status = ?", [status]
    rows = ctx.db.all(
        "SELECT o.*, u.display_name AS user_name, c.name AS channel_name, c.kind AS channel_kind FROM notify_outbox o "
        "LEFT JOIN users u ON u.id = o.user_id LEFT JOIN notify_channels c ON c.id = o.channel_id "
        f"{where} ORDER BY o.id DESC LIMIT ?",
        (*args, OUTBOX_LIMIT),
    )
    out = []
    for r in rows:
        try:
            p = json.loads(r["payload"] or "{}")
        except ValueError:
            p = {}
        if r["user_id"] is not None:
            target, target_kind = r["user_name"] or f"成員 #{r['user_id']}", "email"
        elif r["channel_id"] is not None:
            target, target_kind = r["channel_name"] or f"頻道 #{r['channel_id']}", r["channel_kind"] or "channel"
        else:
            target, target_kind = "—", "email"
        if r["event"] == "test" and r["user_id"] is None and r["channel_kind"] == "email":
            target_kind = "email"
        out.append(
            {
                "id": r["id"],
                "createdAt": r["created_at"],
                "event": r["event"],
                "taskId": r["task_id"],
                "title": p.get("title") or "",
                "line": p.get("line") or "",
                "actorName": r["actor_name"],
                "target": target,
                "targetKind": target_kind,
                "status": r["status"],
                "attempts": r["attempts"],
                "nextAttemptAt": r["next_attempt_at"],
                "notBefore": r["not_before"],
                "lastError": r["last_error"],
                "sentAt": r["sent_at"],
            }
        )
    return out


@admin_router.post("/outbox/{id}/retry")
async def retry_outbox(id: str, ctx: Ctx = _manage) -> dict[str, Any]:
    oid = parse_id(id)
    t = ctx.now()
    with ctx.db.tx() as conn:
        row = conn.execute("SELECT * FROM notify_outbox WHERE id = ?", (oid,)).fetchone()
        if row is None:
            raise not_found("找不到這筆紀錄")
        if row["status"] != "failed" or row["event"] == "test" or row["task_id"] is None:
            raise bad_request("只有發送失敗的通知可以重送")
        conn.execute(
            "UPDATE notify_outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, not_before = ?, last_error = NULL WHERE id = ?",
            (t, t, oid),
        )
        ch_id = row["channel_id"]
        ch = (
            conn.execute("SELECT * FROM notify_channels WHERE id = ?", (ch_id,)).fetchone()
            if ch_id is not None
            else notify.email_channel(conn)
        )
        paused = ch is not None and ch["paused_until"] is not None and ch["paused_until"] > t
    wake()
    return {
        "ok": True,
        "message": "已排入重送" + ("；這個管道目前暫停中，請先按「測試」確認設定正確後才會送出" if paused else ""),
        "pausedForever": bool(paused and ch is not None and ch["paused_until"] == PAUSE_UNTIL_RETESTED),
    }
