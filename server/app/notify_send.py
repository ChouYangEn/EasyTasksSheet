"""實際送出：SMTP 寄信與頻道 webhook（只在背景執行緒 / 執行緒池呼叫，不持有資料庫鎖）。docs/design/notifications.md

SMTP：標準庫 smtplib。465 用 SMTP_SSL、587 用 STARTTLS（皆驗證憑證），逾時 15 秒；「不加密」只供本機轉信或測試，且不可帶密碼。
Webhook（SSRF 防護，沿用連結預覽 link_preview 的位址檢查）：
- 只接受 https（`NOTIFY_WEBHOOK_ALLOW_PRIVATE=true` 才放行 http 與內網位址）；網址不得含帳密。
- 主機名解析後每個 IP 都必須是公開位址；連線釘在已驗證的 IP（防 DNS rebinding）；**完全不跟隨轉址**。
- 目標主機等於本系統（APP_ORIGIN / PUBLIC_BASE_URL）的主機一律拒絕：152 的位址是公開 IP，私有位址清單擋不到，
  同機的 Gitea、pyDMS 都在那個位址後面。
- Discord / Slack / Google Chat 限定官方主機；Teams 與通用 webhook 走通用檢查。
- 不讀取、不保存對方回應的內文，只看狀態碼。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import http.client
import smtplib
import socket
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from typing import Any, Callable
from urllib.parse import urlsplit

from .link_preview import PreviewError, Resolver, Target, _PinnedHTTP, _PinnedHTTPS, check_url, ip_literal, system_resolver

SMTP_TIMEOUT = 15.0
WEBHOOK_TIMEOUT = 10.0
USER_AGENT = "EasyTasks-Notify/1.0"
SECURITIES = ("starttls", "ssl", "none")

#: 各平台的官方主機（None = 不限定，走通用檢查）
KIND_HOSTS: dict[str, tuple[str, ...] | None] = {
    "discord": ("discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"),
    "slack": ("hooks.slack.com",),
    "google_chat": ("chat.googleapis.com",),
    "teams": None,
    "webhook": None,
}


class SendError(Exception):
    """送出失敗。kind：retry（稍後重試）| rate（對方限速，依 retry_after 等）| auth（認證錯誤，暫停管道）| fatal（不重試）"""

    def __init__(self, message: str, kind: str = "retry", retry_after: float | None = None):
        super().__init__(message)
        self.message = message
        self.kind = kind
        self.retry_after = retry_after


# ── SMTP ─────────────────────────────────────────────────


@dataclass
class SmtpConfig:
    host: str
    port: int
    security: str
    username: str
    password: str
    from_address: str
    from_name: str


def build_email(
    cfg: SmtpConfig, to: str, subject: str, text: str, html: str | None, thread_key: str | None = None
) -> EmailMessage:
    msg = EmailMessage()
    sender = cfg.from_address or cfg.username
    msg["From"] = formataddr((_one_line(cfg.from_name) or "EasyTasks 通知", sender))
    msg["To"] = to
    # 標頭不可含換行（任務標題來自使用者輸入）
    msg["Subject"] = _one_line(subject)
    msg["Date"] = formatdate(localtime=True)
    domain = sender.split("@", 1)[1] if "@" in sender else "easytasks"
    msg["Message-ID"] = make_msgid(domain=domain)
    # 避免對方的自動回覆又寄回來
    msg["Auto-Submitted"] = "auto-generated"
    msg["X-Auto-Response-Suppress"] = "All"
    if thread_key:
        # 同一任務的信在收件匣裡成串
        msg["References"] = f"<{thread_key}@easytasks>"
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    return msg


def _one_line(v: str) -> str:
    return " ".join(str(v or "").split())


SmtpFactory = Callable[[SmtpConfig], Any]


def default_smtp_factory(cfg: SmtpConfig) -> smtplib.SMTP:
    if cfg.security == "ssl":
        return smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=SMTP_TIMEOUT, context=ssl.create_default_context())
    return smtplib.SMTP(cfg.host, cfg.port, timeout=SMTP_TIMEOUT)


def send_email(cfg: SmtpConfig, msg: EmailMessage, factory: SmtpFactory = default_smtp_factory) -> None:
    if cfg.security not in SECURITIES:
        raise SendError("加密方式設定不正確", "fatal")
    if cfg.security == "none" and cfg.password:
        raise SendError("未加密的連線不可送出密碼，請改用 STARTTLS（587）或 SSL（465）", "fatal")
    try:
        server = factory(cfg)
        try:
            server.ehlo()
            if cfg.security == "starttls":
                server.starttls(context=ssl.create_default_context())
                server.ehlo()
            if cfg.username:
                server.login(cfg.username, cfg.password)
            server.send_message(msg)
        finally:
            try:
                server.quit()
            except Exception:  # noqa: BLE001
                pass
    except SendError:
        raise
    except smtplib.SMTPAuthenticationError:
        raise SendError("SMTP 帳號或密碼錯誤（Gmail 請使用 16 碼的應用程式密碼）", "auth") from None
    except smtplib.SMTPRecipientsRefused:
        raise SendError("收件地址被 SMTP 伺服器拒絕", "fatal") from None
    except smtplib.SMTPSenderRefused as e:
        raise SendError(f"寄件地址被拒絕（SMTP {e.smtp_code}）", "fatal") from None
    except smtplib.SMTPNotSupportedError:
        raise SendError("SMTP 伺服器不支援 STARTTLS 或登入，請確認加密方式與連接埠", "fatal") from None
    except smtplib.SMTPResponseException as e:
        code = int(getattr(e, "smtp_code", 0) or 0)
        if 400 <= code < 500:
            raise SendError(f"SMTP 伺服器暫時無法處理（{code}），稍後重試", "retry") from None
        raise SendError(f"SMTP 伺服器拒絕（{code}）", "fatal") from None
    except ssl.SSLError:
        raise SendError("TLS 連線失敗，請確認加密方式與連接埠（587 = STARTTLS、465 = SSL）", "fatal") from None
    except (socket.timeout, TimeoutError):
        raise SendError("連線 SMTP 伺服器逾時", "retry") from None
    except smtplib.SMTPServerDisconnected:
        raise SendError("SMTP 伺服器中斷連線", "retry") from None
    except OSError:
        raise SendError("無法連線到 SMTP 伺服器（主機或連接埠錯誤，或對外連線被擋）", "retry") from None
    except smtplib.SMTPException:
        raise SendError("寄信失敗（SMTP 錯誤）", "retry") from None


# ── Webhook ──────────────────────────────────────────────


def origin_hosts(*urls: str | None) -> tuple[str, ...]:
    """本系統對外網址的主機名（小寫；IP 寫法正規化成標準字串）"""
    out: list[str] = []
    for u in urls:
        if not u:
            continue
        try:
            h = (urlsplit(u).hostname or "").rstrip(".").lower()
        except ValueError:
            continue
        if not h:
            continue
        ip = ip_literal(h)
        out.append(str(ip) if ip is not None else h)
    return tuple(dict.fromkeys(out))


def check_channel_url(kind: str, url: str, allow_private: bool, self_hosts: tuple[str, ...]) -> None:
    """不連網的靜態檢查（儲存時與送出前都做）。不合法時 raise ValueError（訊息可直接顯示）"""
    try:
        parts = urlsplit(url.strip())
        parts.port  # noqa: B018（觸發埠號格式檢查）
    except ValueError:
        raise ValueError("網址格式錯誤") from None
    scheme = parts.scheme.lower()
    if scheme != "https" and not (allow_private and scheme == "http"):
        raise ValueError("只接受 https 網址")
    if parts.username is not None or parts.password is not None:
        raise ValueError("網址不可包含帳號密碼")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise ValueError("網址缺少主機名稱")
    ip = ip_literal(host)
    norm = str(ip) if ip is not None else host
    if norm in self_hosts:
        raise ValueError("不可指向本系統所在的主機")
    hosts = KIND_HOSTS.get(kind, None)
    if kind not in KIND_HOSTS:
        raise ValueError("不支援的頻道種類")
    if hosts is not None and host not in hosts:
        raise ValueError(f"這個種類的網址必須是 {hosts[0]}")
    if kind == "discord" and not parts.path.startswith("/api/webhooks/"):
        raise ValueError("Discord webhook 網址應以 https://discord.com/api/webhooks/ 開頭")


WebhookTransport = Callable[[Target, bytes, dict[str, str], float], tuple[int, dict[str, str]]]


def default_webhook_transport(target: Target, body: bytes, headers: dict[str, str], timeout: float) -> tuple[int, dict[str, str]]:
    """POST 到已驗證的 IP；不讀回應內文、不跟隨轉址"""
    cls = _PinnedHTTPS if target.scheme == "https" else _PinnedHTTP
    conn = cls(target.ip, target.host, target.port, timeout=timeout)
    host_header = target.host if target.port in (80, 443) else f"{target.host}:{target.port}"
    try:
        conn.request("POST", target.path, body=body, headers={**headers, "Host": host_header})
        resp = conn.getresponse()
        status = resp.status
        h = {k.lower(): v for k, v in resp.getheaders()}
        resp.close()
        return status, h
    finally:
        conn.close()


def _retry_after(headers: dict[str, str]) -> float | None:
    raw = headers.get("retry-after")
    if raw is None:
        return None
    try:
        return max(0.0, float(raw))
    except ValueError:
        return None


@dataclass
class Senders:
    """真正連外的發送器；測試以 app.state.notify_senders 換成假的（或注入 resolver / transport / smtp_factory）"""

    allow_private: bool = False
    self_hosts: tuple[str, ...] = ()
    resolver: Resolver = system_resolver
    transport: WebhookTransport = default_webhook_transport
    smtp_factory: SmtpFactory = default_smtp_factory

    def send_email(self, cfg: SmtpConfig, msg: EmailMessage) -> None:
        send_email(cfg, msg, self.smtp_factory)

    def post_json(self, kind: str, url: str, body: bytes, headers: dict[str, str] | None = None) -> int:
        try:
            check_channel_url(kind, url, self.allow_private, self.self_hosts)
        except ValueError as e:
            raise SendError(str(e), "fatal") from None
        try:
            target = check_url(url, self.resolver, self.allow_private)
        except PreviewError as e:
            raise SendError(e.message, "fatal") from None
        if any(ip in self.self_hosts for ip in target.ips):
            raise SendError("不可指向本系統所在的主機", "fatal")
        h = {"Content-Type": "application/json; charset=utf-8", "User-Agent": USER_AGENT, **(headers or {})}
        try:
            status, rh = self.transport(target, body, h, WEBHOOK_TIMEOUT)
        except (socket.timeout, TimeoutError):
            raise SendError("連線逾時", "retry") from None
        except ssl.SSLError:
            raise SendError("HTTPS 憑證驗證失敗", "retry") from None
        except (OSError, http.client.HTTPException):
            raise SendError("無法連線到對方伺服器", "retry") from None
        if 200 <= status < 300:
            return status
        if status == 429:
            raise SendError("對方限速（HTTP 429），稍後重送", "rate", _retry_after(rh))
        if status in (401, 403, 404, 410):
            raise SendError(f"網址失效或沒有權限（HTTP {status}），已暫停此頻道，請檢查網址後重新測試", "auth")
        if 300 <= status < 400:
            raise SendError(f"對方要求轉址（HTTP {status}），基於安全不跟隨，請改填最終網址", "fatal")
        if status == 408 or status >= 500:
            raise SendError(f"對方伺服器錯誤（HTTP {status}），稍後重試", "retry")
        raise SendError(f"對方拒絕（HTTP {status}）", "fatal")


# ── 通用 webhook 簽章（Standard Webhooks）─────────────────


def sign(secret: str, msg_id: str, timestamp: int, body: bytes) -> str:
    """`webhook-signature: v1,<base64(HMAC-SHA256(secret, id.timestamp.body))>`；whsec_ 開頭的密鑰以 base64 解碼"""
    if secret.startswith("whsec_"):
        try:
            key = base64.b64decode(secret[6:], validate=True)
        except ValueError:
            key = secret.encode("utf-8")
    else:
        key = secret.encode("utf-8")
    mac = hmac.new(key, f"{msg_id}.{timestamp}.".encode() + body, hashlib.sha256).digest()
    return "v1," + base64.b64encode(mac).decode("ascii")


def signed_headers(secret: str | None, msg_id: str, timestamp: int, body: bytes) -> dict[str, str]:
    h = {"webhook-id": msg_id, "webhook-timestamp": str(timestamp)}
    if secret:
        h["webhook-signature"] = sign(secret, msg_id, timestamp, body)
    return h
