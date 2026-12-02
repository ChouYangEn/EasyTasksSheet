# 回報箱（/feedback）

- 狀態：已實作（2026-12-02，分支 `claude/calendar-reportbox`）；取代「問題回饋 + 月曆」（舊規格見 [feedback-calendar.md](feedback-calendar.md) 的說明）
- 相關：[task-calendar.md](task-calendar.md)（排程改到任務月曆）、[../permissions.md](../permissions.md)、[undo.md](undo.md)、[audit-log.md](audit-log.md)、[../sync.md](../sync.md)
- 程式：後端 `server/app/features/feedback.py`、migration `0026_report_box.sql`；前端 `src/web/features/feedback/`（`FeedbackPage`、`FeedbackList`、`FeedbackCard`、`FeedbackDialogs`、`SourceReportLink`、`model.ts`）、`src/shared/feedback.ts`

## 1. 為什麼改

原「問題回饋」頁有負責人、排程日、已解決，像簡化版的任務卻不能轉成任務；全站唯一的月曆也借住在這裡，而且「問題」和工程追蹤的「問題」撞名，使用者覺得這頁意味不明。改成：

- **回報箱**：任何人發現問題或有建議就丟進來；管理者決定「轉成任務」或直接處理（標記已解決）。
- **排程交給任務**：月曆移到任務區（[task-calendar.md](task-calendar.md)），回報不再排程。
- 頁首一行說明用途：「發現問題或有建議就丟進來；管理者會轉成任務或直接處理。」

## 2. 名稱

| 項目 | 介面文字 | 資料值（不變） |
| --- | --- | --- |
| 頁面 / 側欄 | 回報箱（圖示沿用對話框；不叫「收件匣」「通知」，以免和頂欄的站內通知混淆） | 路由 `/feedback`、API `/api/feedback`（舊連結不失效） |
| 類型 | 問題回報（橘）/ 建議（藍） | `kind = problem / feedback` |
| 狀態 | 待處理 / 已轉任務 / 已解決 | `status = open / converted / resolved` |

「問題回報」與工程追蹤的「問題」區隔：前者是任何人對系統或實驗室事務的回報，後者是工程開發的 issue。

## 3. 狀態規則（後端推導，`derive_feedback_status`）

- `resolved` 優先（「標記已解決」）；否則有關聯任務（`task_id`）為 `converted`，其餘 `open`。
- 重新開啟：有關聯任務回到「已轉任務」，否則「待處理」。
- 排程日不再影響狀態。`PATCH` 仍接受 `scheduledDate`（舊 API 相容），介面不再提供。

## 4. 既有資料（不做破壞性 migration）

`0026_report_box.sql`（合併時 main 上已有 0025）：

- 新增 `task_id`（→ `tasks.id`，`ON DELETE SET NULL`）、`converted_at`、`converted_by` 與索引 `feedback_task_idx`。
- 舊的 `status = 'scheduled'` 改為 `'open'`；**`scheduled_date` 原封保留**，`updated_at` 不動（多台電腦同步不會誤判成新的修改）。沒有刪除任何欄位或資料列。
- 畫面：有排程日、尚未轉任務的回報在卡片上顯示「原排程 12/24」（tooltip：排程已移到任務月曆；可以轉成任務並設定到期日）；編輯對話框底部同樣說明。**轉成任務時到期日預填為原排程日。**
- pytest `test_migration_keeps_scheduled_data` 驗證升級前後排程日、內容、更新時間不變。

## 5. 畫面

```
 回報箱                                                       （Header 標題）
 發現問題或有建議就丟進來；管理者會轉成任務或直接處理。
 ┌ 回報清單（最寬 880px）──────────────────────────────────────┐
 │ [+ 發現問題或有建議？輸入後按 Enter 送出        ] [問題回報 ▾]│
 │ (全部｜問題回報｜建議)  [狀態 ▾]  清除                       │
 │ ▾ 待處理 2                                                   │
 │  ○ [問題回報] 離心機溫度異常                             ⋯   │
 │     (頭) 王小明 回報 · 原排程 12/24 · 3 小時前               │
 │ ▾ 已轉任務 1                                                 │
 │  ○ [建議] 週報格式                                       ⋯   │
 │     (頭) 李大華 回報 · [☰ 任務：調整週報格式] · 剛剛         │
 │ ▸ 已解決 12                                                  │
 └──────────────────────────────────────────────────────────────┘
```

- 新增列：Enter 送出（`C` 聚焦），類型沿用上次選擇；可復原（Ctrl+Z 刪除剛送出的回報）。
- 篩選：類型三段切換、狀態多選；存網址 `kind`、`status`。
- 卡片：解決圈（只有回報者本人或管理者可按，否則停用並提示）、類型、標題、回報人、任務連結（點擊開啟任務詳情抽屜；任務已刪除時顯示「任務已刪除」）、原排程、最後更新。`⋯` 選單：編輯（他人的為「查看」）、轉成任務…、標記已解決 / 重新開啟、刪除（後兩者限本人或管理者）。鍵盤：`Enter` 開啟、`R` 解決、`T` 轉成任務。
- 編輯對話框：類型、標題、內容、負責人（「直接處理」時可指派誰處理）、狀態、轉成的任務連結、原排程說明；他人的回報唯讀（「只有回報者本人或管理者可以修改這則回報。」）。管理者在此也有「轉成任務…」。
- 網址 `?report=<id>`：開啟該則回報（任務詳情「來自回報箱」的連結），關閉時移除參數。

