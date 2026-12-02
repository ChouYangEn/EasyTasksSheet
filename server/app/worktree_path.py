"""worktree 路徑的編碼處理（純函式；掃描 / 回報 / 貼上 / 比對共用；docs/design/eng-tracking.md §2.1）。

背景：git 輸出路徑一律是 UTF-8 位元組。中文 Windows 的 PowerShell 5.1 預設以 cp950（Big5）解讀外部程式輸出，
`git worktree list | Set-Clipboard` 會把含中文的路徑變成亂碼（無法解碼的位元組變成 `?` / U+FFFD，資訊已遺失）。
另外 git 在某些情況（`core.quotepath`、路徑含換行 / 引號 / 控制字元）會把路徑寫成 C 風格的 `"..."`，
非 ASCII 位元組以八進位（例如 `\\346\\270\\254`）跳脫。

- unquote_c：還原 git 的 `"..."` 與八進位跳脫（以 UTF-8 解碼）
- repair_mojibake：「UTF-8 被當成 cp950 / cp1252 解讀、但沒有遺失」的亂碼可完整還原
- is_garbled：路徑含 U+FFFD、`?`（Windows 路徑不允許），或是可還原的亂碼 → 可能有亂碼
- garbled_matches：亂碼路徑與正確路徑是否對得上（ASCII 部分依序都在、亂碼段對應到含非 ASCII 的片段），
  用於重新掃描 / 回報 / 貼上時以正確路徑覆蓋舊的亂碼紀錄
"""

from __future__ import annotations

import re

_ESCAPES = {
    "a": 0x07,
    "b": 0x08,
    "t": 0x09,
    "n": 0x0A,
    "v": 0x0B,
    "f": 0x0C,
    "r": 0x0D,
    '"': 0x22,
    "\\": 0x5C,
}

_REPAIR_ENCODINGS = ("cp950", "cp1252")
_OCTAL = re.compile(r"[0-3][0-7]{2}")


def unquote_c(s: str) -> str:
    """git 的 C 風格引號路徑 → 原字串；不是 `"..."` 形式時原樣回傳"""
    t = s.strip()
    if len(t) < 2 or not (t.startswith('"') and t.endswith('"')):
        return s
    body = t[1:-1]
    out = bytearray()
    i = 0
    while i < len(body):
        c = body[i]
        if c != "\\" or i + 1 >= len(body):
            out += c.encode("utf-8")
            i += 1
            continue
        n = body[i + 1]
        if _OCTAL.fullmatch(body[i + 1 : i + 4]):
            out.append(int(body[i + 1 : i + 4], 8))
            i += 4
        elif n in _ESCAPES:
            out.append(_ESCAPES[n])
            i += 2
        else:  # 不認得的跳脫：保留原樣
            out += ("\\" + n).encode("utf-8")
            i += 2
    return out.decode("utf-8", errors="replace")


def repair_mojibake(s: str) -> str | None:
    """UTF-8 位元組被誤以 cp950 / cp1252 解讀、且沒有遺失資訊時，還原成正確字串；不是這種亂碼時回傳 None"""
    if s.isascii():
        return None
    for enc in _REPAIR_ENCODINGS:
        try:
            fixed = s.encode(enc).decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            continue
        if fixed != s and not fixed.isascii() and not any(ord(ch) < 0x20 for ch in fixed):
            return fixed
    return None


def is_garbled(path: str | None) -> bool:
    """路徑可能有亂碼：含 U+FFFD、含 `?`（Windows 路徑不允許，git 也不會產生），或可還原的 cp950 / cp1252 亂碼"""
    if not path:
        return False
    return "�" in path or "?" in path or repair_mojibake(path) is not None


def _norm(p: str) -> str:
    s = p.strip().replace("\\", "/")
    return s.rstrip("/") if len(s) > 1 else s


def _garbage(ch: str) -> bool:
    return ch == "?" or ch == "�" or not ch.isascii()


#: 一段亂碼對應的片段：至少含一個非 ASCII 字元（cp950 解碼時亂碼段可能吃掉相鄰的 ASCII，例如空白或斜線）
_RUN = r".*?[^\x00-\x7f].*?"
#: 亂碼段過多時不比對（避免正規式回溯過久；這種路徑請手動修正）
_MAX_RUNS = 8
#: 樣式中至少要有這麼多 ASCII 字元，避免過短的樣式對到任意路徑
_MIN_LITERAL = 6


def garbled_pattern(path: str) -> re.Pattern[str] | None:
    """亂碼路徑 → 比對用的正規式：ASCII 字元照字面依序出現，每段連續亂碼字元對應 _RUN。沒有亂碼段時回傳 None"""
    norm = _norm(path)
    parts: list[str] = []
    runs = literal = 0
    i = 0
    while i < len(norm):
        if _garbage(norm[i]):
            while i < len(norm) and _garbage(norm[i]):
                i += 1
            parts.append(_RUN)
            runs += 1
        else:
            parts.append(re.escape(norm[i]))
            literal += 1
            i += 1
    if runs == 0 or runs > _MAX_RUNS or literal < _MIN_LITERAL:
        return None
    return re.compile("".join(parts), re.IGNORECASE | re.DOTALL)


def garbled_matches(garbled: str, candidate: str) -> bool:
    """garbled（可能有亂碼）是否就是 candidate（正確路徑）的亂碼版本。candidate 本身也像亂碼時不算"""
    if not is_garbled(garbled) or is_garbled(candidate):
        return False
    fixed = repair_mojibake(garbled)
    if fixed is not None and _norm(fixed).lower() == _norm(candidate).lower():
        return True
    pat = garbled_pattern(garbled)
    return pat is not None and pat.fullmatch(_norm(candidate)) is not None


def branch_compatible(a: str | None, b: str | None) -> bool:
    """分支相同，或任一方沒有分支 / 分支本身可能是亂碼"""
    a, b = (a or "").strip(), (b or "").strip()
    if not a or not b or is_garbled(a) or is_garbled(b):
        return True
    return a == b
