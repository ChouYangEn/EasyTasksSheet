# 設計規格 — 自動化規則（Automations）

> 目的：「某件事發生時，自動做另一件事」，像 GitHub Actions / Notion 自動化，但是**不用寫程式**：
> 用下拉選單組出一句話「當「B」變成完成，就把本任務設為「完成」」。
> 自動化做的改動在畫面上一律標示「自動化」，可在活動歷史追溯與還原。

## 1. 範圍

**本輪完成**

- 兩種範圍：**全域規則**（任何任務發生這件事都檢查）與**單一任務規則**（綁在某個任務上，監看某一個任務）。
- 觸發：任務**狀態改變**（從 X 變 Y，X、Y 可為「任何」；Y 也可選「完成」＝任何完成類狀態）、**被指派**（給某人或任何人）、**建立任務**（只有全域規則）。
- 條件（只有全域規則；全部都要符合，未設定不限制）：專案、負責人（含「未指派」）、優先度、單選 / 多選自訂欄位（標籤）含某些選項。
- 動作：**改狀態**、**改負責人**、**在討論區留言**（系統訊息，可用 `{task}` `{status}` `{actor}` 範本與 `@帳號` 提及）。
  動作可作用在「觸發的那個任務」、「本任務」或「指定的其他任務」；一條規則最多 10 個動作，依序執行。
- 任務詳情「自動化」區（一鍵快速規則 + 完整編輯）、「自動化」頁（`/automations`：全域規則、各任務的規則、最近執行紀錄）。
- 循環保護、停用 / 刪除的安全處理、執行紀錄（每條規則最近 50 次）、稽核、即時更新。
- 動作類型註冊表：新增一種動作只需「後端一個 handler + 前端一個描述與表單欄位」（§12）。

**後續（未做）**

- **到期日到達 / 逾期**觸發：需要背景排程（每隔幾分鐘掃描、以「規則 × 任務 × 日期」去重），並要處理時區與伺服器重啟補跑。
  成本不低，且目前唯一的排程是每日修剪，這輪先不做；擴充方式見 §13。
- ~~寄 Email / 發 webhook 通知動作~~：已依 §12 加上「通知成員（Email）」`notify_users` 與「貼到頻道」`post_to_channel`（[notifications.md](notifications.md)）。
  通知也訂閱了本引擎的事件匯流（`add_task_listener` / `add_comment_listener`），不另做第二套掛點。
- 規則複製、規則範本、「立即試跑」。

## 2. 名詞

| 名詞 | 說明 |
| --- | --- |
| 觸發（trigger） | 什麼事發生時：`status_changed`、`assignee_changed`、`task_created` |
| 條件（conditions） | 觸發的任務要符合的篩選（只有全域規則在介面上提供） |
| 動作（actions） | 要做的事；`type` 決定其餘欄位（註冊表） |
| 範圍（scope） | `global`：任何任務；`task`：綁在 `task_id`（所屬任務）上，監看 `trigger.taskId` |
| 連鎖（chain） | 使用者的一次操作，以及它引發的所有規則與規則再引發的規則 |

## 3. 資料（migration `0021_automations.sql`）

`automation_rules`

| 欄位 | 說明 |
| --- | --- |
| `id`、`uid` | uid 由 trigger 補上（同 0005 作法；目前不匯出，保留給日後） |
| `name` | 最多 100 字；留空時前端用規則句子命名 |
| `enabled` | 停用的規則完全不檢查 |
| `scope` | `global` / `task`；CHECK：`task` ⇔ `task_id` 不為空 |
| `task_id` | 所屬任務（FK tasks，永久刪除時 CASCADE） |
| `trigger_type`、`trigger_config` | 觸發類型與設定（JSON，見 §4） |
| `conditions`、`actions` | JSON |
| `created_by`、`updated_by`、`created_at`、`updated_at` | |
| `last_run_at`、`last_run_status` | 最後一次執行（列表直接顯示，不必查紀錄表） |

