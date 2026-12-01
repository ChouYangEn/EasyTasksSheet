"""團隊排程（/api/insights）的純函式彙總：需要留意（六類）與每人每週負載。

規格見 docs/design/admin-oversight.md §4.4。不碰資料庫：呼叫端傳入狀態類別、成員、未刪除的任務（API 形狀，
已附依賴欄位）、有效依賴邊的狀態、下游數與最後留言時間。判定一律呼叫 task_focus.matches_focus，
與 GET /api/tasks?focus= 的筆數一致。

負載（D 部分）：
- 週：週一至週日（config.TZ），從本週起連續 N 週
- 成員：is_active = 1 且 in_overview = 1；指派給其他帳號的任務不出現在任何一列，也不算「未指派」
- 任務：未刪除、類別 ≠ done；沒有任何日期 → 只算進 unscheduled
- 有效區間 [max(s, 今天), max(e, 今天)]（s = 開始日 ?? 到期日，e = 到期日 ?? 開始日）；與某週重疊即計 1 件
- 剩餘工時 = 預估 × (100 − 進度) / 100，依有效區間落在該週的日曆天數比例分配
- busy = 件數 ≥ BUSY_TASKS 或（有填估時且工時 ≥ BUSY_HOURS）；只用中性色呈現、不排名（product-principles.md）
"""

from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any, Iterable, Mapping

from .features._overview_compute import week_of
from .task_focus import DUE_SOON_DAYS, FOCUS_KEYS, STALE_DAYS, due_offset, idle_days, last_activity, matches_focus

BUSY_TASKS = 6
BUSY_HOURS = 40
#: 「需要留意」每類最多回傳的任務數（count 仍是全部符合的數量）
ATTENTION_ITEMS_LIMIT = 20
DEFAULT_WEEKS = 6
MIN_WEEKS, MAX_WEEKS = 2, 8

#: tasks 區塊每筆任務回傳的欄位
TASK_FIELDS = (
    "id",
    "title",
    "statusId",
    "assigneeId",
    "projectId",
    "startDate",
    "dueDate",
    "estimateHours",
    "progress",
    "updatedAt",
    "isBlocked",
    "blockedByCount",
    "scheduleConflict",
    "delayDays",
    "projectedEnd",
)


def _round1(n: float) -> int | float:
    r = math.floor(n * 10 + 0.5) / 10
    return int(r) if r == int(r) else r


def parse_weeks(raw: str | None) -> int:
    try:
        n = int(raw) if raw is not None else DEFAULT_WEEKS
    except ValueError:
        n = DEFAULT_WEEKS
    return max(MIN_WEEKS, min(MAX_WEEKS, n))


def week_ranges(now: int, time_zone: str, weeks: int) -> list[dict[str, Any]]:
    start0 = date.fromisoformat(week_of(now, time_zone)["start"])
    out = []
    for i in range(weeks):
        s = start0 + timedelta(days=7 * i)
        out.append({"start": s.isoformat(), "end": (s + timedelta(days=6)).isoformat(), "current": i == 0})
    return out


def _due_key(t: Mapping[str, Any]) -> tuple:
    due = t.get("dueDate")
    return (due is None, due or "", t["id"])


def remaining_hours(t: Mapping[str, Any]) -> float | None:
    est = t.get("estimateHours")
    if est is None:
        return None
    progress = min(100, max(0, int(t.get("progress") or 0)))
    return float(est) * (100 - progress) / 100


def effective_range(t: Mapping[str, Any], today: str) -> tuple[date, date] | None:
    """負載用的有效區間；沒有任何日期回 None"""
    s = t.get("startDate") or t.get("dueDate")
    e = t.get("dueDate") or t.get("startDate")
    if not s or not e:
        return None
    ds, de, dt = date.fromisoformat(s), date.fromisoformat(e), date.fromisoformat(today)
    if de < ds:  # 資料異常（到期早於開始）：視為單日
        de = ds
    ds, de = max(ds, dt), max(de, dt)
    return ds, de


def compute_workload(
    users: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    categories: Mapping[int, str],
    weeks: list[dict[str, Any]],
    today: str,
) -> dict[str, Any]:
    members = [u for u in users if u.get("isActive", True) and u.get("inOverview", True)]
    member_ids = {u["id"] for u in members}
    week_dates = [(date.fromisoformat(w["start"]), date.fromisoformat(w["end"])) for w in weeks]

    def empty() -> dict[str, Any]:
        return {
            "cells": [{"tasks": [], "hours": 0.0, "hoursKnown": 0} for _ in weeks],
            "unscheduled": [],
        }

    acc: dict[Any, dict[str, Any]] = {uid: empty() for uid in member_ids}
    acc[None] = empty()
    for t in tasks:
        if categories.get(t["statusId"]) == "done":
            continue
        key = t.get("assigneeId")
        if key is not None and key not in member_ids:
            continue
        bucket = acc[key]
        rng = effective_range(t, today)
        if rng is None:
            bucket["unscheduled"].append(t)
            continue
        ds, de = rng
        total = (de - ds).days + 1
        r = remaining_hours(t)
        for i, (ws, we) in enumerate(week_dates):
            lo, hi = max(ds, ws), min(de, we)
            if lo > hi:
                continue
            cell = bucket["cells"][i]
            cell["tasks"].append(t)
            if r is not None:
                cell["hours"] += r * ((hi - lo).days + 1) / total
                cell["hoursKnown"] += 1

    def out_row(bucket: dict[str, Any]) -> dict[str, Any]:
        cells = []
        for c in bucket["cells"]:
            count = len(c["tasks"])
            hours = _round1(c["hours"])
            cells.append(
                {
                    "count": count,
                    "hours": hours,
                    "hoursKnown": c["hoursKnown"],
                    "busy": count >= BUSY_TASKS or (c["hoursKnown"] > 0 and hours >= BUSY_HOURS),
                    "taskIds": [t["id"] for t in sorted(c["tasks"], key=_due_key)],
                }
            )
        uns = sorted(bucket["unscheduled"], key=lambda t: (-(t.get("updatedAt") or 0), t["id"]))
        return {"weeks": cells, "unscheduled": {"count": len(uns), "taskIds": [t["id"] for t in uns]}}

    return {
        "members": [
            {
                "user": {"id": u["id"], "username": u["username"], "displayName": u["displayName"]},
                **out_row(acc[u["id"]]),
            }
            for u in sorted(members, key=lambda u: u["id"])
        ],
        "unassigned": out_row(acc[None]),
    }


