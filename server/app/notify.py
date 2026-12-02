"""通知的核心：偏好、收件人規則（純函式）、投遞入口 deliver()（站內 / Email 分流）、寫入發送佇列（outbox）。
docs/design/notifications.md

投遞管道（同一套事件與收件人規則，依每個人的偏好分流）：
- inbox：站內通知中心（notify_inbox.py），不需要任何外部帳號，預設開啟。
- email：寫進 outbox，由背景迴圈寄出；寄信尚未設定時不寫。

寫入點（同一個 transaction 內，失敗只記警告、不讓主操作失敗）：
- 任務的建立 / 修改：掛在自動化引擎的事件匯流（`automations.add_task_listener`），見 notify_events.py。
- 留言的建立 / 編輯：features/task_comments.py 與自動化的「留言」動作。
- 自動化規則的兩個動作：notify_users、post_to_channel（notify_actions.py）。
匯入、sync-push、稽核還原、整站搬家包還原、CLI 不經過上述寫入點，所以不會發通知。

真正的寄送由背景迴圈（notify_dispatch.py）做；API 請求裡不連網。
"""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping

from .config import config

#: 內建事件與預設開關
EVENTS = ("assigned", "mentioned", "commented", "completed", "due")
EVENT_DEFAULTS: dict[str, bool] = {
    "assigned": True,
    "mentioned": True,
    "commented": True,
    "completed": False,
    "due": True,
}
EVENT_LABELS = {
    "assigned": "被指派任務",
    "mentioned": "在留言中被 @ 提及",
    "commented": "我相關的任務有新留言",
    "completed": "我建立或負責的任務完成",
    "due": "每日摘要列出今天到期與逾期的任務",
}
#: 投遞管道
DELIVERY_CHANNELS = ("inbox", "email")
EMAIL_MODES = ("instant", "digest", "off")
DEFAULT_DIGEST_HOUR = 9
#: 同一收件人一小時最多幾封（超過的轉入下一次每日摘要）
HOURLY_CAP_PER_USER = 20
#: 頻道 webhook 的種類（email 是寄信設定，不算頻道）
CHANNEL_KINDS = ("discord", "slack", "teams", "google_chat", "webhook")
CHANNEL_KIND_LABELS = {
    "discord": "Discord",
    "slack": "Slack",
    "teams": "Microsoft Teams（Workflows）",
    "google_chat": "Google Chat",
    "webhook": "通用 JSON webhook",
}
EXCERPT_MAX = 200
EMAIL_MAX = 254
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@dataclass
class Runtime:
    """執行期設定（測試以 monkeypatch 改）"""

    enabled: bool = config.NOTIFY_ENABLED
    coalesce_ms: int = config.NOTIFY_COALESCE_SECONDS * 1000


RUNTIME = Runtime()


def normalize_email(v: Any) -> str | None:
    """去空白、轉小寫；空字串 = None；格式錯誤 raise ValueError（訊息可直接顯示）"""
    if v is None:
        return None
    s = str(v).strip().lower()
    if not s:
        return None
    if len(s) > EMAIL_MAX or not _EMAIL_RE.match(s):
        raise ValueError("Email 格式不正確")
    return s


# ── 偏好 ─────────────────────────────────────────────────


@dataclass(frozen=True)
class Prefs:
    email_mode: str = "instant"
    events: Mapping[str, bool] = field(default_factory=dict)
    digest_hour: int = DEFAULT_DIGEST_HOUR
    last_digest_on: str | None = None
    #: 站內通知的逐項開關（只存與預設不同的鍵；預設同 EVENT_DEFAULTS）
    inbox_events: Mapping[str, bool] = field(default_factory=dict)

    def wants(self, event: str) -> bool:
        """Email：這類事件要不要寄"""
        if event not in EVENT_DEFAULTS:
            return True
        v = self.events.get(event)
        return EVENT_DEFAULTS[event] if v is None else bool(v)

    def wants_inbox(self, event: str) -> bool:
        """站內：這類事件要不要出現在通知中心（rule 等非內建事件一律要）"""
        if event not in EVENT_DEFAULTS:
            return True
        v = self.inbox_events.get(event)
        return EVENT_DEFAULTS[event] if v is None else bool(v)

    def events_full(self) -> dict[str, bool]:
        return {e: self.wants(e) for e in EVENTS}

    def inbox_events_full(self) -> dict[str, bool]:
        return {e: self.wants_inbox(e) for e in EVENTS}


DEFAULT_PREFS = Prefs()


def parse_event_flags(raw: Any) -> dict[str, bool]:
    """notification_prefs.events / inbox_events（JSON）→ 只含已知事件的布林值"""
    try:
        ev = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return {k: v for k, v in ev.items() if k in EVENT_DEFAULTS and isinstance(v, bool)} if isinstance(ev, dict) else {}