`automation_runs`：`rule_id`（CASCADE）、`ts`、`status`（`success` / `failed` / `skipped`）、`task_id`、`task_title`（快照）、
`event`（「『B』的狀態：進行中 → 完成」）、`message`（結果或失敗原因）、`depth`（連鎖深度）、`actor_id`（觸發者；連鎖觸發為空）。
每條規則只保留最近 `RUNS_KEEP_PER_RULE = 50` 筆（寫入時修剪）。

`tasks` 新增 `auto_rule_id`、`auto_rule_name`、`auto_at`：最後一次由自動化修改的標記。**`auto_at` 等於 `updated_at` 時**
代表最後一次更新是自動化做的（之後任何人修改都會讓 `updated_at` 變大，標記自然失效，不必清除）。
`task_comments` 新增 `system_label`：自動化留言的顯示名稱（`author_id` 為空）。

## 4. JSON 格式

```jsonc
// POST /api/automations
{
  "name": "實作完成後自動結案審查",
  "enabled": true,
  "scope": "task",            // 或 "global"
  "taskId": 12,               // scope = task：所屬任務
  "trigger": {
    "type": "status_changed",
    "taskId": 34,             // scope = task：監看的任務（可以等於所屬任務）
    "fromStatusId": null,     // null = 任何
    "toStatusId": null,       // 與 toCategory 擇一
    "toCategory": "done"      // 「變成完成」：之前不是完成類、現在是（完成 A → 完成 B 不算）
  },
  "conditions": {             // 只有全域規則在介面上提供
    "projectIds": [1],
    "assigneeIds": [3, null], // null = 未指派
    "priorities": ["high", "urgent"],
    "property": { "propertyId": 5, "optionIds": ["bug"] }
  },
  "actions": [
    { "type": "set_status", "target": "task", "taskId": 12, "statusId": 4 },
    { "type": "set_assignee", "target": "trigger", "assigneeId": null },
    { "type": "add_comment", "target": "trigger", "body": "{task} 已完成，請 @alice 接手" }
  ]
}
```

`assignee_changed` 的設定是 `{ "assigneeId": 3 | null }`（null = 任何人；改成「未指派」不算被指派）。
驗證由後端 `normalize_trigger / normalize_conditions / normalize_actions` 負責，失敗回 400 `VALIDATION_ERROR`，
`details[0].path` 指出欄位（例如 `["actions", 0, "statusId"]`）。

## 5. 介面

### 5.1 任務詳情「自動化」區（依賴區下方）

- 標題列「⚡ 自動化」＋「新增」（開完整編輯對話框，預設：監看任務未選、動作「把本任務設為完成」）。
- 一鍵按鈕「**當其他任務完成時，自動完成本任務**」：跳出任務搜尋，選了就建立規則（toast「已建立自動化規則」）。
  這是使用者最常見的需求（A 是審查，B 做完 A 自動完成），兩次點擊完成。
- 規則列：名稱、整句說明（從本任務看，所屬任務稱「本任務」）、最後一次執行（成功 / 失敗 / 略過 + 時間，點開看執行紀錄）、
  「停用 / 啟用」、選單（執行紀錄、編輯、刪除）。規則提到的任務已刪除時顯示「任務已刪除」。
- 「其他任務的規則也會牽動本任務」：別的任務的規則監看或會改到本任務時列出（唯讀，連到所屬任務）。
- 「查看所有自動化（含全域規則）」連到自動化頁。

### 5.2 自動化頁 `/automations`（側欄「自動化」，全員可看）

- 全域規則：有 `automations.manage` 才有「新增全域規則」與編輯 / 停用 / 刪除。
- 單一任務的規則：所有任務的規則，「屬於『某任務』」可點開該任務。
- 最近執行紀錄（全部規則最近 50 筆）：結果、規則名稱、時間、事件（點開任務）、結果或失敗原因、是否由其他規則連鎖觸發。

### 5.3 編輯對話框

由上而下：名稱 →「當…」（哪個任務 / 發生什麼事 / 從 / 變成）→「而且（可不填）」（全域規則才有）→「就…」（動作清單，
每個動作：類型、對哪個任務、該類型的欄位；可再加動作）→「啟用這條規則」→ **預覽**（整句話，即時更新）。
只用既有 UI 元件（`Dialog`、`Field`、`Select`、`MultiSelect`、`Input`、`Textarea`、`Checkbox`、`Button`）與 design token。