def compute_attention(
    tasks: list[dict[str, Any]],
    categories: Mapping[int, str],
    edge_states: Iterable[Mapping[str, Any]],
    downstream: Mapping[int, int],
    last_comments: Mapping[int, int],
    today: str,
    now: int,
) -> tuple[list[dict[str, Any]], set[int]]:
    """六類需要留意；回傳 (attention, 被引用的任務 id)"""
    # 衝突的原因：取 shortByDays 最大的衝突邊（同值取較小的前置任務 id）
    worst: dict[int, Mapping[str, Any]] = {}
    for e in edge_states:
        if e["state"] != "conflict":
            continue
        cur = worst.get(e["blockedId"])
        if cur is None or (e["shortByDays"], -e["blockerId"]) > (cur["shortByDays"], -cur["blockerId"]):
            worst[e["blockedId"]] = e

    matched: dict[str, list[dict[str, Any]]] = {k: [] for k in FOCUS_KEYS}
    for t in tasks:
        cat = categories.get(t["statusId"], "todo")
        for key in FOCUS_KEYS:
            if matches_focus(t, key, category=cat, today=today, now_ms=now, last_comment_at=last_comments.get(t["id"])):
                matched[key].append(t)

    def item(key: str, t: dict[str, Any]) -> dict[str, Any]:
        out: dict[str, Any] = {"taskId": t["id"]}
        if key == "conflict":
            e = worst.get(t["id"])
            out.update(
                {
                    "delayDays": t.get("delayDays"),
                    "shortByDays": e["shortByDays"] if e else None,
                    "blockerId": e["blockerId"] if e else None,
                    "blockerEnd": e["blockerEnd"] if e else None,
                }
            )
        elif key == "blocking":
            out["downstream"] = downstream.get(t["id"], int(t.get("blocksCount") or 0))
        elif key == "overdue":
            out["overdueDays"] = -due_offset(today, t["dueDate"])
        elif key == "due-soon":
            out["dueInDays"] = due_offset(today, t["dueDate"])
        elif key == "stale":
            lc = last_comments.get(t["id"])
            out["idleDays"] = idle_days(t, now, lc)
            out["lastActivityAt"] = last_activity(t, lc)
        return out

    def sort_key(key: str):
        if key == "conflict":
            return lambda x: (x.get("delayDays") is None, -(x.get("delayDays") or 0), x["taskId"])
        if key == "blocking":
            return lambda x: (-x["downstream"], x["_due"] is None, x["_due"] or "", x["taskId"])
        if key in ("overdue", "due-soon"):
            return lambda x: (x["_due"], x["taskId"])
        if key == "stale":
            return lambda x: (-x["idleDays"], x["taskId"])
        return lambda x: (-x["_updated"], x["taskId"])

    attention: list[dict[str, Any]] = []
    referenced: set[int] = set()
    for key in FOCUS_KEYS:
        rows = []
        for t in matched[key]:
            it = item(key, t)
            it["_due"] = t.get("dueDate")
            it["_updated"] = t.get("updatedAt") or 0
            rows.append(it)
        rows.sort(key=sort_key(key))
        items = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows[:ATTENTION_ITEMS_LIMIT]]
        for it in items:
            referenced.add(it["taskId"])
            if it.get("blockerId") is not None:
                referenced.add(it["blockerId"])
        attention.append({"key": key, "count": len(rows), "items": items})
    return attention, referenced


def compute_insights(
    *,
    categories: Mapping[int, str],
    users: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    edge_states: list[Mapping[str, Any]],
    downstream: Mapping[int, int],
    last_comments: Mapping[int, int],
    today: str,
    now: int,
    time_zone: str,
    weeks: int = DEFAULT_WEEKS,
) -> dict[str, Any]:
    """tasks：未刪除的任務（API 形狀，含 isBlocked / scheduleConflict / blocksCount / delayDays / projectedEnd）"""
    week_list = week_ranges(now, time_zone, weeks)
    attention, referenced = compute_attention(tasks, categories, edge_states, downstream, last_comments, today, now)
    workload = compute_workload(users, tasks, categories, week_list, today)
    for row in (*workload["members"], workload["unassigned"]):
        for cell in row["weeks"]:
            referenced.update(cell["taskIds"])
        referenced.update(row["unscheduled"]["taskIds"])
    by_id = {t["id"]: t for t in tasks}
    return {
        "today": today,
        "thresholds": {
            "staleDays": STALE_DAYS,
            "dueSoonDays": DUE_SOON_DAYS,
            "busyTasks": BUSY_TASKS,
            "busyHours": BUSY_HOURS,
        },
        "attention": attention,
        "weeks": week_list,
        "workload": workload,
        "tasks": [{f: by_id[i].get(f) for f in TASK_FIELDS} for i in sorted(referenced) if i in by_id],
    }
