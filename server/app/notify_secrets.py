"""通知管道的機密加解密（SMTP 密碼、webhook 網址、通用 webhook 的簽章密鑰）。docs/design/notifications.md §機密

- AES-256-GCM（`cryptography`，整站搬家包已在用）。密文格式：`v1:<base64(12 bytes nonce + ciphertext)>`。
- 金鑰來源依序：環境變數 `NOTIFY_SECRET_KEY`（任意字串，以 SHA-256 衍生 32 bytes）；
  資料庫旁的 `notify.key`（不存在時自動產生 32 bytes 隨機值，只有擁有者可讀）。記憶體資料庫（測試）用行程內的隨機金鑰。
- 金鑰檔不在 .db 備份與整站搬家包內：資料庫外流時讀不出機密；還原到新機器後解不開，後台顯示「需要重新輸入」。
- 擋得住「備份檔外流」，擋不住「整台 server 被入侵」（金鑰與資料庫在同一台機器上）。
"""

from __future__ import annotations

import base64
import hashlib
import logging
import os
import secrets
import threading
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

log = logging.getLogger("server.notify")

PREFIX = "v1:"
KEY_FILE_NAME = "notify.key"

_lock = threading.Lock()
_cache: dict[str, bytes] = {}


class SecretUnavailable(Exception):
    """密文無法解開（金鑰換了，例如還原到新機器）：需要管理員重新輸入"""


def key_path_for(db_path: str) -> Path | None:
    if not db_path or db_path == ":memory:":
        return None
    return Path(db_path).resolve().parent / KEY_FILE_NAME


def load_key(db_path: str, env_key: str | None) -> bytes:
    """取得金鑰（快取）。env_key 有值時優先，否則讀 / 建立資料庫旁的 notify.key。"""
    if env_key:
        return hashlib.sha256(env_key.encode("utf-8")).digest()
    cache_key = db_path or ":memory:"
    with _lock:
        hit = _cache.get(cache_key)
        if hit is not None:
            return hit
        path = key_path_for(db_path)
        if path is None:
            key = secrets.token_bytes(32)
        else:
            key = _read_or_create(path)
        _cache[cache_key] = key
        return key


def _read_or_create(path: Path) -> bytes:
    if path.exists():
        raw = path.read_bytes().strip()
        try:
            key = base64.b64decode(raw, validate=True)
        except ValueError:
            key = b""
        if len(key) == 32:
            return key
        log.warning("%s 內容不是 32 bytes 的金鑰，改用其 SHA-256 衍生值", path)
        return hashlib.sha256(raw).digest()
    path.parent.mkdir(parents=True, exist_ok=True)
    key = secrets.token_bytes(32)
    # 先寫暫存檔再改名，避免寫到一半；權限 600（Windows 上 chmod 只影響唯讀旗標，不影響結果）
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(base64.b64encode(key) + b"\n")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)
    return key


def encrypt(key: bytes, plaintext: str) -> str:
    nonce = secrets.token_bytes(12)
    ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), b"tasks-sheets-notify")
    return PREFIX + base64.b64encode(nonce + ct).decode("ascii")


def decrypt(key: bytes, token: str) -> str:
    if not token.startswith(PREFIX):
        raise SecretUnavailable("格式不正確")
    try:
        raw = base64.b64decode(token[len(PREFIX) :], validate=True)
        return AESGCM(key).decrypt(raw[:12], raw[12:], b"tasks-sheets-notify").decode("utf-8")
    except (InvalidTag, ValueError) as e:
        raise SecretUnavailable("金鑰不符") from e


def hint(secret: str) -> str:
    """顯示用遮罩：只露出最後 4 個字元"""
    s = secret.strip()
    if len(s) <= 8:
        return "••••"
    return "…" + s[-4:]