### 5.4 「自動化」標示

- 活動歷史（任務詳情）：自動化的紀錄頭像換成 ⚡、名稱「自動化「規則名稱」」、加「自動化」徽章；稽核頁來源欄顯示「自動化」。
- 詳情頁尾「更新於 … 由 自動化「規則名稱」更新」＋「⚡ 自動化」標記（`auto_at == updated_at` 時）。
- 他人變更提示條：「自動化「規則名稱」 剛更新了此任務 · 狀態」。
- 討論區系統訊息：⚡ 頭像、規則名稱、「自動化」徽章；對所有人都算未讀。

## 6. 執行（`server/app/automations.py`）

1. `features/tasks.py` 的 `POST /api/tasks`、`PATCH /api/tasks/:id` 在**同一個 transaction**、寫完任務與稽核後呼叫
   `on_task_written(conn, before, after, actor_id, now)`；回應在引擎跑完後才組，所以已含規則造成的改動。
2. `events_for_write()` 由修改前後推出事件；沒有啟用中的規則時立刻返回（一次 `SELECT … LIMIT 1`）。
3. 佇列逐一處理事件：找出啟用中、觸發類型相符的規則（單一任務規則另需所屬任務未被刪除），比對觸發設定與條件。
4. 每條規則包在 `SAVEPOINT automation_rule` 裡依序執行動作；任一動作 `ActionFailed`（或程式錯誤）→ `ROLLBACK TO`，
   該規則的改動**全部**不套用、記一筆 `failed`；使用者的操作與其他規則照常。整個引擎另包一層 `SAVEPOINT automations`，
   引擎本身出錯時撤回所有自動化改動、只記 log。
5. 動作改任務（`ActionContext.update_task`）：寫 `tasks`（含 `completed_at` 規則同 API）、`updated_by = NULL`、`auto_*` 標記、
   `record_change(task, update, actor = NULL)`、稽核（`source = automation`），再把新事件（深度 +1）放回佇列。
6. 每次執行（含失敗、略過）寫 `automation_runs`、更新規則的 `last_run_*`，並記一筆 `automation` 變更流水。
7. transaction commit 後執行 `Outcome.after_commit`（背景執行緒；給需要連網的動作，§12）。

**只有任務 API 的建立 / 修改會觸發**：清單、看板拖曳、甘特圖、詳情、復原 / 重做都走這兩個 API，所以都會觸發。
不觸發：匯入、sync-push、稽核還原、狀態「改移並刪除」、待辦清單 / 留言 / 關聯 / 依賴的變動（它們不改任務的狀態或負責人）。
復原（Ctrl+Z）B 的完成**不會**把 A 改回來（自動化不回溯；要回溯請在 A 的活動歷史還原那筆自動化紀錄）。

## 7. 防止無限循環

- **同一事件不重複觸發同規則**：同一個連鎖裡，「規則 × 任務 × 事件類型」只執行一次。兩條規則互相把同一個任務改來改去時，
  第二次會被略過並記「同一連串變動中已對這個任務執行過，為避免循環而略過」。
- **連鎖深度上限 `MAX_CHAIN_DEPTH = 5`**：使用者的操作是第 0 層，規則造成的修改是下一層；第 5 層的事件不再觸發規則（記 skipped）。
- **保險絲 `MAX_RUNS_PER_CHAIN = 50`**：同一連鎖最多執行 50 次規則。
- 值沒有變（例如任務已經是「完成」）的動作不寫入、不產生事件。

## 8. 停用與刪除

| 情況 | 行為 |
| --- | --- |
| 規則停用 | 不檢查、不記錄；啟用後只對之後的事件生效 |
| 所屬任務被軟刪除 | 規則保留但不執行；任務還原後恢復。列表顯示「任務已刪除」 |
| 被監看的任務被刪除 | 不會再有事件，規則不會觸發 |
| 動作目標任務被刪除 | 執行時失敗：「目標任務 #N 不存在或已被刪除」，該規則的改動撤回 |
| 動作用到的狀態 / 成員被刪除 | 執行時失敗並說明原因 |
| 任務永久刪除（取代全部匯入） | 所屬的規則由外鍵一併刪除 |
| 刪除規則 | 執行紀錄一併刪除；已經做過的改動不受影響（稽核仍在） |

