"""自動化規則的兩個通知動作（docs/design/automations.md §12、docs/design/notifications.md §5）。

- notify_users：通知「負責人 / 建立者 / 討論區參與者 / 被提及的人 / 指定成員 / 某角色」。
  管道 `channels`：inbox（站內通知，預設）與 / 或 email（需已設定寄信）。第一期建立、沒有 channels 欄位的舊規則
  視為兩者都要（原本就是要通知這些人；站內不需任何設定）。
- post_to_channel：貼到後台設定的頻道（Discord、Slack、Teams、Google Chat、通用 webhook）。

兩者都只在規則的 transaction 內寫發送佇列（規則被撤回時一併撤回），不在 run() 裡連網；
真正送出由背景迴圈做，`ctx.after_commit()` 只負責在 commit 後叫醒它。
"""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any, Mapping

from . import notify
from .audit import clip, quote
from .automations import ActionContext, ActionFailed, ActionHandler, RuleError, event_text, register_action
from .notify_dispatch import wake

MESSAGE_MAX = 500
MAX_TOKENS = 20
_ROLE_TOKENS = ("root", "manager", "user")
TOKEN_LABELS = {
    "assignee": "負責人",
    "creator": "建立者",
    "participants": "討論區參與者",
    "mentioned": "討論區被提及的人",
}
#: 沒有 channels 欄位的舊規則（第一期只有 Email）
LEGACY_CHANNELS = ("inbox", "email")
_TOKEN_RE = re.compile(r"^(assignee|creator|participants|mentioned|user:[1-9][0-9]{0,9}|role:(root|manager|user))$")


def _message(cfg: Mapping[str, Any]) -> str:
    m = cfg.get("message")
    if m is None:
        return ""
    if not isinstance(m, str):
        raise RuleError("訊息格式錯誤", ["message"])
    m = m.strip()
    if len(m) > MESSAGE_MAX:
        raise RuleError(f"訊息最多 {MESSAGE_MAX} 字", ["message"])
    return m


def resolve_targets(conn: sqlite3.Connection, tokens: list[str], task: Mapping[str, Any]) -> list[int]:
    """收件對象代碼 → 成員 id（依序、可重複，之後由 filter_recipients 去重）"""
    out: list[int] = []
    for tok in tokens:
        if tok == "assignee" and task["assignee_id"] is not None:
            out.append(task["assignee_id"])
        elif tok == "creator" and task["created_by"] is not None:
            out.append(task["created_by"])
        elif tok == "participants":
            out += [
                r[0]
                for r in conn.execute(
                    "SELECT DISTINCT author_id FROM task_comments WHERE task_id = ? AND author_id IS NOT NULL AND deleted_at IS NULL",
                    (task["id"],),
                )
            ]
        elif tok == "mentioned":
            for r in conn.execute(
                "SELECT mentions FROM task_comments WHERE task_id = ? AND deleted_at IS NULL", (task["id"],)
            ):
                try:
                    out += [int(x) for x in json.loads(r[0] or "[]") if isinstance(x, int)]
                except ValueError:
                    pass
        elif tok.startswith("user:"):
            out.append(int(tok[5:]))
        elif tok.startswith("role:"):
            out += [r[0] for r in conn.execute("SELECT id FROM users WHERE role = ? AND is_active = 1 ORDER BY id", (tok[5:],))]
    return out


def _live(ctx: ActionContext) -> sqlite3.Row:
    row = ctx.conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (ctx.event.task_id,)).fetchone()
    if row is None:
        raise ActionFailed(f"觸發的任務 #{ctx.event.task_id} 已被刪除")
    return row


def _channels(cfg: Mapping[str, Any]) -> list[str]:
    raw = cfg.get("channels")
    if raw is None:
        return list(LEGACY_CHANNELS)
    return [c for c in notify.DELIVERY_CHANNELS if isinstance(raw, list) and c in raw]


