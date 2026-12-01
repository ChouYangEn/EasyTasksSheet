"""把發送佇列的一組資料列組成 email（純文字 + 簡單 HTML）與各平台的 webhook JSON。docs/design/notifications.md

通知裡的連結（https://140.112.180.152/easytasks/...）只有校內網路打得開、且會跳自簽憑證警告，
所以內容本身要自足：誰、改了什麼、任務目前的狀態 / 負責人 / 到期日。
「附上留言內文」是全站開關（預設關閉，內容會經過 Google、Discord 等校外服務）。
"""

from __future__ import annotations

import html
import json
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Sequence

from .config import config
from .timeutil import get_zone

BRAND = "EasyTasks"
FOOTER = (
    "這是 EasyTasks 自動寄出的通知，請勿直接回覆。",
    "到「個人設定 → 通知」可以改成每日摘要或關閉。",
)
LINK_NOTE = "（只有校內網路打得開，瀏覽器可能先出現憑證警告）"
DISCORD_MAX = 2000
PRIORITY_LABELS = {"none": "無", "low": "低", "medium": "中", "high": "高", "urgent": "緊急"}


def public_base() -> str | None:
    """通知裡連結的前綴：PUBLIC_BASE_URL，否則 APP_ORIGIN + BASE_PATH；都沒有就不放連結"""
    if config.PUBLIC_BASE_URL:
        return config.PUBLIC_BASE_URL.rstrip("/")
    if config.APP_ORIGIN:
        return config.APP_ORIGIN.rstrip("/") + config.BASE_PATH
    return None


def task_url(base: str | None, task_id: int | None) -> str | None:
    if not base or task_id is None:
        return None
    return f"{base}/tasks/list?task={task_id}"


def fmt_time(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=get_zone(config.TZ)).strftime("%m/%d %H:%M")


@dataclass
class TaskInfo:
    id: int
    title: str
    status: str
    status_category: str | None
    assignee: str
    project: str
    due_date: str | None
    priority: str
    deleted: bool

    def facts(self) -> list[tuple[str, str]]:
        out = [("狀態", self.status), ("負責人", self.assignee), ("專案", self.project)]
        if self.due_date:
            out.append(("到期日", self.due_date))
        if self.priority and self.priority != "none":
            out.append(("優先度", PRIORITY_LABELS.get(self.priority, self.priority)))
        return out

    def as_json(self, url: str | None) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "status": self.status,
            "statusCategory": self.status_category,
            "assignee": self.assignee,
            "project": self.project,
            "dueDate": self.due_date,
            "priority": self.priority,
            "url": url,
        }


def task_info(conn: sqlite3.Connection, task_id: int | None, fallback_title: str = "") -> TaskInfo | None:
    if task_id is None:
        return None
    r = conn.execute(
        "SELECT t.id, t.title, t.due_date, t.priority, t.deleted_at, s.name AS status, s.category, "
        "u.display_name AS assignee, p.name AS project FROM tasks t "
        "LEFT JOIN statuses s ON s.id = t.status_id LEFT JOIN users u ON u.id = t.assignee_id "
        "LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?",
        (task_id,),
    ).fetchone()
    if r is None:
        return TaskInfo(task_id, fallback_title, "—", None, "—", "—", None, "none", True)
    return TaskInfo(
        r["id"],
        r["title"],
        r["status"] or "—",
        r["category"],
        r["assignee"] or "未指派",
        r["project"] or "—",
        r["due_date"],
        r["priority"] or "none",
        r["deleted_at"] is not None,
    )


@dataclass
class Item:
    """佇列中的一筆（一件事）"""

    event: str
    created_at: int
    actor_name: str
    title: str
    line: str
    subject: str | None
    excerpt: str | None

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> "Item":
        try:
            p = json.loads(row["payload"] or "{}")
        except ValueError:
            p = {}
        return cls(
            row["event"],
            row["created_at"],
            row["actor_name"] or "",
            str(p.get("title") or ""),
            str(p.get("line") or ""),
            p.get("subject"),
            p.get("excerpt"),
        )

    def text(self, include_body: bool) -> str:
        s = self.line
        if include_body and self.excerpt:
            s += f"：「{self.excerpt}」"
        return s


@dataclass
class Email:
    subject: str
    text: str
    html: str


def _subject(items: Sequence[Item], title: str) -> str:
    if len(items) == 1 and items[0].subject:
        return items[0].subject
    if len(items) == 1:
        return f"[{BRAND}]「{title}」{items[0].line}"
    return f"[{BRAND}]「{title}」有 {len(items)} 項更新"


def _html_page(blocks: list[str]) -> str:
    body = "".join(blocks)
    return (
        "<!doctype html><html><body style=\"font-family:-apple-system,'Segoe UI',sans-serif;font-size:14px;"
        f"color:#1f2328;line-height:1.6\">{body}</body></html>"
    )


