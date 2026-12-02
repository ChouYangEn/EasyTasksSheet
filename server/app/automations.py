"""自動化規則引擎（docs/design/automations.md）：「某件事發生時，自動做另一件事」。

流程：任務 API（features/tasks.py 的建立 / 修改）在同一個 transaction 內呼叫 `on_task_written()`：

1. 由修改前後的資料列推出事件（`events_for_write()`）：狀態改變、被指派、建立任務。
2. 找出符合的規則（啟用中、觸發類型與設定相符、條件相符；單一任務規則只看它監看的那個任務）。
3. 每條規則包在自己的 SAVEPOINT 裡依序執行動作；任一動作失敗 → 該規則的改動全部撤回、記一筆失敗的執行紀錄，
   不影響使用者原本的操作，也不影響其他規則。
4. 動作造成的任務修改會再產生事件（連鎖），由同一個佇列繼續處理。

防止無限循環：
- 連鎖深度上限 `MAX_CHAIN_DEPTH`（使用者操作為第 0 層；第 5 層以後的事件不再觸發規則）。
- 同一個連鎖裡，「同一條規則 × 同一個任務 × 同一種事件」只執行一次（例如兩條規則互相把狀態改來改去）。
- 單一連鎖最多執行 `MAX_RUNS_PER_CHAIN` 次規則。
被略過時記一筆 skipped 的執行紀錄，讓使用者知道規則為什麼沒跑。

自動化造成的改動：
- 變更流水（changes）的 actor 為空：所有分頁（含觸發者自己）都當成「他人變更」即時重抓並高亮。
- 稽核紀錄 source = "automation"、actor_name =「自動化「規則名稱」」，可在活動歷史 / 稽核頁看到並還原。
- 任務記下 auto_rule_id / auto_rule_name / auto_at；auto_at 等於 updated_at 時畫面標示「由自動化更新」。
- 討論區留言 author_id 為空、system_label 為規則名稱（系統訊息）。

事件匯流：`add_task_listener()` 登記的訂閱者（例如通知 notify_events.py）會收到使用者操作與自動化造成的每個任務事件，
與規則同一個 transaction；訂閱者各自包在 SAVEPOINT 裡，出錯不影響主操作。

擴充新的動作類型（例如寄 Email、發 webhook）：寫一個 `ActionHandler` 子類別並 `register_action()`，
前端在 src/web/features/automations/actionRegistry.tsx 加一個項目。需要連網的動作不要在 transaction 內做，
改用 `ActionContext.after_commit()` 排到 commit 之後（背景執行緒）。詳見設計文件「擴充動作」。
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable, ClassVar, Mapping

from . import audit, audit_events
from .audit import clip, quote
from .changes import record_change
from .db import Database

log = logging.getLogger("server.automations")

#: 連鎖深度上限：使用者操作產生第 0 層事件，規則造成的修改產生下一層；深度達到此值的事件不再觸發規則
MAX_CHAIN_DEPTH = 5
#: 單一連鎖最多執行幾次規則（保險絲）
MAX_RUNS_PER_CHAIN = 50
#: 每條規則保留的執行紀錄筆數
RUNS_KEEP_PER_RULE = 50
#: 每條規則最多幾個動作
MAX_ACTIONS_PER_RULE = 10
NAME_MAX = 100
COMMENT_MAX = 2000

#: 日期觸發：由每日排程掃描產生事件（automation_schedule.py），不是任務 API 的寫入
SCHEDULED_TRIGGERS = ("due_soon", "overdue", "start_reached")
TRIGGER_TYPES = ("status_changed", "assignee_changed", "task_created", *SCHEDULED_TRIGGERS)
TRIGGER_LABELS = {
    "status_changed": "狀態改變",
    "assignee_changed": "被指派",
    "task_created": "建立任務",
    "due_soon": "到期前 N 天",
    "overdue": "已逾期",
    "start_reached": "開始日到了",
}
#: 「到期前 N 天」的 N 上限
DUE_SOON_MAX_DAYS = 60
CATEGORIES = ("todo", "doing", "done")
CATEGORY_LABELS = {"todo": "待處理類", "doing": "進行中類", "done": "完成類"}
PRIORITIES = ("none", "low", "medium", "high", "urgent")
TARGETS = ("trigger", "task")
SCOPES = ("global", "task")


class RuleError(Exception):
    """規則內容不合法（API 回 400；path 指出是哪個欄位）"""

    def __init__(self, message: str, path: list[Any] | None = None):
        super().__init__(message)
        self.message = message
        self.path = path or []


class ActionFailed(Exception):
    """動作執行失敗（記在執行紀錄，訊息給使用者看）"""


# ── 事件 ─────────────────────────────────────────────────


@dataclass
class TaskEvent:
    kind: str
    task_id: int
    before: Mapping[str, Any] | None
    after: Mapping[str, Any]
    actor_id: int | None
    depth: int = 0
    #: 由哪條規則造成（None = 使用者操作）
    rule_id: int | None = None
    #: 只交給這條規則（日期觸發：排程逐條規則判斷日期，事件只給判斷符合的那一條）
    only_rule: int | None = None


def events_for_write(
    before: Mapping[str, Any] | None,
    after: Mapping[str, Any],
    actor_id: int | None,
    depth: int = 0,
    rule_id: int | None = None,
) -> list[TaskEvent]:
    """任務修改前後 → 事件。建立任務：task_created（有負責人時另加 assignee_changed）；
    修改：狀態不同 → status_changed；負責人換成某人 → assignee_changed（改為未指派不算被指派）。"""
    tid = int(after["id"])
    out: list[TaskEvent] = []

    def ev(kind: str) -> None:
        out.append(TaskEvent(kind, tid, before, after, actor_id, depth, rule_id))

    if before is None:
        ev("task_created")
        if after["assignee_id"] is not None:
            ev("assignee_changed")
        return out
    if before["status_id"] != after["status_id"]:
        ev("status_changed")
    if after["assignee_id"] is not None and before["assignee_id"] != after["assignee_id"]:
        ev("assignee_changed")
    return out


# ── 事件匯流的訂閱者（例如通知：notify_events.py）──────────

#: 任務事件的訂閱者：fn(conn, events, now)。使用者操作與自動化造成的修改都會通知（同一個 transaction 內）。
TaskListener = Callable[[sqlite3.Connection, list[TaskEvent], int], None]
#: 系統留言（自動化的「留言」動作）的訂閱者：fn(conn, comment_row, actor_name, now)
CommentListener = Callable[[sqlite3.Connection, Mapping[str, Any], str, int], None]
TASK_LISTENERS: list[TaskListener] = []
COMMENT_LISTENERS: list[CommentListener] = []


def add_task_listener(fn: TaskListener) -> None:
    if fn not in TASK_LISTENERS:
        TASK_LISTENERS.append(fn)


def add_comment_listener(fn: CommentListener) -> None:
    if fn not in COMMENT_LISTENERS:
        COMMENT_LISTENERS.append(fn)


def _call_listeners(conn: sqlite3.Connection, fns: list[Any], *args: Any) -> None:
    """各訂閱者包在自己的 SAVEPOINT：出錯只撤回它自己寫的東西、記警告，不影響主操作與規則"""
    for fn in list(fns):
        conn.execute("SAVEPOINT automation_listener")
        try:
            fn(conn, *args)
        except Exception:
            log.warning("事件訂閱者 %s 失敗（已略過）", getattr(fn, "__name__", fn), exc_info=True)
            conn.execute("ROLLBACK TO automation_listener")
        conn.execute("RELEASE automation_listener")


def emit_task_events(conn: sqlite3.Connection, events: list[TaskEvent], now: int) -> None:
    if events and TASK_LISTENERS:
        _call_listeners(conn, TASK_LISTENERS, events, now)


# ── 查詢小工具 ───────────────────────────────────────────


def _status(conn: sqlite3.Connection, sid: Any) -> sqlite3.Row | None:
    return conn.execute("SELECT id, name, category FROM statuses WHERE id = ?", (sid,)).fetchone()


def _status_name(conn: sqlite3.Connection, sid: Any) -> str:
    r = _status(conn, sid)
    return r["name"] if r is not None else f"已刪除的狀態 #{sid}"


def _user_name(conn: sqlite3.Connection, uid: Any) -> str:
    if uid is None:
        return "未指派"
    r = conn.execute("SELECT display_name FROM users WHERE id = ?", (uid,)).fetchone()
    return r["display_name"] if r is not None else f"成員 #{uid}"


def _live_task(conn: sqlite3.Connection, tid: Any) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL", (tid,)).fetchone()


def event_text(conn: sqlite3.Connection, ev: TaskEvent) -> str:
    """執行紀錄的事件描述（中性語氣）"""
    title = quote(ev.after["title"])
    if ev.kind == "status_changed" and ev.before is not None:
        return f"{title}的狀態：{_status_name(conn, ev.before['status_id'])} → {_status_name(conn, ev.after['status_id'])}"
    if ev.kind == "assignee_changed":
        return f"{title}指派給 {_user_name(conn, ev.after['assignee_id'])}"
    if ev.kind == "task_created":
        return f"建立了{title}"
    if ev.kind == "due_soon":
        return f"{title}將於 {ev.after['due_date']} 到期"
    if ev.kind == "overdue":
        return f"{title}已逾期（到期日 {ev.after['due_date']}）"
    if ev.kind == "start_reached":
        return f"{title}的開始日到了（{ev.after['start_date']}）"
    return f"{title}：{ev.kind}"


# ── 規則 ─────────────────────────────────────────────────


@dataclass
class Rule:
    id: int
    name: str
    enabled: bool
    scope: str
    task_id: int | None
    trigger_type: str
    trigger: dict[str, Any]
    conditions: dict[str, Any]
    actions: list[dict[str, Any]]

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> "Rule":
        return cls(
            id=int(row["id"]),
            name=row["name"],
            enabled=bool(row["enabled"]),
            scope=row["scope"],
            task_id=row["task_id"],
            trigger_type=row["trigger_type"],
            trigger=_loads(row["trigger_config"], {}),
            conditions=_loads(row["conditions"], {}),
            actions=_loads(row["actions"], []),
        )

    @property
    def label(self) -> str:
        return f"自動化「{clip(self.name, 30)}」"


def _loads(text: Any, default: Any) -> Any:
    try:
        v = json.loads(text) if isinstance(text, str) else text
    except ValueError:
        return default
    return v if isinstance(v, type(default)) else default


def trigger_matches(conn: sqlite3.Connection, rule: Rule, ev: TaskEvent) -> bool:
    if rule.trigger_type != ev.kind:
        return False
    cfg = rule.trigger
    if rule.scope == "task" and cfg.get("taskId") != ev.task_id:
        return False
    if ev.kind in SCHEDULED_TRIGGERS:
        # 日期是否符合由排程判斷（automation_schedule.qualifying_date）；事件只會交給判斷過的那條規則
        return ev.only_rule == rule.id
    if ev.kind == "status_changed":
        before, after = ev.before, ev.after
        if before is None:
            return False
        if cfg.get("fromStatusId") is not None and before["status_id"] != cfg["fromStatusId"]:
            return False
        if cfg.get("toStatusId") is not None and after["status_id"] != cfg["toStatusId"]:
            return False
        cat = cfg.get("toCategory")
        if cat:
            now_s, was_s = _status(conn, after["status_id"]), _status(conn, before["status_id"])
            # 「變成完成類」：之前不是、現在是（完成 A → 完成 B 不算）
            if now_s is None or now_s["category"] != cat or (was_s is not None and was_s["category"] == cat):
                return False
        return True
    if ev.kind == "assignee_changed":
        want = cfg.get("assigneeId")
        return want is None or ev.after["assignee_id"] == want
    return ev.kind == "task_created"


def conditions_match(conn: sqlite3.Connection, cond: Mapping[str, Any], task: Mapping[str, Any]) -> bool:
    """條件（全部都要符合；未設定的項目不限制）"""
    projects = cond.get("projectIds") or []
    if projects and task["project_id"] not in projects:
        return False
    assignees = cond.get("assigneeIds") or []
    if assignees and task["assignee_id"] not in assignees:
        return False
    priorities = cond.get("priorities") or []
    if priorities and task["priority"] not in priorities:
        return False
    prop = cond.get("property")
    if prop:
        custom = _loads(task["custom"], {})
        v = custom.get(str(prop.get("propertyId")))
        values = v if isinstance(v, list) else ([] if v is None else [v])
        if not set(map(str, values)) & set(map(str, prop.get("optionIds") or [])):
            return False
    return True


def _candidate_rules(conn: sqlite3.Connection, kind: str) -> list[Rule]:
    """啟用中、觸發類型相符、（單一任務規則）所屬任務未被刪除的規則"""
    rows = conn.execute(
        "SELECT r.* FROM automation_rules r LEFT JOIN tasks o ON o.id = r.task_id "
        "WHERE r.enabled = 1 AND r.trigger_type = ? AND (r.scope = 'global' OR o.deleted_at IS NULL) ORDER BY r.id",
        (kind,),
    ).fetchall()
    return [Rule.from_row(r) for r in rows]


# ── 動作 ─────────────────────────────────────────────────

AfterCommit = Callable[[Database], None]

_TASK_COLUMNS = {"statusId": "status_id", "assigneeId": "assignee_id"}


@dataclass
class ActionContext:
    """動作執行時可用的工具。handler 只透過這裡改資料，才會留下稽核、變更流水與連鎖事件。"""

    conn: sqlite3.Connection
    now: int
    rule: Rule
    event: TaskEvent
    _emit: Callable[[list[TaskEvent]], None]
    _after: list[AfterCommit]

    def target(self, cfg: Mapping[str, Any]) -> sqlite3.Row:
        """動作目標：trigger = 觸發事件的任務；task = 指定的任務（taskId）"""
        tid = self.event.task_id if cfg.get("target", "trigger") == "trigger" else cfg.get("taskId")
        row = _live_task(self.conn, tid)
        if row is None:
            raise ActionFailed(f"目標任務 #{tid} 不存在或已被刪除")
        return row

    def update_task(self, task: sqlite3.Row, fields: Mapping[str, Any]) -> bool:
        """修改任務欄位（API 欄位名：statusId、assigneeId）。值都相同時不寫入，回傳 False。"""
        sets = {_TASK_COLUMNS[k]: v for k, v in fields.items() if task[_TASK_COLUMNS[k]] != v}
        if not sets:
            return False
        t = self.now
        if "status_id" in sets:
            was = _status(self.conn, task["status_id"])
            now_s = _status(self.conn, sets["status_id"])
            was_done = was is not None and was["category"] == "done"
            now_done = now_s is not None and now_s["category"] == "done"
            if now_done and not was_done:
                sets["completed_at"] = t
            elif was_done and not now_done:
                sets["completed_at"] = None
        sets.update(updated_by=None, updated_at=t, auto_rule_id=self.rule.id, auto_rule_name=self.rule.name, auto_at=t)
        self.conn.execute(
            f"UPDATE tasks SET {', '.join(f'{c} = ?' for c in sets)} WHERE id = ?", (*sets.values(), task["id"])
        )
        record_change(self.conn, "task", task["id"], "update", None, t)
        after = self.conn.execute("SELECT * FROM tasks WHERE id = ?", (task["id"],)).fetchone()
        audit_events.task_updated(
            self.conn,
            None,
            task,
            after,
            t,
            source="automation",
            actor_name=self.rule.label,
            summary_prefix=f"{self.rule.label}：",
        )
        events = events_for_write(task, after, None, self.event.depth + 1, self.rule.id)
        emit_task_events(self.conn, events, t)
        self._emit(events)
        return True

    def add_comment(self, task: sqlite3.Row, body: str) -> int:
        """在任務討論區留一則系統訊息（作者為空，顯示規則名稱）；@帳號 照常解析為提及"""
        from .features.task_comments import parse_mentions

        t = self.now
        cur = self.conn.execute(
            "INSERT INTO task_comments (task_id, author_id, body, mentions, created_at, updated_at, system_label) "
            "VALUES (?, NULL, ?, ?, ?, ?, ?)",
            (task["id"], body, json.dumps(parse_mentions(self.conn, body)), t, t, self.rule.label),
        )
        cid = int(cur.lastrowid)  # type: ignore[arg-type]
        record_change(self.conn, "task_comment", cid, "create", None, t)
        audit.record_audit(
            self.conn,
            actor=None,
            actor_name=self.rule.label,
            entity_type="comment",
            entity_id=cid,
            action="create",
            summary=f"{self.rule.label}：在{quote(task['title'])}留言",
            after={"excerpt": clip(body, 200)},
            task_id=task["id"],
            source="automation",
            entity_label=task["title"],
            ts=t,
        )
        if COMMENT_LISTENERS:
            row = self.conn.execute("SELECT * FROM task_comments WHERE id = ?", (cid,)).fetchone()
            _call_listeners(self.conn, COMMENT_LISTENERS, row, self.rule.label, t)
        return cid

    def render(self, text: str) -> str:
        """訊息範本：{task} 觸發的任務標題、{status} 觸發任務目前的狀態、{actor} 觸發的人、{due} 到期日"""
        ev = self.event
        actor = _user_name(self.conn, ev.actor_id) if ev.actor_id is not None else "自動化"
        return (
            text.replace("{task}", ev.after["title"])
            .replace("{status}", _status_name(self.conn, ev.after["status_id"]))
            .replace("{actor}", actor)
            .replace("{due}", ev.after["due_date"] or "（未設定到期日）")
        )

    def after_commit(self, fn: AfterCommit) -> None:
        """排到 transaction commit 之後執行（背景執行緒；連網的動作如 Email / webhook 用這個）。
        規則失敗被撤回時，已排入的也會一併取消。fn 收到 Database，自行開 transaction 寫入。"""
        self._after.append(fn)


class ActionHandler:
    """動作類型。子類別設定 type / label，實作 validate() 與 run()，再以 register_action() 登錄。"""

    type: ClassVar[str] = ""
    label: ClassVar[str] = ""
    #: 是否有「目標任務」（target / taskId）；通知類動作可設 False
    has_target: ClassVar[bool] = True

    def validate(self, conn: sqlite3.Connection, cfg: Mapping[str, Any], scope: str) -> dict[str, Any]:
        """回傳正規化後要存的設定（不含 type 與 target / taskId，由引擎處理）；不合法時 raise RuleError"""
        raise NotImplementedError

    def run(self, ctx: ActionContext, cfg: Mapping[str, Any]) -> str:
        """執行並回傳一句結果（寫進執行紀錄）；失敗時 raise ActionFailed"""
        raise NotImplementedError


ACTION_HANDLERS: dict[str, ActionHandler] = {}


def register_action(handler: ActionHandler) -> ActionHandler:
    if not handler.type:
        raise ValueError("ActionHandler.type 不可為空")
    ACTION_HANDLERS[handler.type] = handler
    return handler


def _int(v: Any, path: list[Any], what: str) -> int:
    if isinstance(v, bool) or not isinstance(v, int) or v <= 0:
        raise RuleError(f"{what}格式錯誤", path)
    return v


class SetStatusAction(ActionHandler):
    type = "set_status"
    label = "改狀態"

    def validate(self, conn, cfg, scope):  # type: ignore[no-untyped-def]
        sid = _int(cfg.get("statusId"), ["statusId"], "狀態")
        if _status(conn, sid) is None:
            raise RuleError("狀態不存在", ["statusId"])
        return {"statusId": sid}

    def run(self, ctx, cfg):  # type: ignore[no-untyped-def]
        task = ctx.target(cfg)
        name = _status_name(ctx.conn, cfg["statusId"])
        if _status(ctx.conn, cfg["statusId"]) is None:
            raise ActionFailed(f"要改成的狀態 #{cfg['statusId']} 已被刪除")
        if not ctx.update_task(task, {"statusId": cfg["statusId"]}):
            return f"{quote(task['title'])}已是「{name}」，不需變更"
        return f"把{quote(task['title'])}的狀態改為「{name}」"


class SetAssigneeAction(ActionHandler):
    type = "set_assignee"
    label = "改負責人"

    def validate(self, conn, cfg, scope):  # type: ignore[no-untyped-def]
        uid = cfg.get("assigneeId")
        if uid is None:
            return {"assigneeId": None}
        uid = _int(uid, ["assigneeId"], "負責人")
        if conn.execute("SELECT 1 FROM users WHERE id = ?", (uid,)).fetchone() is None:
            raise RuleError("負責人不存在", ["assigneeId"])
        return {"assigneeId": uid}

    def run(self, ctx, cfg):  # type: ignore[no-untyped-def]
        task = ctx.target(cfg)
        uid = cfg.get("assigneeId")
        if uid is not None and ctx.conn.execute("SELECT 1 FROM users WHERE id = ?", (uid,)).fetchone() is None:
            raise ActionFailed(f"負責人 #{uid} 不存在")
        name = _user_name(ctx.conn, uid)
        if not ctx.update_task(task, {"assigneeId": uid}):
            return f"{quote(task['title'])}的負責人已是「{name}」，不需變更"
        return f"把{quote(task['title'])}的負責人改為「{name}」"


class AddCommentAction(ActionHandler):
    type = "add_comment"
    label = "在討論區留言"

    def validate(self, conn, cfg, scope):  # type: ignore[no-untyped-def]
        body = cfg.get("body")
        if not isinstance(body, str) or not body.strip():
            raise RuleError("留言內容不可為空", ["body"])
        if len(body) > COMMENT_MAX:
            raise RuleError(f"留言內容最多 {COMMENT_MAX} 字", ["body"])
        return {"body": body.strip()}

    def run(self, ctx, cfg):  # type: ignore[no-untyped-def]
        task = ctx.target(cfg)
        body = ctx.render(cfg["body"])[:COMMENT_MAX]
        ctx.add_comment(task, body)
        return f"在{quote(task['title'])}留言"


for _h in (SetStatusAction(), SetAssigneeAction(), AddCommentAction()):
    register_action(_h)


# ── 規則內容驗證（API 共用）──────────────────────────────


def _id_list(v: Any, path: list[Any], allow_null: bool = False) -> list[Any]:
    if v is None:
        return []
    if not isinstance(v, list) or len(v) > 200:
        raise RuleError("格式須為 id 陣列", path)
    out: list[Any] = []
    for i, x in enumerate(v):
        if x is None and allow_null:
            out.append(None)
        else:
            out.append(_int(x, [*path, i], "id "))
    return list(dict.fromkeys(out))


def _watched_task(conn: sqlite3.Connection, v: Any, path: list[Any]) -> int:
    tid = _int(v, path, "任務")
    if _live_task(conn, tid) is None:
        raise RuleError("任務不存在或已被刪除", path)
    return tid


def normalize_trigger(conn: sqlite3.Connection, data: Any, scope: str) -> tuple[str, dict[str, Any]]:
    if not isinstance(data, Mapping):
        raise RuleError("缺少觸發設定", ["trigger"])
    kind = data.get("type")
    if kind not in TRIGGER_TYPES:
        raise RuleError("不支援的觸發類型", ["trigger", "type"])
    cfg: dict[str, Any] = {}
    if scope == "task":
        if kind == "task_created":
            raise RuleError("單一任務規則不能用「建立任務」觸發", ["trigger", "type"])
        cfg["taskId"] = _watched_task(conn, data.get("taskId"), ["trigger", "taskId"])
    if kind == "due_soon":
        days = data.get("days")
        if isinstance(days, bool) or not isinstance(days, int) or not 0 <= days <= DUE_SOON_MAX_DAYS:
            raise RuleError(f"天數須為 0–{DUE_SOON_MAX_DAYS} 的整數（0 = 到期當天）", ["trigger", "days"])
        cfg["days"] = days
    elif kind == "status_changed":
        for key in ("fromStatusId", "toStatusId"):
            v = data.get(key)
            if v is not None:
                v = _int(v, ["trigger", key], "狀態")
                if _status(conn, v) is None:
                    raise RuleError("狀態不存在", ["trigger", key])
            cfg[key] = v
        cat = data.get("toCategory")
        if cat is not None and cat not in CATEGORIES:
            raise RuleError("狀態類別不正確", ["trigger", "toCategory"])
        if cat is not None and cfg["toStatusId"] is not None:
            raise RuleError("「變成某狀態」與「變成某類別」只能擇一", ["trigger", "toCategory"])
        cfg["toCategory"] = cat
    elif kind == "assignee_changed":
        v = data.get("assigneeId")
        if v is not None:
            v = _int(v, ["trigger", "assigneeId"], "負責人")
            if conn.execute("SELECT 1 FROM users WHERE id = ?", (v,)).fetchone() is None:
                raise RuleError("負責人不存在", ["trigger", "assigneeId"])
        cfg["assigneeId"] = v
    return kind, cfg


def normalize_conditions(conn: sqlite3.Connection, data: Any) -> dict[str, Any]:
    if data is None:
        return {}
    if not isinstance(data, Mapping):
        raise RuleError("條件格式錯誤", ["conditions"])
    out: dict[str, Any] = {}
    projects = _id_list(data.get("projectIds"), ["conditions", "projectIds"])
    if projects:
        out["projectIds"] = projects
    assignees = _id_list(data.get("assigneeIds"), ["conditions", "assigneeIds"], allow_null=True)
    if assignees:
        out["assigneeIds"] = assignees
    pr = data.get("priorities")
    if pr:
        if not isinstance(pr, list) or any(p not in PRIORITIES for p in pr):
            raise RuleError("優先度不正確", ["conditions", "priorities"])
        out["priorities"] = list(dict.fromkeys(pr))
    prop = data.get("property")
    if prop:
        if not isinstance(prop, Mapping):
            raise RuleError("自訂欄位條件格式錯誤", ["conditions", "property"])
        pid = _int(prop.get("propertyId"), ["conditions", "property", "propertyId"], "自訂欄位")
        d = conn.execute("SELECT type FROM property_defs WHERE id = ?", (pid,)).fetchone()
        if d is None or d["type"] not in ("select", "multi_select"):
            raise RuleError("只支援單選 / 多選的自訂欄位（標籤）", ["conditions", "property", "propertyId"])
        opts = prop.get("optionIds")
        if not isinstance(opts, list) or not opts or not all(isinstance(o, str) for o in opts):
            raise RuleError("請選擇至少一個選項", ["conditions", "property", "optionIds"])
        out["property"] = {"propertyId": pid, "optionIds": list(dict.fromkeys(opts))}
    return out


def normalize_actions(conn: sqlite3.Connection, data: Any, scope: str) -> list[dict[str, Any]]:
    if not isinstance(data, list) or not data:
        raise RuleError("請至少加入一個動作", ["actions"])
    if len(data) > MAX_ACTIONS_PER_RULE:
        raise RuleError(f"每條規則最多 {MAX_ACTIONS_PER_RULE} 個動作", ["actions"])
    out = []
    for i, a in enumerate(data):
        if not isinstance(a, Mapping):
            raise RuleError("動作格式錯誤", ["actions", i])
        handler = ACTION_HANDLERS.get(a.get("type"))  # type: ignore[arg-type]
        if handler is None:
            raise RuleError("不支援的動作類型", ["actions", i, "type"])
        item: dict[str, Any] = {"type": handler.type}
        if handler.has_target:
            target = a.get("target", "trigger")
            if target not in TARGETS:
                raise RuleError("動作目標不正確", ["actions", i, "target"])
            item["target"] = target
            if target == "task":
                item["taskId"] = _watched_task(conn, a.get("taskId"), ["actions", i, "taskId"])
        try:
            item.update(handler.validate(conn, a, scope))
        except RuleError as e:
            raise RuleError(e.message, ["actions", i, *e.path]) from None
        out.append(item)
    return out


def normalize_name(v: Any) -> str:
    name = " ".join(str(v or "").split())
    if not name:
        return "自動化規則"
    if len(name) > NAME_MAX:
        raise RuleError(f"名稱最多 {NAME_MAX} 字", ["name"])
    return name


# ── 執行 ─────────────────────────────────────────────────


@dataclass
class Outcome:
    """on_task_written 的結果：執行了幾次規則、commit 後要做的事"""

    runs: int = 0
    after_commit: list[AfterCommit] = field(default_factory=list)
    #: 各結果的執行紀錄筆數（success / failed / skipped）
    counts: dict[str, int] = field(default_factory=dict)

    def run_after_commit(self, db: Database, background: bool = True) -> None:
        for fn in self.after_commit:
            if background:
                threading.Thread(target=_safe_call, args=(fn, db), daemon=True, name="automation-after-commit").start()
            else:
                _safe_call(fn, db)


def _safe_call(fn: AfterCommit, db: Database) -> None:
    try:
        fn(db)
    except Exception:
        log.warning("自動化的 commit 後動作失敗", exc_info=True)


class _Chain:
    def __init__(self, conn: sqlite3.Connection, now: int):
        self.conn = conn
        self.now = now
        self.queue: deque[TaskEvent] = deque()
        self.fired: set[tuple[int, int, str]] = set()
        self.runs = 0
        self.after_commit: list[AfterCommit] = []
        self.counts: dict[str, int] = {}

    def run(self) -> None:
        while self.queue:
            ev = self.queue.popleft()
            if _live_task(self.conn, ev.task_id) is None:
                continue
            for rule in _candidate_rules(self.conn, ev.kind):
                if ev.only_rule is not None and rule.id != ev.only_rule:
                    continue
                if not trigger_matches(self.conn, rule, ev) or not conditions_match(self.conn, rule.conditions, ev.after):
                    continue
                key = (rule.id, ev.task_id, ev.kind)
                if key in self.fired:
                    self._log(rule, ev, "skipped", "同一連串變動中已對這個任務執行過，為避免循環而略過")
                    continue
                if ev.depth >= MAX_CHAIN_DEPTH:
                    self._log(rule, ev, "skipped", f"連鎖超過 {MAX_CHAIN_DEPTH} 層，為避免無限循環而停止")
                    continue
                if self.runs >= MAX_RUNS_PER_CHAIN:
                    self._log(rule, ev, "skipped", f"同一連串變動已執行 {MAX_RUNS_PER_CHAIN} 次規則，為避免失控而停止")
                    continue
                self.fired.add(key)
                self.runs += 1
                self._execute(rule, ev)

    def _execute(self, rule: Rule, ev: TaskEvent) -> None:
        events: list[TaskEvent] = []
        after: list[AfterCommit] = []
        ctx = ActionContext(self.conn, self.now, rule, ev, events.extend, after)
        self.conn.execute("SAVEPOINT automation_rule")
        try:
            msgs = []
            for a in rule.actions:
                handler = ACTION_HANDLERS.get(a.get("type"))  # type: ignore[arg-type]
                if handler is None:
                    raise ActionFailed(f"不支援的動作類型「{a.get('type')}」")
                msgs.append(handler.run(ctx, a))
        except ActionFailed as e:
            self._rollback()
            self._log(rule, ev, "failed", str(e))
            return
        except Exception as e:  # 程式錯誤也不讓使用者的操作失敗
            log.exception("自動化規則 #%s 執行失敗", rule.id)
            self._rollback()
            self._log(rule, ev, "failed", f"內部錯誤：{clip(e, 120)}")
            return
        self.conn.execute("RELEASE automation_rule")
        self.queue.extend(events)
        self.after_commit.extend(after)
        self._log(rule, ev, "success", "；".join(msgs))

    def _rollback(self) -> None:
        self.conn.execute("ROLLBACK TO automation_rule")
        self.conn.execute("RELEASE automation_rule")

    def _log(self, rule: Rule, ev: TaskEvent, status: str, message: str) -> None:
        self.counts[status] = self.counts.get(status, 0) + 1
        log_run(self.conn, rule.id, ev, status, message, self.now)


def log_run(conn: sqlite3.Connection, rule_id: int, ev: TaskEvent, status: str, message: str, t: int) -> None:
    conn.execute(
        "INSERT INTO automation_runs (rule_id, ts, status, task_id, task_title, event, message, depth, actor_id) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (rule_id, t, status, ev.task_id, ev.after["title"], event_text(conn, ev), message, ev.depth, ev.actor_id),
    )
    conn.execute("UPDATE automation_rules SET last_run_at = ?, last_run_status = ? WHERE id = ?", (t, status, rule_id))
    conn.execute(
        "DELETE FROM automation_runs WHERE rule_id = ? AND id NOT IN "
        "(SELECT id FROM automation_runs WHERE rule_id = ? ORDER BY id DESC LIMIT ?)",
        (rule_id, rule_id, RUNS_KEEP_PER_RULE),
    )
    record_change(conn, "automation", rule_id, "update", None, t)


def on_task_written(
    conn: sqlite3.Connection,
    before: Mapping[str, Any] | None,
    after: Mapping[str, Any],
    actor_id: int | None,
    now: int,
) -> Outcome:
    """任務 API 寫入後呼叫（同一個 transaction 內）。引擎本身出錯時撤回自動化的部分、只記警告，不影響主操作。"""
    events = events_for_write(before, after, actor_id)
    if not events:
        return Outcome()
    emit_task_events(conn, events, now)
    if conn.execute("SELECT 1 FROM automation_rules WHERE enabled = 1 LIMIT 1").fetchone() is None:
        return Outcome()
    return run_events(conn, events, now)


def run_events(conn: sqlite3.Connection, events: list[TaskEvent], now: int) -> Outcome:
    """跑一組事件（含連鎖）；同 on_task_written 的保護：引擎本身出錯時撤回自動化的改動、只記 log。
    任務 API 以外的事件來源（例如每日排程的日期觸發）自行組 TaskEvent 後呼叫這裡（同一個 transaction 內）。"""
    chain = _Chain(conn, now)
    chain.queue.extend(events)
    conn.execute("SAVEPOINT automations")
    try:
        chain.run()
    except Exception:
        log.exception("自動化引擎錯誤（已撤回自動化的改動，使用者的操作照常完成）")
        conn.execute("ROLLBACK TO automations")
        conn.execute("RELEASE automations")
        return Outcome()
    conn.execute("RELEASE automations")
    return Outcome(chain.runs, chain.after_commit, chain.counts)
