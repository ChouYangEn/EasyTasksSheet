"""工作樹：中文路徑亂碼（解析、八進位跳脫、以正確路徑覆蓋亂碼紀錄）與所屬專案（自動對應 / 手動指定）"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from server.app import worktree_paste as wp
from server.app import worktree_scan as ws
from server.app.features.eng import ProjectResolver, build_overview
from server.app.worktree_path import (
    branch_compatible,
    garbled_matches,
    is_garbled,
    repair_mojibake,
    unquote_c,
)

from .helpers import FakeClock, create_test_app, create_test_user, login_as

TOKEN = "report-secret-xyz"
#: 使用者回報的實際亂碼紀錄（PowerShell 5.1 以 cp950 解讀 git 的 UTF-8 輸出）
USER_GARBLED = "C:/Users/629/Desktop/local?洌???worktrees/pyDMS_ntr"
CJK_PATH = "C:/Users/629/Desktop/local 的專案 worktrees/pyDMS_ntr"


def powershell_cp950(s: str) -> str:
    """模擬 PowerShell 5.1（主控台字碼頁 950）讀取 git 的 UTF-8 輸出：無法解碼的位元組變成 ?"""
    return s.encode("utf-8").decode("cp950", errors="replace").replace("\ufffd", "?")


# ── 純函式 ──


def test_unquote_c_octal_and_escapes():
    quoted = '"C:/a/' + "".join(f"\\{b:03o}" for b in "測試".encode()) + ' b/\\"x\\"\\\\y"'
    assert unquote_c(quoted) == 'C:/a/測試 b/"x"\\y'
    assert unquote_c("C:/plain/路徑") == "C:/plain/路徑"  # 非引號格式原樣
    assert unquote_c('"only-start') == '"only-start'
    full = '"D:/' + "".join(f"\\{b:03o}" for b in "全形／資料夾".encode()) + '"'
    assert unquote_c(full) == "D:/全形／資料夾"


def test_repair_mojibake_lossless_only():
    s = "C:/x/測試/wt"
    bad = s.encode("utf-8").decode("cp950")  # 這兩個字剛好能完整轉換（無遺失）
    assert bad != s and repair_mojibake(bad) == s
    latin = "C:/x/café".encode("utf-8").decode("cp1252")
    assert repair_mojibake(latin) == "C:/x/café"
    # 正常的中文、全形、空白路徑不會被誤判
    for ok in ("C:/x/測試 資料夾/ａｂｃ", "C:/x/本機的專案", "/home/a/café", "C:/plain"):
        assert repair_mojibake(ok) is None and not is_garbled(ok)


def test_is_garbled():
    assert is_garbled(USER_GARBLED)
    assert is_garbled("C:/x/\ufffd\ufffd/wt")
    assert is_garbled(powershell_cp950(CJK_PATH))
    assert not is_garbled(CJK_PATH) and not is_garbled("") and not is_garbled(None)


def test_garbled_matches_user_record():
    # 使用者那筆：ASCII 部分依序都在、亂碼段對應到中文 → 對得上
    assert garbled_matches(USER_GARBLED, "C:/Users/629/Desktop/local端專案worktrees/pyDMS_ntr")
    assert garbled_matches(USER_GARBLED, "c:\\Users\\629\\Desktop\\local 的 worktrees\\pyDMS_ntr")
    # 其他 worktree、沒有中文的路徑、本身也是亂碼的路徑：對不上
    assert not garbled_matches(USER_GARBLED, "C:/Users/629/Desktop/local端worktrees/pyDMS_other")
    assert not garbled_matches(USER_GARBLED, "C:/Users/629/Desktop/localworktrees/pyDMS_ntr")
    assert not garbled_matches(USER_GARBLED, USER_GARBLED)
    assert not garbled_matches("C:/Users/x/ok", "C:/Users/x/ok")  # 不是亂碼
    assert not garbled_matches("C:/?", "C:/中文")  # 樣式過短


@pytest.mark.parametrize(
    "path",
    [
        CJK_PATH,
        "C:/Users/629/Desktop/local 的 worktrees／全形/pyDMS_ntr",
        "D:/專案 A/工作樹（測試）/feat-x",
        "C:/x/測試/wt",
    ],
)
def test_powershell_garbled_matches_original(path):
    garbled = powershell_cp950(path)
    assert garbled != path and is_garbled(garbled)
    assert garbled_matches(garbled, path)


def test_branch_compatible():
    assert branch_compatible("feat/a", "feat/a") and branch_compatible("", "feat/a") and branch_compatible(None, "x")
    assert branch_compatible("feat/??", "feat/中文")
    assert not branch_compatible("feat/a", "feat/b")


def test_scan_porcelain_parser_unquotes():
    octal = "".join(f"\\{b:03o}" for b in "中文".encode())
    text = f'worktree C:/r/main\nHEAD {"a" * 40}\nbranch refs/heads/main\n\nworktree "C:/r/{octal} wt"\nHEAD {"b" * 40}\nbranch refs/heads/feat/x\n'
    entries = ws.parse_porcelain(text)
    assert [e["path"] for e in entries] == ["C:/r/main", "C:/r/中文 wt"]
    assert "core.quotepath=false" in ws.SAFE_CONFIG


def test_paste_parser_quoted_repaired_and_garbled():
    octal = "".join(f"\\{b:03o}" for b in "中文".encode())
    lossless = "C:/x/測試/wt".encode("utf-8").decode("cp950")
    text = "\n".join(
        [
            "C:/x/main                      1111111 [main]",
            f'worktree "C:/x/{octal} 資料夾"',
            "HEAD " + "2" * 40,
            "branch refs/heads/feat/q",
            "",
            f"{lossless}                     3333333 [feat/r]",
            f"{powershell_cp950(CJK_PATH)}   4444444 [feat/nturanking-three-stages]",
        ]
    )
    r = wp.parse_worktree_list(text)
    by = {e.lineNo: e for e in r.entries}
    assert by[2].path == "C:/x/中文 資料夾" and by[2].pathEncoding == ""
    assert by[6].path == "C:/x/測試/wt" and by[6].pathEncoding == "repaired" and by[6].originalPath == lossless
    assert by[7].pathEncoding == "garbled" and by[7].branch == "feat/nturanking-three-stages"
    assert by[1].pathEncoding == ""


# ── API ──


def setup(role: str = "manager", tmp: Path | None = None):
    clock = FakeClock()
    t = create_test_app(now=clock.now)
    t.app.state.eng_report_token = TOKEN
    if tmp is not None:
        t.app.state.machine_home = str(tmp / "home")
    user = create_test_user(t.db, role=role)
    return t, clock, user, login_as(t, user)


def report(t, body):
    return t.http.post(
        "/api/eng/worktrees/report",
        content=json.dumps(body),
        headers={"content-type": "application/json", "x-report-token": TOKEN},
    )


def add_record(api, **kw):
    res = api.request("POST", "/api/eng/worktree-records", {"machine": "629曉恩", **kw})
    assert res.status_code == 201, res.text
    return res.json()


def overview(api):
    return api.get("/api/eng/worktrees").json()


def all_records(api):
    return [r for g in overview(api)["machines"] for r in g["records"]]


def test_record_exposes_path_suspect():
    _t, _c, _u, api = setup()
    rec = add_record(api, path=USER_GARBLED, branch="feat/nturanking-three-stages")
    assert rec["pathSuspect"] is True
    assert add_record(api, path=CJK_PATH, branch="x")["pathSuspect"] is False


def test_report_overwrites_garbled_record_without_duplicate():
    t, _c, _u, api = setup()
    rec = add_record(api, path=USER_GARBLED, branch="feat/nturanking-three-stages", purpose="保留")
    other = add_record(api, path="C:/Users/629/Desktop/elsewhere/wt", branch="feat/other")
    res = report(
        t,
        {
            "machine": "629曉恩",
            "machineId": "machine-0001",
            "repo": "pyDMS",
            "worktrees": [
                {"path": CJK_PATH, "branch": "feat/nturanking-three-stages", "headSha": "abcdef1"},
                {"path": "C:/Users/629/Desktop/elsewhere/wt", "branch": "feat/other", "headSha": "abcdef2"},
            ],
        },
    )
    assert res.status_code == 200 and res.json()["repairedPaths"] == 1
    rows = {r["id"]: r for r in t.db.all("SELECT * FROM worktree_records")}
    assert len(rows) == 2  # 沒有多出一筆
    assert rows[rec["id"]]["path"] == CJK_PATH and rows[rec["id"]]["purpose"] == "保留"
    assert rows[other["id"]]["path"] == "C:/Users/629/Desktop/elsewhere/wt"
    recs = all_records(api)
    assert all(not r["pathSuspect"] and r["hint"] is None for r in recs)
    # 回報快照全部已登記
    reports = [rp for g in overview(api)["machines"] for rp in g["reports"]]
    assert all(rp["registered"] for rp in reports)


def test_report_with_quoted_path_and_garbled_snapshot_row_is_overwritten():
    t, _c, _u, _api = setup()
    garbled = powershell_cp950(CJK_PATH)
    base = {"machine": "PC", "machineId": "machine-0002", "repo": "r"}
    assert report(t, {**base, "worktrees": [{"path": garbled, "branch": "feat/a", "headSha": "abcdef1"}]}).status_code == 200
    octal = "".join(f"\\{b:03o}" for b in CJK_PATH.encode())
    assert report(t, {**base, "worktrees": [{"path": f'"{octal}"', "branch": "feat/a", "headSha": "abcdef1"}]}).status_code == 200
    rows = t.db.all("SELECT * FROM worktree_reports")
    assert [r["path"] for r in rows] == [CJK_PATH] and rows[0]["missing_since"] is None


def test_overview_offers_fix_for_garbled_record():
    records = [
        {"id": 1, "machine": "PC", "machineId": None, "path": USER_GARBLED, "branch": "feat/n", "status": "active", "headSha": None}
    ]
    reports = [
        {
            "id": 9,
            "machine": "PC",
            "machineId": None,
            "repo": "r",
            "path": CJK_PATH,
            "branch": "feat/n",
            "headSha": "abcdef1",
            "missingSince": None,
            "reportedAt": 1,
        }
    ]
    g = build_overview(records, reports)[0]
    rec = g["records"][0]
    assert rec["hint"] == "moved" and rec["garbledFix"] is True and rec["moveTo"]["path"] == CJK_PATH
    assert g["reports"][0]["movedFrom"] == 1


def test_paste_fixes_garbled_record():
    t, _c, _u, api = setup()
    rec = add_record(api, path=USER_GARBLED, branch="feat/nturanking-three-stages")
    text = f"C:/Users/629/Desktop/main  1111111 [main]\n{CJK_PATH}  2222222 [feat/nturanking-three-stages]\n"
    prev = api.request("POST", "/api/eng/worktrees/paste/preview", {"text": text, "machine": "629曉恩"}).json()
    item = prev["items"][1]
    assert item["action"] == "moved" and item["fixesGarbled"] is True and item["recordId"] == rec["id"]
    res = api.request(
        "POST", "/api/eng/worktrees/paste/apply", {"text": text, "machine": "629曉恩", "selected": [2]}
    ).json()
    assert res["updated"] == 1 and res["created"] == 0
    assert t.db.all("SELECT path FROM worktree_records")[0]["path"] == CJK_PATH


GIT = shutil.which("git")
needs_git = pytest.mark.skipif(GIT is None, reason="需要 git")


def git(cwd: Path, *args: str) -> None:
    env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0"}
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", *args],
        cwd=cwd,
        env=env,
        capture_output=True,
        check=True,
    )


@needs_git
def test_scan_cjk_space_fullwidth_paths_and_fix_garbled(tmp_path):
    root = tmp_path / "根目錄"
    proj = root / "主專案"
    proj.mkdir(parents=True)
    git(proj, "init", "-q")
    (proj / "a.txt").write_text("1")
    git(proj, "add", ".")
    git(proj, "commit", "-qm", "init")
    wt_path = root / "local 的 worktrees／全形" / "pyDMS_ntr"
    git(proj, "worktree", "add", "-q", "-b", "feat/nturanking-three-stages", str(wt_path))
    result = ws.scan_repo(proj)
    assert result.repo == "主專案"
    [w] = result.worktrees
    assert w.path == ws.normalize_path(os.path.realpath(wt_path)) and "\ufffd" not in w.path
    assert w.branch == "feat/nturanking-three-stages" and not w.isPrunable

    t, _c, _u, api = setup(tmp=tmp_path)
    t.app.state.worktree_scan_roots = str(root)
    host = ws.local_machine(home=str(tmp_path / "home"))["machineName"]
    rec = api.request(
        "POST",
        "/api/eng/worktree-records",
        {"machine": host, "path": powershell_cp950(w.path), "branch": "feat/nturanking-three-stages"},
    ).json()
    assert rec["pathSuspect"]
    body = api.request("POST", "/api/eng/worktrees/scan", {"path": str(proj)}).json()
    [item] = body["items"]
    assert item["action"] == "moved" and item["fixesGarbled"] and item["recordId"] == rec["id"]
    res = api.request("POST", "/api/eng/worktrees/scan/apply", {"path": str(proj), "paths": [item["path"]]}).json()
    assert res["moved"] == 1 and res["created"] == 0
    assert [r["path"] for r in t.db.all("SELECT path FROM worktree_records")] == [w.path]


# ── 所屬專案 ──


def make_project(t, name, archived=0):
    t.db.execute(
        "INSERT INTO projects (name, color, is_archived, sort_order, created_at, updated_at) VALUES (?, 'green', ?, 0, 0, 0)",
        (name, archived),
    )
    return t.db.scalar("SELECT max(id) FROM projects")


def test_project_resolver_rules():
    projects = [
        {"id": 1, "name": "pyDMS", "is_archived": 0},
        {"id": 2, "name": "TasksSheets", "is_archived": 0},
        {"id": 3, "name": "Dup", "is_archived": 0},
        {"id": 4, "name": "dup", "is_archived": 0},
        {"id": 5, "name": "Old", "is_archived": 1},
        {"id": 6, "name": "old", "is_archived": 0},
        {"id": 7, "name": "實驗平台", "is_archived": 0},
    ]
    links = [{"project": "實驗平台", "github_repo": "lab/exp-platform"}]
    r = ProjectResolver(projects, links)
    assert r.resolve("pyDMS") == 1 and r.resolve("py-dms") == 1 and r.resolve("PY_DMS") == 1
    assert r.resolve("tasks sheets") == 2
    assert r.resolve("dup") is None  # 名稱不唯一 → 不對應
    assert r.resolve("OLD") == 6  # 優先未封存者
    assert r.resolve("exp-platform") == 7  # 透過 GitHub 連動
    assert r.resolve("") is None and r.resolve(None) is None and r.resolve("unknown") is None
    assert r.for_record({"repo": "pyDMS", "projectSet": False}) == (1, True)
    assert r.for_record({"repo": "pyDMS", "projectSet": True, "projectId": None}) == (None, False)
    assert r.for_record({"repo": "x", "projectSet": True, "projectId": 2}) == (2, False)


def test_record_project_auto_manual_and_reset():
    t, _c, _u, api = setup()
    p1 = make_project(t, "pyDMS")
    p2 = make_project(t, "Other")
    rec = add_record(api, path="C:/a/wt", repo="pyDMS")
    [r] = all_records(api)
    assert r["projectId"] == p1 and r["projectAuto"] is True
    # 手動指定其他專案
    res = api.request("PATCH", f"/api/eng/worktree-records/{rec['id']}", {"projectId": p2})
    assert res.status_code == 200 and res.json()["projectId"] == p2 and res.json()["projectSet"] is True
    [r] = all_records(api)
    assert r["projectId"] == p2 and r["projectAuto"] is False
    # 手動設為「不屬於任何專案」
    api.request("PATCH", f"/api/eng/worktree-records/{rec['id']}", {"projectId": None})
    [r] = all_records(api)
    assert r["projectId"] is None and r["projectAuto"] is False
    # 改回自動
    api.request("PATCH", f"/api/eng/worktree-records/{rec['id']}", {"projectAuto": True})
    [r] = all_records(api)
    assert r["projectId"] == p1 and r["projectAuto"] is True
    # 不存在的專案 → 400；新增時也可直接指定
    assert api.request("PATCH", f"/api/eng/worktree-records/{rec['id']}", {"projectId": 9999}).status_code == 400
    rec2 = add_record(api, path="C:/b/wt", projectId=p2)
    assert rec2["projectId"] == p2 and rec2["projectSet"] is True
    # 刪除專案 → 手動指定的紀錄變成「無專案」
    t.db.execute("DELETE FROM projects WHERE id = ?", (p2,))
    assert t.db.one("SELECT project_id FROM worktree_records WHERE id = ?", (rec2["id"],))["project_id"] is None


def test_unregistered_report_has_project():
    t, _c, _u, api = setup()
    p = make_project(t, "pyDMS")
    report(t, {"machine": "PC", "machineId": "machine-0003", "repo": "pyDMS", "worktrees": [{"path": "C:/w/a", "branch": "x"}]})
    [rp] = [rp for g in overview(api)["machines"] for rp in g["reports"]]
    assert rp["projectId"] == p and rp["registered"] is False


def test_export_includes_project_fields():
    t, _c, _u, api = setup(role="root")
    p = make_project(t, "pyDMS")
    rec = add_record(api, path="C:/a/wt", projectId=p)
    res = api.get("/api/admin/data/export")
    assert res.status_code == 200, res.text
    doc = res.json()
    [item] = [w for w in doc["worktreeRecords"] if w["path"] == rec["path"]]
    project_uid = t.db.one("SELECT uid FROM projects WHERE id = ?", (p,))["uid"]
    assert item["projectUid"] == project_uid and item["projectSet"] is True


def test_overview_issue_source_readable_by_members():
    """總覽「工程問題」沿用 GET /api/eng/issues：一般成員可讀、未登入 401"""
    t, _c, _u, api = setup(role="user")
    assert api.request("POST", "/api/eng/issues", {"title": "總覽用", "project": "pyDMS"}).status_code == 201
    res = api.get("/api/eng/issues")
    assert res.status_code == 200 and [i["title"] for i in res.json()["issues"]] == ["總覽用"]
    assert t.http.get("/api/eng/issues").status_code == 401