## 9. 稽核、即時更新、執行紀錄

- 自動化造成的任務修改與留言：稽核 `source = "automation"`、`actor_id = NULL`、`actor_name = 自動化「規則名稱」`、
  摘要以「自動化「規則名稱」：」開頭；任務修改**可還原**（與一般修改相同）。
- 規則的建立 / 修改 / 啟用停用 / 刪除：稽核 `entity_type = "automation"`、`task_id = 所屬任務`（出現在該任務的活動歷史），不可還原。
- 即時更新：自動化的任務修改以 **actor 為空**記變更流水，所有分頁（包括觸發者自己的分頁）都當成「他人變更」：
  重抓清單 / 看板 / 詳情並高亮，抽屜出現提示條。若 actor 記成觸發者，觸發者自己的分頁會把它當回音而不重抓 A（E2E 有測）。
  規則異動與執行記 `entity_type = "automation"` 流水，前端重抓 `['automations']` 與稽核查詢。

## 10. 權限（[permissions.md](../permissions.md)）

| 操作 | 權限 |
| --- | --- |
| 讀取規則、執行紀錄、自動化頁 | 登入即可 |
| 建立 / 修改 / 停用 / 刪除**單一任務規則** | `tasks.edit`（`/api/automations*` 的寫入守門；與能改任務的人一致） |
| 建立 / 修改 / 停用 / 刪除**全域規則** | 另需新的 `automations.manage`（預設 manager 以上；root 可在權限設定調整） |

規則執行時不再檢查權限（系統代為執行）：建立規則的人本來就能做這些修改；單一任務規則改到別人的任務，
與「全員可互改任務」的既有政策一致。

## 11. 與依賴 / 延遲鏈（delay-link）的差別

| | 依賴（delay-link） | 自動化 |
| --- | --- | --- |
| 性質 | **被動**：描述「B 要等 A 完成才能開始」 | **主動**：A 完成時**真的去改** B |
| 效果 | 看板標示「等待中」、推算預計延後、延遲鏈圖 | 改狀態 / 負責人、留言 |
| 資料 | `task_dependencies`（禁止循環） | `automation_rules`（允許任意方向，執行時防循環） |

兩者獨立、不互相建立。常見搭配：依賴表達「審查 A 要等實作 B」，再加一條自動化「B 完成時把 A 改成進行中並留言通知審查者」。
自動化不讀依賴表；日後若要「前置任務全部完成時」這類觸發，可在引擎加一種觸發類型直接查 `task_dependencies`。

## 12. 擴充動作（例如寄 Email、發 webhook）

新增一種動作類型只要三步，不必改引擎、API 或對話框：

1. **後端**：在 `server/app/automations.py` 寫 `ActionHandler` 子類別並 `register_action(...)`（或在自己的模組 import 時登錄）。
   - `type`、`label`；不針對某個任務的通知類動作設 `has_target = False`（API 與畫面都不要求 target / taskId）。
   - `validate(conn, cfg, scope) -> dict`：回傳要存的設定（不含 `type` / `target` / `taskId`），不合法 `raise RuleError(訊息, [欄位])`。
   - `run(ctx: ActionContext, cfg) -> str`：回傳一句結果（寫進執行紀錄），失敗 `raise ActionFailed(訊息)`。
     可用 `ctx.event`（`after` 為觸發任務的資料列、`actor_id`）、`ctx.rule`、`ctx.render(text)`（`{task}` 等範本）、
     `ctx.target(cfg)`、`ctx.update_task(...)`、`ctx.add_comment(...)`。
   - **連網的事情不要在 `run()` 裡做**（會卡住 transaction 與單一 DB 連線）：改用 `ctx.after_commit(fn)`，`fn(db: Database)`
     在 commit 後於背景執行緒執行；規則被撤回時已排入的會一併取消。要把送出結果寫回執行紀錄，在 `fn` 內自行
     `with db.tx() as conn:` 更新 `automation_runs`（建議在 `run()` 的回傳訊息先寫「已排入寄送」）。