## 6. 轉成任務

- **對話框**：來源說明（類型、標題、回報人）；任務標題（預填回報標題）、描述（預填回報內容 +「（來自回報箱，回報人：X，2026/12/1 回報）」）、專案（預設第一個未封存專案）、負責人（預填回報的負責人）、到期日（預填原排程日）。「建立任務」。
- **API** `POST /api/feedback/:id/convert` `{ title, description?, projectId?, assigneeId?, startDate?, dueDate? }` → 201 `{ feedback, task }`。同一個 transaction：
  1. 以 `tasks.insert_task()` 建立任務（與 `POST /api/tasks` 共用：預設專案 / 狀態 / 排序、`task` create 流水、稽核、自動化規則與通知照常觸發）。稽核紀錄 `note` 寫「從回報箱轉成任務（回報：「X」，回報人：Y）」。
  2. 回報寫入 `task_id`、`converted_at`、`converted_by`，狀態改為「已轉任務」，記 `feedback` update 流水。
  - 已轉成任務且任務仍在 → 409「這則回報已轉成任務」；轉出的任務已被刪除 → 可以重新轉換（卡片顯示「任務已刪除」）。
- **即時更新**：任務與回報各一筆變更流水；其他人的回報箱、任務清單 / 看板 / 月曆不重新整理就更新。
- **任務詳情**：標題列狀態下方「💬 來自回報箱：問題回報「X」· 回報人 Y」，連到 `/feedback?report=<id>`。查詢 `GET /api/feedback?taskId=<id>`，查詢鍵 `['feedback','task',id]`（`lib/sync.ts` 的 `isTaskDetailOf` 認得；抽屜非使用中時不查詢）。
- **復原**：`Ctrl+Z` = `POST /api/feedback/:id/unconvert {deleteTask: true}`（清除關聯回到待處理，並軟刪除轉出的任務、寫稽核）；重做 = 以相同內容再轉一次（新的任務 id，與回報新增的復原慣例相同）。復原只在本頁面工作階段內有效（堆疊在記憶體）。
- 刪除回報不影響轉出的任務。

## 7. 權限

| 動作 | 需要 |
| --- | --- |
| 看回報箱 | 登入即可 |
| 新增回報 | `feedback.edit`（預設全員；寫入守門） |
| 編輯 / 刪除 / 標記解決**自己的**回報 | `feedback.edit` |
| 編輯 / 刪除 / 標記解決**他人的**回報 | 另需 `feedback.manage`（預設管理者以上），否則 403「只能修改自己回報的項目（管理者可處理所有回報）」 |
| 轉成任務、取消轉換（復原） | `feedback.manage` + `tasks.edit`（取消轉換時刪任務需 `tasks.edit`） |

前端以 `useCan('feedback.manage')`、`useCan('tasks.edit')` 與回報者比對決定顯示；後端一律強制。

## 8. 匯出 / 匯入、sync-push、搬家包

- JSON 匯出入的 `feedbackItems`（標籤改為「回報箱」）新增 `taskUid`（以任務 uid 關聯）、`convertedAt`、`convertedByUsername`；舊匯出檔沒有這些欄位時視為未轉換。
- 狀態正規化（`data_transfer.normalize_feedback_items`，匯入與 sync-push 共用）：舊版的 `scheduled` → `open`；有 `taskUid` 的未解決回報 → `converted`；`converted` 卻沒有 `taskUid` → `open`。舊版電腦上傳的回報因此不會因狀態名稱不同被誤判為衝突。
- 詳見 [../sync.md](../sync.md)「回報箱」。完整 .db 備份與搬家包（sitepack）是整個資料庫，自然包含新欄位。

## 9. 測試

- pytest `server/tests/test_feedback.py`：狀態推導、建立回應欄位、本人 / 管理者權限（403）、篩選（含 `taskId`、舊 `scheduled` 400）、轉成任務（欄位帶入、稽核 note、變更流水、409、任務刪除後可重轉、驗證）、轉換權限（成員 403、收回 `tasks.edit` 後 403）、取消轉換、任務詳情查詢、migration 保留排程資料、匯入狀態正規化；`test_permissions.py` 的探測與矩陣。
- vitest `src/web/features/feedback/model.test.ts`：篩選、分群排序、樂觀更新的狀態推導、`canModify` / `canConvert`、預填描述。
- E2E `tests/e2e/report-box.spec.ts`（取代 `feedback-calendar.spec.ts`）：成員新增 → 篩選 → 編輯 → 解決 / 重新開啟 → 他人的唯讀與 403 → 刪除；管理者轉成任務 → 回報顯示已轉任務、回報人即時看到 → 任務出現在清單 → 點任務連結開抽屜 →「來自回報箱」連回 → Ctrl+Z / Ctrl+Shift+Z；舊排程回報轉任務預填到期日、排程日保留；1280 / 1024 / 768 無水平捲軸。

## 10. 已知限制

- 回報沒有討論區；需要討論請轉成任務後在任務討論區進行。
- 回報箱仍不寫稽核紀錄（只有「轉成任務」建立的任務有稽核）；回報本身的修改 / 刪除不可從稽核還原。
- 一則回報只對應一個任務（不支援一對多拆分）。
- 轉換的復原會軟刪除任務；若轉出後別人已修改該任務，復原時不另外詢問（與「新增任務」的復原相同）。