def prefs_from_row(row: Mapping[str, Any] | None) -> Prefs:
    if row is None:
        return DEFAULT_PREFS
    events = parse_event_flags(row["events"])
    keys = row.keys() if hasattr(row, "keys") else ()
    inbox = parse_event_flags(row["inbox_events"]) if "inbox_events" in keys else {}
    mode = row["email_mode"] if row["email_mode"] in EMAIL_MODES else "instant"
    hour = row["digest_hour"] if isinstance(row["digest_hour"], int) and 0 <= row["digest_hour"] <= 23 else DEFAULT_DIGEST_HOUR
    return Prefs(mode, events, hour, row["last_digest_on"], inbox)


def load_prefs(conn: sqlite3.Connection, user_ids: Iterable[int]) -> dict[int, Prefs]:
    ids = [i for i in dict.fromkeys(user_ids) if i is not None]
    if not ids:
        return {}
    rows = conn.execute(
        f"SELECT * FROM notification_prefs WHERE user_id IN ({','.join('?' * len(ids))})", tuple(ids)
    ).fetchall()
    out = {r["user_id"]: prefs_from_row(r) for r in rows}
    return {i: out.get(i, DEFAULT_PREFS) for i in ids}


def load_users(conn: sqlite3.Connection, user_ids: Iterable[int]) -> dict[int, sqlite3.Row]:
    ids = [i for i in dict.fromkeys(user_ids) if i is not None]
    if not ids:
        return {}
    rows = conn.execute(
        f"SELECT id, username, display_name, email, is_active, role FROM users WHERE id IN ({','.join('?' * len(ids))})",
        tuple(ids),
    ).fetchall()
    return {r["id"]: r for r in rows}


# ── 收件人規則（純函式）─────────────────────────────────


def filter_recipients(
    event: str,
    candidates: Iterable[int | None],
    *,
    actor_id: int | None,
    users: Mapping[int, Mapping[str, Any]],
    prefs: Mapping[int, Prefs],
    exclude: Iterable[int] = (),
    exclude_actor: bool = True,
    channel: str = "email",
) -> list[int]:
    """docs/design/notifications.md §4 的過濾規則（channel = email 或 inbox，兩個管道同一套規則）：
    1. 排除動作者本人（自動化規則的通知動作不套用這條，exclude_actor=False）
    2. 排除停用帳號、把該事件在這個管道關掉的人；email 另外排除沒有 email、email_mode = off 的人
    3. exclude：例如同一則留言已收到「提及」的人不再收「新留言」
    依候選順序、去重。"""
    skip = set(exclude)
    out: list[int] = []
    seen: set[int] = set()
    for uid in candidates:
        if uid is None or uid in seen:
            continue
        seen.add(uid)
        if exclude_actor and uid == actor_id:
            continue
        if uid in skip:
            continue
        u = users.get(uid)
        if u is None or not u["is_active"]:
            continue
        p = prefs.get(uid, DEFAULT_PREFS)
        if channel == "inbox":
            if not p.wants_inbox(event):
                continue
        elif not u["email"] or p.email_mode == "off" or not p.wants(event):
            continue
        out.append(uid)
    return out


def recipients(
    conn: sqlite3.Connection,
    event: str,
    candidates: Iterable[int | None],
    actor_id: int | None,
    exclude: Iterable[int] = (),
    exclude_actor: bool = True,
    channel: str = "email",
) -> list[int]:
    cands = [c for c in candidates if c is not None]
    users = load_users(conn, cands)
    prefs = load_prefs(conn, cands)
    return filter_recipients(
        event, cands, actor_id=actor_id, users=users, prefs=prefs, exclude=exclude, exclude_actor=exclude_actor, channel=channel
    )


# ── 全站設定與管道 ───────────────────────────────────────

SETTING_DEFAULTS: dict[str, Any] = {"includeCommentBody": False}


def get_setting(conn: sqlite3.Connection, key: str) -> Any:
    row = conn.execute("SELECT value FROM notify_settings WHERE key = ?", (key,)).fetchone()
    if row is None:
        return SETTING_DEFAULTS.get(key)
    try:
        return json.loads(row["value"])
    except ValueError:
        return SETTING_DEFAULTS.get(key)


def set_setting(conn: sqlite3.Connection, key: str, value: Any, now: int) -> None:
    conn.execute(
        "INSERT INTO notify_settings (key, value, updated_at) VALUES (?, ?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (key, json.dumps(value), now),
    )


def email_channel(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM notify_channels WHERE kind = 'email'").fetchone()


def email_ready(conn: sqlite3.Connection) -> bool:
    """寄信設定存在且啟用（暫停中仍算：信會在恢復後寄出）"""
    ch = email_channel(conn)
    return ch is not None and bool(ch["enabled"])


def channel_config(row: Mapping[str, Any]) -> dict[str, Any]:
    try:
        v = json.loads(row["config"] or "{}")
    except ValueError:
        return {}
    return v if isinstance(v, dict) else {}


# ── 寫入發送佇列 ─────────────────────────────────────────


def _live_task(conn: sqlite3.Connection, task_id: int | None) -> sqlite3.Row | None:
    if task_id is None:
        return None
    return conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (task_id,)).fetchone()


