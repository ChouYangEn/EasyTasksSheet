"""背景發送迴圈（docs/design/notifications.md §佇列）。

只有一個 uvicorn worker（HANDOFF §7），所以迴圈只有一個，不需要跨行程的鎖。
`create_app(background=True)` 以 lifespan 啟動 `run_forever()`；測試直接建 `Dispatcher` 並呼叫 `tick()`。

每一輪（約 5 秒，或有新通知時被 `wake()` 提早叫醒）：
1. 在 transaction 內取出到期的組（同一個 group_key：同一人或同一頻道 × 同一任務，最早一筆的合併等待期已過），
   套用防洪規則後標成 sending；組好訊息。
2. **放開資料庫鎖**，在執行緒池送出（SMTP / webhook）。
3. 再開 transaction 記結果：成功 sent；失敗依 SendError.kind 重試、暫停管道或標 failed。
另外每分鐘檢查一次每日摘要與站內到期提醒（notify_inbox.generate_due，不需要寄信設定），
每天修剪一次 30 天前的已結束紀錄與過期的站內通知（notify_inbox.prune）。
啟動時把殘留的 sending 改回 pending（服務在送出途中被重啟時，那一筆可能重寄一次：至少一次送達）。
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets as _secrets
import sqlite3
import threading
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable

from . import notify, notify_inbox, notify_render as render, notify_secrets
from .config import config
from .db import Database
from .notify_send import SendError, Senders, SmtpConfig, build_email, signed_headers
from .timeutil import get_zone

log = logging.getLogger("server.notify")

POLL_SECONDS = 5.0
GROUPS_PER_TICK = 20
#: 第 n 次失敗後等多久再試（ms）：1 分、5 分、30 分、2 小時、6 小時；第 5 次仍失敗標 failed
RETRY_DELAYS_MS = (60_000, 300_000, 1_800_000, 7_200_000, 21_600_000)
MAX_ATTEMPTS = 5
#: 同一頻道兩則訊息至少間隔（Slack、Google Chat 官方上限每秒 1 則）
CHANNEL_SPACING_MS = 1_000
#: 同一管道連續失敗幾次後暫停、暫停多久
FAIL_PAUSE_THRESHOLD = 5
FAIL_PAUSE_MS = 3_600_000
#: 認證錯誤：暫停到管理員重新測試成功為止
PAUSE_UNTIL_RETESTED = 9_999_999_999_999
HOUR_MS = 3_600_000
DAY_MS = 86_400_000
PRUNE_AFTER_MS = 30 * DAY_MS
#: 即時通知超過這麼久還沒寄出（管道長期暫停、從別台機器還原的資料庫）就略過，不寄過時的通知
STALE_MS = DAY_MS
DIGEST_CHECK_MS = 60_000

_wake = threading.Event()


def wake() -> None:
    _wake.set()


@dataclass
class DispatchSettings:
    daily_cap: int = config.NOTIFY_DAILY_CAP
    secret_env: str | None = config.NOTIFY_SECRET_KEY
    tz: str = config.TZ
    base: Callable[[], str | None] = render.public_base


def secret_key(db: Database, env: str | None = None) -> bytes:
    return notify_secrets.load_key(db.path, env if env is not None else config.NOTIFY_SECRET_KEY)


def decrypt_secret(db: Database, row: sqlite3.Row | dict[str, Any], env: str | None = None) -> str | None:
    """管道的機密明文；沒有設定回 None；解不開 raise SecretUnavailable"""
    token = row["secret_enc"]
    if not token:
        return None
    return notify_secrets.decrypt(secret_key(db, env), token)


def smtp_config(row: sqlite3.Row | dict[str, Any], password: str | None) -> SmtpConfig:
    c = notify.channel_config(row)
    return SmtpConfig(
        host=str(c.get("host") or ""),
        port=int(c.get("port") or 587),
        security=str(c.get("security") or "starttls"),
        username=str(c.get("username") or ""),
        password=password or "",
        from_address=str(c.get("fromAddress") or c.get("username") or ""),
        from_name=str(c.get("fromName") or "EasyTasks 通知"),
    )


def local_now(t: int, tz: str) -> datetime:
    return datetime.fromtimestamp(t / 1000, tz=get_zone(tz))


def day_start_ms(t: int, tz: str) -> int:
    d = local_now(t, tz)
    return int(d.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)


def emails_sent_since(conn: sqlite3.Connection, since: int, user_id: int | None = None) -> int:
    """已寄出的 email 封數（一封可能合併多列，以 batch_id 計）"""
    # 一般通知 channel_id 為空；測試信記在寄信設定那一列（也算進 Gmail 的額度）
    sql = (
        "SELECT count(DISTINCT batch_id) FROM notify_outbox WHERE status = 'sent' AND sent_at >= ? AND "
        "(channel_id IS NULL OR channel_id IN (SELECT id FROM notify_channels WHERE kind = 'email'))"
    )
    args: list[Any] = [since]
    if user_id is not None:
        sql += " AND user_id = ?"
        args.append(user_id)
    return int(conn.execute(sql, args).fetchone()[0] or 0)


def daily_usage(conn: sqlite3.Connection, t: int, tz: str) -> int:
    return emails_sent_since(conn, day_start_ms(t, tz))


@dataclass
class _Job:
    rows: list[int]
    channel_id: int
    kind: str  # email | discord | ...
    batch: str
    user_id: int | None = None
    email: Any = None  # (SmtpConfig, EmailMessage)
    url: str = ""
    body: bytes = b""
    headers: dict[str, str] = field(default_factory=dict)
    digest_user: int | None = None
    digest_day: str | None = None
    attempts: int = 0


class Dispatcher:
    def __init__(
        self,
        db: Database,
        now: Callable[[], int],
        senders: Callable[[], Any],
        settings: DispatchSettings | None = None,
    ):
        self.db = db
        self.now = now
        self.senders = senders
        self.settings = settings or DispatchSettings()
        self._last_digest_check = 0
        self._last_prune = 0

    # ── 啟動 ──

    def recover(self) -> int:
        with self.db.tx() as conn:
            cur = conn.execute("UPDATE notify_outbox SET status = 'pending' WHERE status = 'sending' AND batch_id NOT LIKE 'digest:%'")
            n = cur.rowcount
            conn.execute("UPDATE notify_outbox SET status = 'digest', batch_id = NULL WHERE status = 'sending'")
        return n

    # ── 一輪 ──

    def tick(self) -> None:
        jobs = self._claim()
        if jobs:
            self._send_and_record(jobs)
        t = self.now()
        if t - self._last_digest_check >= DIGEST_CHECK_MS:
            self._last_digest_check = t
            try:
                self.inbox_due()
            except Exception:  # noqa: BLE001（站內提醒出錯不影響寄信）
                log.exception("站內到期提醒產生失敗")
            djobs = self._claim_digests()
            if djobs:
                self._send_and_record(djobs)
        if t - self._last_prune >= DAY_MS:
            self._last_prune = t
            self.prune()

    def prune(self) -> int:
        t = self.now()
        with self.db.tx() as conn:
            cur = conn.execute(
                "DELETE FROM notify_outbox WHERE status IN ('sent', 'failed', 'skipped') AND created_at < ?",
                (t - PRUNE_AFTER_MS,),
            )
            n = cur.rowcount
            n += notify_inbox.prune(conn, t)
            return n

    def inbox_due(self) -> int:
        """站內到期提醒（每人每天一次，在個人的提醒時間之後）"""
        t = self.now()
        local = local_now(t, self.settings.tz)
        with self.db.tx() as conn:
            return notify_inbox.generate_due(conn, t, local.date().isoformat(), local.hour)

    # ── 取出到期的組 ──

    def _claim(self) -> list[_Job]:
        jobs: list[_Job] = []
        with self.db.tx() as conn:
            t = self.now()
            # 暫停中（或頻道間隔未到）的管道先不取，避免占滿每輪的名額、餓死其他管道
            groups = conn.execute(
                "SELECT o.group_key, min(o.not_before) AS nb FROM notify_outbox o WHERE o.status = 'pending' AND o.next_attempt_at <= ? "
                "AND NOT EXISTS (SELECT 1 FROM notify_channels c WHERE "
                "((o.channel_id IS NULL AND c.kind = 'email') OR c.id = o.channel_id) AND "
                "(coalesce(c.paused_until, 0) > ? OR (o.channel_id IS NOT NULL AND coalesce(c.last_sent_at, 0) + ? > ?))) "
                "GROUP BY o.group_key HAVING min(o.not_before) <= ? ORDER BY nb LIMIT ?",
                (t, t, CHANNEL_SPACING_MS, t, t, GROUPS_PER_TICK),
            ).fetchall()
            if not groups:
                return []
            include_body = bool(notify.get_setting(conn, "includeCommentBody"))
            base = self.settings.base()
            email_ch = notify.email_channel(conn)
            cap = self.settings.daily_cap
            used_today = daily_usage(conn, t, self.settings.tz)
            claimed_channels: set[int] = set()
            for g in groups:
                conn.execute("SAVEPOINT notify_group")
                try:
                    job = self._claim_group(conn, t, g["group_key"], email_ch, include_body, base, used_today, cap, claimed_channels)
                    conn.execute("RELEASE notify_group")
                except Exception as e:  # noqa: BLE001（單一組的程式錯誤不卡住整個佇列）
                    log.exception("通知組 %s 處理失敗", g["group_key"])
                    conn.execute("ROLLBACK TO notify_group")
                    conn.execute("RELEASE notify_group")
                    conn.execute(
                        "UPDATE notify_outbox SET status = 'failed', last_error = ? WHERE group_key = ? AND status = 'pending'",
                        (f"內部錯誤：{type(e).__name__}", g["group_key"]),
                    )
                    continue
                if job is not None:
                    if job.kind == "email":
                        used_today += 1
                    else:
                        claimed_channels.add(job.channel_id)
                    jobs.append(job)
            for j in jobs:
                conn.execute(
                    f"UPDATE notify_outbox SET status = 'sending', batch_id = ? WHERE id IN ({','.join('?' * len(j.rows))})",
                    (j.batch, *j.rows),
                )
        return jobs

    def _claim_group(
        self,
        conn: sqlite3.Connection,
        t: int,
        group_key: str,
        email_ch: sqlite3.Row | None,
        include_body: bool,
        base: str | None,
        used_today: int,
        cap: int,
        claimed_channels: set[int],
    ) -> _Job | None:
        rows = conn.execute(
            "SELECT * FROM notify_outbox WHERE group_key = ? AND status = 'pending' AND next_attempt_at <= ? ORDER BY id",
            (group_key, t),
        ).fetchall()
        if not rows:
            return None
        ids = [r["id"] for r in rows]
        first = rows[0]
        if first["created_at"] < t - STALE_MS:
            self._mark(conn, ids, "skipped", "超過 24 小時未能寄出（管道暫停或資料是從別處還原），已略過")
            return None
        items = [render.Item.from_row(r) for r in rows]
        info = render.task_info(conn, first["task_id"], items[0].title)
        if info is None or info.deleted:
            self._mark(conn, ids, "skipped", "任務已刪除")
            return None
        if first["user_id"] is not None:
            return self._email_job(conn, t, first["user_id"], ids, items, info, email_ch, include_body, base, used_today, cap)
        cid = first["channel_id"]
        if cid in claimed_channels:
            return None  # 同一頻道一輪只送一則（間隔至少 1 秒）
        return self._channel_job(conn, t, cid, ids, items, info, include_body, base)

    def _mark(self, conn: sqlite3.Connection, ids: list[int], status: str, error: str | None = None) -> None:
        conn.execute(
            f"UPDATE notify_outbox SET status = ?, last_error = ? WHERE id IN ({','.join('?' * len(ids))})",
            (status, error, *ids),
        )

    def _email_job(
        self,
        conn: sqlite3.Connection,
        t: int,
        uid: int,
        ids: list[int],
        items: list[render.Item],
        info: render.TaskInfo,
        ch: sqlite3.Row | None,
        include_body: bool,
        base: str | None,
        used_today: int,
        cap: int,
    ) -> _Job | None:
        if ch is None or not ch["enabled"]:
            self._mark(conn, ids, "skipped", "寄信設定未啟用")
            return None
        if ch["paused_until"] and ch["paused_until"] > t:
            return None  # 管道暫停中：留在佇列，恢復後再寄
        user = conn.execute("SELECT id, display_name, email, is_active FROM users WHERE id = ?", (uid,)).fetchone()
        prefs = notify.load_prefs(conn, [uid])[uid]
        if user is None or not user["is_active"] or not user["email"] or prefs.email_mode == "off":
            self._mark(conn, ids, "skipped", "收件人沒有 email、已停用或已關閉通知")
            return None
        if prefs.email_mode == "digest":
            self._mark(conn, ids, "digest")
            return None
        # 防洪：每人每小時、全站每天的上限，超過的轉入下一次每日摘要
        if emails_sent_since(conn, t - HOUR_MS, uid) >= notify.HOURLY_CAP_PER_USER:
            self._mark(conn, ids, "digest", f"一小時內已寄 {notify.HOURLY_CAP_PER_USER} 封，改併入每日摘要")
            return None
        if used_today >= cap:
            self._mark(conn, ids, "digest", f"已達全站每日上限 {cap} 封，改併入每日摘要")
            return None
        try:
            password = decrypt_secret(self.db, ch, self.settings.secret_env)
        except notify_secrets.SecretUnavailable:
            self._pause(conn, ch["id"], t, PAUSE_UNTIL_RETESTED, "SMTP 密碼無法解密（可能是還原到新機器），請到「通知與串聯」重新輸入")
            return None
        cfg = smtp_config(ch, password)
        mail = render.render_email(items, info, include_body=include_body, base=base, recipient_name=user["display_name"])
        msg = build_email(cfg, user["email"], mail.subject, mail.text, mail.html, f"task-{info.id}")
        attempts = int(conn.execute(f"SELECT max(attempts) FROM notify_outbox WHERE id IN ({','.join('?' * len(ids))})", ids).fetchone()[0] or 0)
        return _Job(ids, ch["id"], "email", "b" + _secrets.token_hex(8), uid, (cfg, msg), attempts=attempts)

    def _channel_job(
        self,
        conn: sqlite3.Connection,
        t: int,
        cid: int,
        ids: list[int],
        items: list[render.Item],
        info: render.TaskInfo,
        include_body: bool,
        base: str | None,
    ) -> _Job | None:
        ch = conn.execute("SELECT * FROM notify_channels WHERE id = ?", (cid,)).fetchone()
        if ch is None or not ch["enabled"] or ch["kind"] == "email":
            self._mark(conn, ids, "skipped", "頻道已刪除或已停用")
            return None
        if ch["paused_until"] and ch["paused_until"] > t:
            return None
        if ch["last_sent_at"] and ch["last_sent_at"] + CHANNEL_SPACING_MS > t:
            return None
        try:
            url = decrypt_secret(self.db, ch, self.settings.secret_env)
        except notify_secrets.SecretUnavailable:
            self._pause(conn, cid, t, PAUSE_UNTIL_RETESTED, "網址無法解密（可能是還原到新機器），請重新輸入網址")
            return None
        if not url:
            self._mark(conn, ids, "failed", "頻道沒有設定網址")
            return None
        batch = "msg_" + _secrets.token_hex(12)
        payload = render.channel_payload(ch["kind"], info, info.title, items, include_body=include_body, base=base, msg_id=batch, now=t)
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers: dict[str, str] = {}
        if ch["kind"] == "webhook":
            signing = notify.channel_config(ch).get("signingSecretEnc")
            secret = None
            if signing:
                try:
                    secret = notify_secrets.decrypt(secret_key(self.db, self.settings.secret_env), signing)
                except notify_secrets.SecretUnavailable:
                    self._pause(conn, cid, t, PAUSE_UNTIL_RETESTED, "簽章密鑰無法解密，請重新輸入")
                    return None
            headers = signed_headers(secret, batch, t // 1000, body)
        attempts = int(conn.execute(f"SELECT max(attempts) FROM notify_outbox WHERE id IN ({','.join('?' * len(ids))})", ids).fetchone()[0] or 0)
        return _Job(ids, cid, ch["kind"], batch, None, None, url, body, headers, attempts=attempts)

    # ── 每日摘要 ──

    def _claim_digests(self) -> list[_Job]:
        t = self.now()
        tz = self.settings.tz
        local = local_now(t, tz)
        today = local.date().isoformat()
        jobs: list[_Job] = []
        with self.db.tx() as conn:
            ch = notify.email_channel(conn)
            if ch is None or not ch["enabled"] or (ch["paused_until"] and ch["paused_until"] > t):
                return []
            users = conn.execute(
                "SELECT u.id, u.display_name, u.email, p.user_id AS has_prefs, p.email_mode, p.events, p.digest_hour, p.last_digest_on "
                "FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id "
                "WHERE u.is_active = 1 AND u.email IS NOT NULL AND u.email <> '' AND coalesce(p.email_mode, 'instant') <> 'off' "
                "AND coalesce(p.digest_hour, ?) <= ? AND (p.last_digest_on IS NULL OR p.last_digest_on <> ?) ORDER BY u.id",
                (notify.DEFAULT_DIGEST_HOUR, local.hour, today),
            ).fetchall()
            if not users:
                return []
            try:
                password = decrypt_secret(self.db, ch, self.settings.secret_env)
            except notify_secrets.SecretUnavailable:
                self._pause(conn, ch["id"], t, PAUSE_UNTIL_RETESTED, "SMTP 密碼無法解密，請重新輸入")
                return []
            cfg = smtp_config(ch, password)
            include_body = bool(notify.get_setting(conn, "includeCommentBody"))
            base = self.settings.base()
            used = daily_usage(conn, t, tz)
            for u in users:
                prefs = notify.prefs_from_row(u) if u["has_prefs"] is not None else notify.DEFAULT_PREFS
                rows = conn.execute(
                    "SELECT * FROM notify_outbox WHERE user_id = ? AND status = 'digest' ORDER BY task_id, id", (u["id"],)
                ).fetchall()
                due = self._due_tasks(conn, u["id"], today) if prefs.wants("due") else []
                if not rows and not due:
                    self._set_digest_day(conn, u["id"], today, t)
                    continue
                if used >= self.settings.daily_cap:
                    break  # 全站上限已滿：明天再寄（不記 last_digest_on）
                groups: list[tuple[render.TaskInfo | None, str, list[render.Item]]] = []
                by_task: dict[int | None, list[sqlite3.Row]] = {}
                for r in rows:
                    by_task.setdefault(r["task_id"], []).append(r)
                skip_ids: list[int] = []
                for tid, rs in by_task.items():
                    items = [render.Item.from_row(r) for r in rs]
                    info = render.task_info(conn, tid, items[0].title)
                    if info is None or info.deleted:
                        skip_ids += [r["id"] for r in rs]
                        continue
                    groups.append((info, info.title, items))
                if skip_ids:
                    self._mark(conn, skip_ids, "skipped", "任務已刪除")
                ids = [r["id"] for r in rows if r["id"] not in set(skip_ids)]
                if not groups and not due:
                    self._set_digest_day(conn, u["id"], today, t)
                    continue
                mail = render.render_digest(groups, due, include_body=include_body, base=base, today=today, recipient_name=u["display_name"])
                msg = build_email(cfg, u["email"], mail.subject, mail.text, mail.html)
                batch = "digest:" + _secrets.token_hex(8)
                if ids:
                    conn.execute(
                        f"UPDATE notify_outbox SET status = 'sending', batch_id = ? WHERE id IN ({','.join('?' * len(ids))})",
                        (batch, *ids),
                    )
                else:
                    # 只有到期提醒時也留一筆紀錄（發送紀錄與每日上限都以它計算）
                    cur = conn.execute(
                        "INSERT INTO notify_outbox (created_at, event, task_id, actor_id, actor_name, user_id, channel_id, payload, "
                        "group_key, not_before, status, next_attempt_at, batch_id) VALUES (?, 'due', NULL, NULL, '系統', ?, NULL, ?, ?, ?, 'sending', ?, ?)",
                        (t, u["id"], json.dumps({"title": "每日摘要", "line": f"{len(due)} 個任務到期或逾期"}, ensure_ascii=False), f"d{u['id']}", t, t, batch),
                    )
                    ids = [int(cur.lastrowid)]  # type: ignore[arg-type]
                used += 1
                jobs.append(_Job(ids, ch["id"], "email", batch, u["id"], (cfg, msg), digest_user=u["id"], digest_day=today))
        return jobs

    def _due_tasks(self, conn: sqlite3.Connection, uid: int, today: str) -> list[render.TaskInfo]:
        rows = conn.execute(
            "SELECT t.id FROM tasks t JOIN statuses s ON s.id = t.status_id WHERE t.assignee_id = ? AND t.deleted_at IS NULL "
            "AND t.due_date IS NOT NULL AND t.due_date <> '' AND t.due_date <= ? AND s.category <> 'done' ORDER BY t.due_date, t.id LIMIT 50",
            (uid, today),
        ).fetchall()
        return [i for i in (render.task_info(conn, r["id"]) for r in rows) if i is not None]

    def _set_digest_day(self, conn: sqlite3.Connection, uid: int, day: str, t: int) -> None:
        conn.execute(
            "INSERT INTO notification_prefs (user_id, last_digest_on, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(user_id) DO UPDATE SET last_digest_on = excluded.last_digest_on",
            (uid, day, t),
        )

    # ── 送出與記錄 ──

    def _send_and_record(self, jobs: list[_Job]) -> None:
        senders = self.senders()
        results: list[tuple[_Job, SendError | None]] = []
        for j in jobs:
            err: SendError | None = None
            try:
                if j.kind == "email":
                    cfg, msg = j.email
                    senders.send_email(cfg, msg)
                else:
                    senders.post_json(j.kind, j.url, j.body, j.headers)
            except SendError as e:
                err = e
            except Exception as e:  # noqa: BLE001（發送器的程式錯誤不讓迴圈停掉）
                log.exception("通知發送失敗")
                err = SendError(f"內部錯誤：{type(e).__name__}", "retry")
            results.append((j, err))
        with self.db.tx() as conn:
            t = self.now()
            for j, err in results:
                self._record(conn, t, j, err)

    def _record(self, conn: sqlite3.Connection, t: int, j: _Job, err: SendError | None) -> None:
        q = ",".join("?" * len(j.rows))
        if err is None:
            conn.execute(f"UPDATE notify_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id IN ({q})", (t, *j.rows))
            conn.execute(
                "UPDATE notify_channels SET fail_count = 0, last_ok_at = ?, last_sent_at = ? WHERE id = ?", (t, t, j.channel_id)
            )
            if j.digest_user is not None and j.digest_day:
                self._set_digest_day(conn, j.digest_user, j.digest_day, t)
            return
        msg = err.message
        conn.execute(
            "UPDATE notify_channels SET last_error = ?, last_error_at = ?, last_sent_at = ? WHERE id = ?", (msg, t, t, j.channel_id)
        )
        if j.digest_user is not None:
            # 摘要失敗：回到「等摘要」，下一分鐘再試（管道連續失敗會被暫停）
            conn.execute(
                f"UPDATE notify_outbox SET status = CASE WHEN event = 'due' AND task_id IS NULL THEN 'failed' ELSE 'digest' END, "
                f"batch_id = NULL, last_error = ? WHERE id IN ({q})",
                (msg, *j.rows),
            )
            self._fail_count(conn, j.channel_id, t, msg, err.kind)
            return
        if err.kind == "rate":
            wait = int((err.retry_after if err.retry_after is not None else 60) * 1000)
            conn.execute(
                f"UPDATE notify_outbox SET status = 'pending', next_attempt_at = ?, last_error = ? WHERE id IN ({q})",
                (t + max(wait, 1000), msg, *j.rows),
            )
            return
        attempts = j.attempts + 1
        if err.kind == "retry" and attempts < MAX_ATTEMPTS:
            delay = RETRY_DELAYS_MS[min(attempts - 1, len(RETRY_DELAYS_MS) - 1)]
            conn.execute(
                f"UPDATE notify_outbox SET status = 'pending', attempts = ?, next_attempt_at = ?, last_error = ? WHERE id IN ({q})",
                (attempts, t + delay, msg, *j.rows),
            )
        else:
            conn.execute(
                f"UPDATE notify_outbox SET status = 'failed', attempts = ?, last_error = ? WHERE id IN ({q})", (attempts, msg, *j.rows)
            )
        self._fail_count(conn, j.channel_id, t, msg, err.kind)

    def _fail_count(self, conn: sqlite3.Connection, cid: int, t: int, msg: str, kind: str) -> None:
        if kind == "auth":
            self._pause(conn, cid, t, PAUSE_UNTIL_RETESTED, msg)
            return
        conn.execute("UPDATE notify_channels SET fail_count = fail_count + 1 WHERE id = ?", (cid,))
        n = conn.execute("SELECT fail_count FROM notify_channels WHERE id = ?", (cid,)).fetchone()
        if n is not None and n[0] >= FAIL_PAUSE_THRESHOLD:
            conn.execute("UPDATE notify_channels SET paused_until = ?, fail_count = 0 WHERE id = ?", (t + FAIL_PAUSE_MS, cid))

    def _pause(self, conn: sqlite3.Connection, cid: int, t: int, until: int, msg: str) -> None:
        conn.execute(
            "UPDATE notify_channels SET paused_until = ?, last_error = ?, last_error_at = ? WHERE id = ?",
            (until, msg, t, cid),
        )


# ── 常駐迴圈（lifespan 啟動）─────────────────────────────


async def run_forever(dispatcher: Dispatcher) -> None:
    from starlette.concurrency import run_in_threadpool

    try:
        n = await run_in_threadpool(dispatcher.recover)
        if n:
            log.info("通知：%s 筆送出中斷的通知改回待送", n)
    except Exception:  # noqa: BLE001
        log.exception("通知：啟動時回復佇列失敗")
    steps = int(POLL_SECONDS / 0.25)
    while True:
        try:
            await run_in_threadpool(dispatcher.tick)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("通知發送迴圈錯誤")
        for _ in range(steps):
            if _wake.is_set():
                _wake.clear()
                await asyncio.sleep(0.05)
                break
            await asyncio.sleep(0.25)