def _footer_html() -> str:
    return '<hr style="border:none;border-top:1px solid #d0d7de"><p style="color:#59636e;font-size:12px">' + "<br>".join(
        html.escape(s) for s in FOOTER
    ) + "</p>"


def _task_block_text(info: TaskInfo | None, items: Sequence[Item], include_body: bool, url: str | None) -> list[str]:
    out: list[str] = []
    for it in items:
        out.append(f"・{fmt_time(it.created_at)} {it.text(include_body)}")
    if info is not None:
        out.append("")
        out.append("任務目前的狀況" + ("（已刪除）" if info.deleted else ""))
        for k, v in info.facts():
            out.append(f"　{k}：{v}")
    if url:
        out.append("")
        out.append(f"開啟任務{LINK_NOTE}：")
        out.append(url)
    return out


def _task_block_html(info: TaskInfo | None, title: str, items: Sequence[Item], include_body: bool, url: str | None) -> str:
    lis = "".join(
        f'<li><span style="color:#59636e">{html.escape(fmt_time(it.created_at))}</span> {html.escape(it.text(include_body))}</li>'
        for it in items
    )
    parts = [f'<h3 style="margin:16px 0 4px;font-size:15px">「{html.escape(title)}」</h3><ul style="margin:0;padding-left:20px">{lis}</ul>']
    if info is not None:
        rows = "".join(
            f'<tr><td style="color:#59636e;padding:2px 12px 2px 0">{html.escape(k)}</td><td>{html.escape(v)}</td></tr>'
            for k, v in info.facts()
        )
        parts.append(f'<table style="margin-top:8px;font-size:13px;border-collapse:collapse">{rows}</table>')
    if url:
        parts.append(
            f'<p style="margin-top:8px"><a href="{html.escape(url)}">開啟任務</a>'
            f'<span style="color:#59636e;font-size:12px">{html.escape(LINK_NOTE)}</span></p>'
        )
    return "".join(parts)


def render_email(
    items: Sequence[Item], info: TaskInfo | None, *, include_body: bool, base: str | None, recipient_name: str = ""
) -> Email:
    """同一人、同一任務的一組變動 → 一封信"""
    title = info.title if info is not None else (items[0].title if items else "")
    subject = _subject(items, title)
    url = task_url(base, info.id if info else None)
    lead = f"{recipient_name} 你好，" if recipient_name else ""
    head = f"{lead}「{title}」有以下更新：" if len(items) > 1 else f"{lead}{items[0].text(include_body) if items else ''}"
    text_lines = [head, ""] + _task_block_text(info, items, include_body, url) + ["", "——", *FOOTER]
    html_body = _html_page(
        [f"<p>{html.escape(head)}</p>", _task_block_html(info, title, items, include_body, url), _footer_html()]
    )
    return Email(subject, "\n".join(text_lines), html_body)


def render_digest(
    groups: Sequence[tuple[TaskInfo | None, str, Sequence[Item]]],
    due: Sequence[TaskInfo],
    *,
    include_body: bool,
    base: str | None,
    today: str,
    recipient_name: str = "",
) -> Email:
    """每日摘要：累積的更新（依任務分組）＋ 今天到期與逾期的任務"""
    n_items = sum(len(g[2]) for g in groups)
    parts = []
    if n_items:
        parts.append(f"{n_items} 項更新")
    if due:
        parts.append(f"{len(due)} 個任務到期或逾期")
    subject = f"[{BRAND}] 每日摘要 {today}：" + "、".join(parts)
    lead = f"{recipient_name} 你好，以下是 {today} 的摘要。" if recipient_name else f"以下是 {today} 的摘要。"
    text = [lead]
    blocks = [f"<p>{html.escape(lead)}</p>"]
    if due:
        text += ["", "■ 今天到期與已逾期（尚未完成）"]
        lis = []
        for d in due:
            label = "已逾期" if d.due_date and d.due_date < today else "今天到期"
            u = task_url(base, d.id)
            text.append(f"・「{d.title}」{label}（到期日 {d.due_date}，狀態 {d.status}）" + (f" {u}" if u else ""))
            link = f' <a href="{html.escape(u)}">開啟</a>' if u else ""
            lis.append(
                f"<li>「{html.escape(d.title)}」{html.escape(label)}（到期日 {html.escape(d.due_date or '')}，"
                f"狀態 {html.escape(d.status)}）{link}</li>"
            )
        blocks.append(f'<h3 style="margin:16px 0 4px;font-size:15px">今天到期與已逾期</h3><ul style="padding-left:20px">{"".join(lis)}</ul>')
    if groups:
        text += ["", "■ 更新"]
        for info, title, items in groups:
            u = task_url(base, info.id if info else None)
            text += ["", f"「{info.title if info else title}」"] + _task_block_text(info, items, include_body, u)
            blocks.append(_task_block_html(info, info.title if info else title, items, include_body, u))
    if base:
        text += ["", f"連結{LINK_NOTE}"]
    text += ["", "——", *FOOTER]
    blocks.append(_footer_html())
    return Email(subject, "\n".join(text), _html_page(blocks))