def clip(text: str | None, n: int = EXCERPT_MAX) -> str | None:
    if not text:
        return None
    s = " ".join(str(text).split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def enqueue_users(
    conn: sqlite3.Connection,
    *,
    event: str,
    task_id: int,
    user_ids: Iterable[int],
    actor_id: int | None,
    actor_name: str,
    line: str,
    subject: str,
    now: int,
    excerpt: str | None = None,
) -> int:
    """給每位收件人寫一列（email）。收件人須已經過 filter_recipients。回傳寫入筆數。
    寄信尚未設定或已停用、任務已刪除、總開關關閉時不寫入。"""
    ids = list(dict.fromkeys(user_ids))
    if not RUNTIME.enabled or not ids:
        return 0
    task = _live_task(conn, task_id)
    if task is None or not email_ready(conn):
        return 0
    prefs = load_prefs(conn, ids)
    payload = json.dumps(
        {"title": task["title"], "line": line, "subject": subject, "excerpt": clip(excerpt)}, ensure_ascii=False
    )
    n = 0
    for uid in ids:
        status = "digest" if prefs[uid].email_mode == "digest" else "pending"
        conn.execute(
            "INSERT INTO notify_outbox (created_at, event, task_id, actor_id, actor_name, user_id, channel_id, payload, "
            "group_key, not_before, status, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)",
            (now, event, task_id, actor_id, actor_name, uid, payload, f"u{uid}:t{task_id}", now + RUNTIME.coalesce_ms, status, now),
        )
        n += 1
    if n:
        _wake_soon()
    return n


def enqueue_channel(
    conn: sqlite3.Connection,
    *,
    channel_id: int,
    event: str,
    task_id: int,
    actor_id: int | None,
    actor_name: str,
    line: str,
    now: int,
    excerpt: str | None = None,
) -> bool:
    """貼到頻道（webhook）。頻道不存在、已停用或任務已刪除時不寫入，回傳 False。"""
    if not RUNTIME.enabled:
        return False
    task = _live_task(conn, task_id)
    ch = conn.execute("SELECT * FROM notify_channels WHERE id = ? AND kind <> 'email'", (channel_id,)).fetchone()
    if task is None or ch is None or not ch["enabled"]:
        return False
    payload = json.dumps({"title": task["title"], "line": line, "excerpt": clip(excerpt)}, ensure_ascii=False)
    conn.execute(
        "INSERT INTO notify_outbox (created_at, event, task_id, actor_id, actor_name, user_id, channel_id, payload, "
        "group_key, not_before, status, next_attempt_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'pending', ?)",
        (now, event, task_id, actor_id, actor_name, channel_id, payload, f"c{channel_id}:t{task_id}", now + RUNTIME.coalesce_ms, now),
    )
    _wake_soon()
    return True


@dataclass
class Delivered:
    """deliver() 實際投遞的對象（依管道）"""

    inbox: list[int] = field(default_factory=list)
    email: list[int] = field(default_factory=list)

    def get(self, channel: str) -> list[int]:
        return self.inbox if channel == "inbox" else self.email


def deliver(
    conn: sqlite3.Connection,
    *,
    event: str,
    task_id: int,
    candidates: Iterable[int | None],
    actor_id: int | None,
    actor_name: str,
    line: str,
    subject: str,
    now: int,
    excerpt: str | None = None,
    exclude: Delivered | None = None,
    exclude_actor: bool = True,
    channels: Iterable[str] = DELIVERY_CHANNELS,
) -> Delivered:
    """唯一的投遞入口：同一個事件依收件人規則與每個人的偏好分流到站內通知與 Email。
    exclude 依管道排除（例：同一則留言在站內收到「提及」的人，站內不再收「新留言」；Email 亦同）。
    總開關關閉、任務已刪除時什麼都不做；寄信尚未設定時只投遞站內。"""
    out = Delivered()
    if not RUNTIME.enabled:
        return out
    cands = [c for c in candidates if c is not None]
    if not cands:
        return out
    task = _live_task(conn, task_id)
    if task is None:
        return out
    wanted = set(channels)
    users = load_users(conn, cands)
    prefs = load_prefs(conn, cands)

    def pick(channel: str) -> list[int]:
        skip = exclude.get(channel) if exclude is not None else ()
        return filter_recipients(
            event, cands, actor_id=actor_id, users=users, prefs=prefs, exclude=skip, exclude_actor=exclude_actor, channel=channel
        )

    if "inbox" in wanted:
        from . import notify_inbox

        out.inbox = pick("inbox")
        notify_inbox.add(
            conn,
            user_ids=out.inbox,
            event=event,
            task=task,
            actor_id=actor_id,
            actor_name=actor_name,
            line=line,
            excerpt=excerpt,
            now=now,
        )
    if "email" in wanted and email_ready(conn):
        out.email = pick("email")
        enqueue_users(
            conn,
            event=event,
            task_id=task_id,
            user_ids=out.email,
            actor_id=actor_id,
            actor_name=actor_name,
            line=line,
            subject=subject,
            now=now,
            excerpt=excerpt,
        )
    return out


def _wake_soon() -> None:
    """叫醒背景發送迴圈（只設旗標；迴圈拿到資料庫鎖時本 transaction 已提交）"""
    from .notify_dispatch import wake

    wake()