2. **前端描述與檢查**：`src/web/features/automations/actions.ts` 的 `ACTION_DEFS` 加一項（`label`、`hasTarget`、`defaults`、
   `describe`、`validate`）。
3. **前端表單欄位**：在 `src/web/features/automations/ActionEditors.tsx` 寫欄位元件（收 `{ action, onChange }`），
   並登記到 `src/web/features/automations/editorRegistry.ts` 的 `ACTION_EDITORS`。

測試可參考 `server/tests/test_automations.py::test_custom_action_handler_and_after_commit`（自訂 handler + commit 後執行）。
新的動作類型不需要 migration（`actions` 是 JSON）。伺服器不認得的動作類型在前端顯示為「執行「type」」，執行時記失敗。

## 13. 擴充觸發（例如到期日）

在 `TRIGGER_TYPES` 加類型、`normalize_trigger()` 驗證設定、`trigger_matches()` 比對；事件來源若不是任務 API
（例如排程），自行組 `TaskEvent` 後用 `_Chain(conn, now)` 跑（同樣有循環保護與執行紀錄）。前端在 `TRIGGER_LABELS`、
`describeTrigger()` 與對話框的 `TriggerFields` 加對應欄位。到期日觸發需另外記「規則 × 任務 × 到期日」是否已觸發過，避免每次掃描重複執行。

## 14. 匯出 / 匯入、sync-push

- **JSON 匯出 / 匯入：不帶規則。** 規則是中央伺服器的「行為設定」（與權限設定一樣），且以本機 id 參照任務、狀態、成員，
  搬到另一個系統很容易指到錯的資料、在不知情下自動改東西。**取代全部**匯入時會清除所有規則（它們參照的資料已被換掉）；
  合併匯入不動規則。自動化留下的系統訊息隨留言匯出（`taskComments[].systemLabel`）。
- **sync-push：不同步規則**，且同步 / 匯入寫入的資料**不會觸發**自動化（只有使用者在中央的操作會）。
- 完整 .db 備份包含規則與執行紀錄。

## 15. API

| 端點 | 說明 |
| --- | --- |
| `GET /api/automations?scope=global\|task` | 規則清單（每筆含 `tasks`：提到的任務標題 / 是否已刪除） |
| `POST /api/automations` | 建立（body 見 §4） |
| `GET / PATCH / DELETE /api/automations/:id` | 讀取 / 修改（`name`、`enabled`、`trigger`、`conditions`、`actions`；範圍與所屬任務不可改） / 刪除 |
| `GET /api/automations/:id/runs?limit=` | 該規則的執行紀錄（新到舊，最多 200） |
| `GET /api/automations/runs?limit=` | 全部規則最近的執行紀錄（含 `ruleName`） |
| `GET /api/tasks/:id/automations` | `{ rules: 本任務的規則, related: 其他任務中監看或會改到本任務的規則 }` |

## 16. 測試

- 後端 `server/tests/test_automations.py`：觸發（狀態 from/to、完成類、被指派、建立）、條件（專案 / 負責人 / 優先度 / 標籤）、
  三種動作、連鎖、互相觸發的循環、深度上限、失敗撤回、停用、所屬任務軟刪除與還原、狀態被刪、紀錄上限、引擎錯誤不影響操作、
  自訂動作 + commit 後執行、驗證錯誤、任務的規則清單、修改 / 刪除與稽核、權限、匯出與取代匯入。
- 前端 `src/web/features/automations/model.test.ts`：句子、狀態選項編碼、草稿 ↔ API、檢查、快速規則、自動化標記。
- E2E `tests/e2e/automations.spec.ts`：在 A 的詳情一鍵建立「B 完成時完成本任務」→ 成員在清單把 B 改成完成 →
  兩個瀏覽器都即時看到 A 完成（含觸發者自己）、抽屜標示自動化、活動歷史、執行紀錄、自動化頁；
  再以對話框建立全域留言規則並確認討論區的系統訊息；成員看不到「新增全域規則」。