class NotifyUsersAction(ActionHandler):
    type = "notify_users"
    label = "通知成員"
    has_target = False

    def validate(self, conn, cfg, scope):  # type: ignore[no-untyped-def]
        to = cfg.get("to")
        if not isinstance(to, list) or not to:
            raise RuleError("請選擇至少一種收件對象", ["to"])
        if len(to) > MAX_TOKENS:
            raise RuleError(f"收件對象最多 {MAX_TOKENS} 項", ["to"])
        clean: list[str] = []
        for i, tok in enumerate(to):
            if not isinstance(tok, str) or not _TOKEN_RE.match(tok):
                raise RuleError("收件對象不正確", ["to", i])
            if tok.startswith("user:") and conn.execute("SELECT 1 FROM users WHERE id = ?", (int(tok[5:]),)).fetchone() is None:
                raise RuleError("成員不存在", ["to", i])
            clean.append(tok)
        chs = cfg.get("channels", ["inbox"])
        if not isinstance(chs, list) or not chs or any(c not in notify.DELIVERY_CHANNELS for c in chs):
            raise RuleError("請選擇通知方式（站內通知 / Email）", ["channels"])
        out: dict[str, Any] = {
            "to": list(dict.fromkeys(clean)),
            "channels": [c for c in notify.DELIVERY_CHANNELS if c in chs],
        }
        msg = _message(cfg)
        if msg:
            out["message"] = msg
        return out

    def run(self, ctx, cfg):  # type: ignore[no-untyped-def]
        task = _live(ctx)
        if not notify.RUNTIME.enabled:
            return "通知功能已關閉（NOTIFY_ENABLED=false），未送出"
        channels = _channels(cfg)
        email_ok = notify.email_ready(ctx.conn)
        candidates = resolve_targets(ctx.conn, list(cfg.get("to") or []), task)
        msg = ctx.render(cfg.get("message") or "") or event_text(ctx.conn, ctx.event)
        # 規則的通知不排除觸發者本人（規則就是要通知這些人）；仍排除停用的人，Email 另外排除沒有 email、關閉 Email 的人
        sent = notify.deliver(
            ctx.conn,
            event="rule",
            task_id=task["id"],
            candidates=candidates,
            actor_id=ctx.event.actor_id,
            actor_name=ctx.rule.label,
            line=f"{ctx.rule.label}：{msg}",
            subject=f"[EasyTasks]「{task['title']}」{clip(msg, 60)}",
            now=ctx.now,
            exclude_actor=False,
            channels=channels,
        )
        parts: list[str] = []
        if "inbox" in channels:
            parts.append(
                f"站內通知 {self._names(ctx.conn, sent.inbox)}"
                if sent.inbox
                else "站內通知：沒有符合的對象（或對方這一小時已收到太多自動化通知）"
            )
        if "email" in channels:
            if not email_ok:
                parts.append("Email：尚未設定寄信，未寄出")
            elif sent.email:
                parts.append(f"已排入 Email 給 {self._names(ctx.conn, sent.email)}")
                ctx.after_commit(lambda db: wake())
            else:
                parts.append("Email：沒有可寄的對象（沒有填 email 或已關閉 Email 通知）")
        return "；".join(parts)

    @staticmethod
    def _names(conn: sqlite3.Connection, ids: list[int]) -> str:
        names = [r[0] for r in conn.execute(
            f"SELECT display_name FROM users WHERE id IN ({','.join('?' * len(ids))}) ORDER BY id", tuple(ids)
        )]
        return "、".join(names[:5]) + (f" 等 {len(names)} 人" if len(names) > 5 else "")


class PostToChannelAction(ActionHandler):
    type = "post_to_channel"
    label = "貼到頻道"
    has_target = False

    def validate(self, conn, cfg, scope):  # type: ignore[no-untyped-def]
        cid = cfg.get("channelId")
        if isinstance(cid, bool) or not isinstance(cid, int) or cid <= 0:
            raise RuleError("請選擇頻道", ["channelId"])
        if conn.execute("SELECT 1 FROM notify_channels WHERE id = ? AND kind <> 'email'", (cid,)).fetchone() is None:
            raise RuleError("頻道不存在", ["channelId"])
        out: dict[str, Any] = {"channelId": cid}
        msg = _message(cfg)
        if msg:
            out["message"] = msg
        return out

    def run(self, ctx, cfg):  # type: ignore[no-untyped-def]
        task = _live(ctx)
        ch = ctx.conn.execute(
            "SELECT * FROM notify_channels WHERE id = ? AND kind <> 'email'", (cfg.get("channelId"),)
        ).fetchone()
        if ch is None:
            raise ActionFailed(f"頻道 #{cfg.get('channelId')} 已被刪除")
        if not ch["enabled"]:
            raise ActionFailed(f"頻道{quote(ch['name'])}已停用")
        if not notify.RUNTIME.enabled:
            return "通知功能已關閉（NOTIFY_ENABLED=false），未送出"
        msg = ctx.render(cfg.get("message") or "") or event_text(ctx.conn, ctx.event)
        notify.enqueue_channel(
            ctx.conn,
            channel_id=ch["id"],
            event="rule",
            task_id=task["id"],
            actor_id=ctx.event.actor_id,
            actor_name=ctx.rule.label,
            line=f"{ctx.rule.label}：{msg}",
            now=ctx.now,
        )
        ctx.after_commit(lambda db: wake())
        return f"已排入貼到頻道{quote(ch['name'])}"


register_action(NotifyUsersAction())
register_action(PostToChannelAction())