# ── 頻道訊息 ─────────────────────────────────────────────


def channel_text(info: TaskInfo | None, title: str, items: Sequence[Item], *, include_body: bool, base: str | None, markdown: bool) -> str:
    t = info.title if info else title
    b = "**" if markdown else ""
    lines = [f"{b}[{BRAND}]{b}「{t}」"]
    lines += [f"• {it.text(include_body)}" for it in items]
    if info is not None:
        lines.append("　".join(f"{k}：{v}" for k, v in info.facts()))
    u = task_url(base, info.id if info else None)
    if u:
        lines.append(f"{u}{LINK_NOTE}")
    return "\n".join(lines)


def _escape_chat(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def channel_payload(
    kind: str,
    info: TaskInfo | None,
    title: str,
    items: Sequence[Item],
    *,
    include_body: bool,
    base: str | None,
    msg_id: str,
    now: int,
) -> dict[str, Any]:
    if kind == "discord":
        text = channel_text(info, title, items, include_body=include_body, base=base, markdown=True)
        if len(text) > DISCORD_MAX:
            text = text[: DISCORD_MAX - 1] + "…"
        # 不讓訊息內容觸發 @everyone / @角色 提及
        return {"content": text, "allowed_mentions": {"parse": []}}
    if kind in ("slack", "google_chat"):
        # 逸出 < > &：避免任務標題裡的 <!channel>、<users/all> 之類變成全頻道提及
        return {"text": _escape_chat(channel_text(info, title, items, include_body=include_body, base=base, markdown=False))}
    if kind == "teams":
        t = info.title if info else title
        body: list[dict[str, Any]] = [
            {"type": "TextBlock", "text": f"[{BRAND}]「{t}」", "weight": "Bolder", "wrap": True},
        ]
        body += [{"type": "TextBlock", "text": it.text(include_body), "wrap": True, "spacing": "Small"} for it in items]
        if info is not None:
            body.append({"type": "FactSet", "facts": [{"title": k, "value": v} for k, v in info.facts()]})
        card: dict[str, Any] = {
            "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
            "type": "AdaptiveCard",
            "version": "1.4",
            "body": body,
        }
        u = task_url(base, info.id if info else None)
        if u:
            card["actions"] = [{"type": "Action.OpenUrl", "title": "開啟任務（限校內網路）", "url": u}]
        return {
            "type": "message",
            "attachments": [{"contentType": "application/vnd.microsoft.card.adaptive", "contentUrl": None, "content": card}],
        }
    # 通用 JSON webhook（Standard Webhooks 格式）
    events = [
        {
            "event": it.event,
            "at": datetime.fromtimestamp(it.created_at / 1000, tz=get_zone("UTC")).isoformat().replace("+00:00", "Z"),
            "actor": it.actor_name,
            "text": it.text(include_body),
        }
        for it in items
    ]
    return {
        "type": f"task.{items[0].event}" if len(items) == 1 else "task.updates",
        "timestamp": datetime.fromtimestamp(now / 1000, tz=get_zone("UTC")).isoformat().replace("+00:00", "Z"),
        "id": msg_id,
        "data": {
            "task": info.as_json(task_url(base, info.id)) if info else {"title": title},
            "events": events,
        },
    }


def test_payload(kind: str, msg_id: str, now: int, site: str | None) -> dict[str, Any]:
    text = f"[{BRAND}] 測試訊息：頻道串聯設定成功。" + (f"（{site}）" if site else "")
    if kind == "discord":
        return {"content": text, "allowed_mentions": {"parse": []}}
    if kind in ("slack", "google_chat"):
        return {"text": text}
    if kind == "teams":
        return {
            "type": "message",
            "attachments": [
                {
                    "contentType": "application/vnd.microsoft.card.adaptive",
                    "contentUrl": None,
                    "content": {
                        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
                        "type": "AdaptiveCard",
                        "version": "1.4",
                        "body": [{"type": "TextBlock", "text": text, "wrap": True}],
                    },
                }
            ],
        }
    return {
        "type": "test",
        "timestamp": datetime.fromtimestamp(now / 1000, tz=get_zone("UTC")).isoformat().replace("+00:00", "Z"),
        "id": msg_id,
        "data": {"text": text},
    }


def test_email(site: str | None) -> Email:
    text = "\n".join(
        [
            "這是一封測試信：EasyTasks 的寄信設定可以正常運作。",
            "",
            "之後有人把任務指派給你、在留言中 @ 你，或你相關的任務有新留言時，會寄信到這個信箱。",
            *([f"網站：{site}{LINK_NOTE}"] if site else []),
            "",
            "——",
            *FOOTER,
        ]
    )
    return Email(
        f"[{BRAND}] 測試信",
        text,
        _html_page(["<p>" + html.escape(text).replace("\n", "<br>") + "</p>"]),
    )
