# 管理者監督 / 團隊排程（第一期）

- 狀態：第一期 A～D 已實作（2026-12-01，分支 `claude/oversight`）
- **改版（2026-12-02）**：團隊排程頁搬進「團隊近況」，網址是 `/team/schedule`（舊網址 `/insights` 會轉過去），側欄入口改為「團隊近況」→ 頁籤「團隊排程」；頁面內容不變。見 [ui-b-p5.md](ui-b-p5.md) §2、§6。本文提到的 `/insights` 都指這一頁。
- 研究報告全文（各產品做法、口碑來源、缺口分析、第二期候選）：[../research/admin-oversight.md](../research/admin-oversight.md)
- 相關：[delay-link.md](delay-link.md)（依賴與延後推算）、[gantt-overview.md](gantt-overview.md)（甘特圖與總覽）、[date-picker.md](date-picker.md)（到期日逾期顏色）、[../product-principles.md](../product-principles.md)、[../permissions.md](../permissions.md)

## 1. 要解決的事

1. **甘特圖看不到誰擋誰。** 依賴與延後推算早就有（延遲鏈頁），甘特圖沒畫。→ 畫依賴箭頭、標出等待中的長條與時程衝突，「顯示依賴」開關記住選擇。
2. **管理者沒有一個地方回答「現在哪裡需要我處理」。** → 新頁「團隊排程」：上半「需要留意」六類，下半「每人每週負載」。
3. **面板之間跳不過去。** 總覽「逾期 查看 →」只能跳到沒篩選的清單。→ 任務區新增「只看」條件（網址 `focus`），清單 / 看板 / 甘特圖共用，所有統計數字都能點進去看到同一批任務。

不需要新的資料表（沒有 migration）、不發任何通知、沒有新環境變數。

## 2. 三家產品口碑 → 我們的取捨

使用者用過 ClickUp、monday.com、Notion。口碑來源是 G2 / Capterra / Trustpilot / TrustRadius 的評論彙整與官方社群論壇（**沒有取得 Reddit 討論串**；G2 標籤數未另外驗證）。

| 產品 | 常被稱讚 | 常被抱怨 | 我們學 | 我們避免 |
| --- | --- | --- | --- | --- |
| ClickUp | 功能齊全、視圖多、儀表板能點進去看任務 | **慢**（G2「Slow Performance」約 1,049 則）；**功能多到不知所措**（「Overwhelming Features」約 926 則）；通知與觸發不直覺；負載用完整估時而非剩餘量 | 統計數字能點進去；負載用**剩餘**工時 | 一頁塞太多；要先設定一堆；通知轟炸 |
| monday.com | 直覺、上手快；顏色讓狀態一眼可辨 | 進階自動化學習曲線；通知太多；**依賴自動改期不透明**；儀表板跨 board 篩選有缺口 | 顏色語意；點負載格直接列出任務 | **自動改別人的日期**；不透明的自動行為 |
| Notion | 彈性、畫面乾淨 | 學習曲線；要自己搭；資料量大變慢；儀表板要高階方案 | 乾淨畫面、每個視圖有自己的網址 | 要使用者自己組儀表板；零預設 |

據此第一期的取捨：

- **零設定就有用。** 不做可自訂儀表板、不做每人容量設定；門檻寫死在後端並寫在畫面上。
- **只顯示衝突，不自動改日期。** 各家的自動平移正是抱怨集中處；只標出衝突並說明原因，由人決定。
- **不發通知。** 系統沒有通知機制；「團隊排程」是想看才去看的頁面。
- **快。** 新頁一次請求拿完，後端純函式計算，不引入圖表套件。
- **每個數字都能點進去，且點進去的筆數等於原本的數字**（共用判定模組，E2E 驗證）。
- **衝突原因寫清楚。** 既有規則是「後續任務最早在前置任務到期日的隔天開始」，同日交接也算衝突；提示寫出兩個日期與差幾天。
- **不用紅色標某個人過載、不排名。** 負載只用中性 / accent 深淺加「偏滿」文字，成員依姓名排序（[product-principles.md](../product-principles.md)）。

## 3. 共用計算規則（後端純函式）

「今天」= `today_local(ctx.now())`（`config.TZ`），狀態類別取 `statuses.category`，一律排除軟刪除。

- **時程衝突 `scheduleConflict`**（`dependency_calc.compute_projections`）：被擋住且前置可推算時，`bound = max(前置預計完成 + 1 + lag)`；原定開始 = 開始日，沒有就用到期日；`bound > 原定開始` 即衝突。前置沒有日期（無法推算）、不在任何有效依賴中 → `False`。有到期日時等同 `delayDays > 0`，另外涵蓋「只有開始日」的任務。
- **依賴邊狀態 `edge_states`**：只算有效邊（兩端未完成、未刪除）。`blockerEnd` = 前置預計完成；`requiredStart = blockerEnd + 1 + lag`；`state`：`unknown`（前置無法推算或後續沒有日期）/ `conflict`（原定開始 < requiredStart，`shortByDays` = 差幾天）/ `ok`。
- **下游數 `downstream_counts`**：沿有效邊往下可到達的不同任務數（菱形 A→B、A→C、B→D、C→D，A 為 3）。
- **「只看」判定** `server/app/task_focus.py` 的 `matches_focus`（`GET /api/tasks?focus=` 與 `/api/insights` 共用）：

| `focus` | 標籤 | 判定 |
| --- | --- | --- |
| `conflict` | 時程衝突 | 類別 ≠ done 且 `scheduleConflict` |
| `blocking` | 關鍵前置任務 | 類別 ≠ done 且 `blocksCount > 0` |
| `overdue` | 逾期 | 類別 ≠ done 且 到期日 < 今天 |
| `due-soon` | 7 天內到期 | 類別 ≠ done 且 今天 ≤ 到期日 ≤ 今天 + 6 |
| `stale` | 一陣子沒更新 | 類別 = doing、**不是**等待中、`floor((現在 − 最後活動) / 1 天) ≥ 7` |
| `unscheduled` | 尚未排程 | 類別 ≠ done 且 開始日、到期日皆空 |

最後活動 = `max(tasks.updated_at, 未刪除留言的最大 created_at)`（留言不會更新 `tasks.updated_at`）。常數 `STALE_DAYS = 7`、`DUE_SOON_DAYS = 7`。

## 4. A：甘特圖依賴顯示

- **API**：`GET /api/tasks/dependency-edges` → `{ today, edges: [{ id, blockerId, blockedId, lagDays, state, blockerEnd, requiredStart, shortByDays }] }`，只回有效邊、依 id 排序，登入即可。`GET /api/tasks` 與單一任務回應新增 `scheduleConflict`。
- **前端資料**：`delay-link/api.ts` `useDependencyEdges(enabled)`，查詢鍵 `['tasks','dep-edges']`（以 `['tasks']` 開頭，任務 SSE 事件自動重抓；不放在 `['tasks','list',…]` 底下）。`GanttPage` 在改日期（拖曳、鍵盤、日期 Popover、拖曳排程）成功後另外 invalidate 這個鍵。
- **開關**：甘特圖右上「顯示依賴」（`GanttDepsToggle`，`localStorage['ts.gantt.showDeps']`，預設開，關閉存 `'0'`）。關閉時不畫線、不加任何標示，也不發請求。切換不影響網址。總覽的精簡甘特圖不顯示依賴。
- **幾何**（`gantt/depLines.ts`，純函式）：起點 = 前置長條右緣、列中線；終點 = 後續長條左緣、列中線；間距 ≥ 20px 走「水平 → 垂直 → 水平」，否則繞到列邊界再回到左側。兩端都在畫面上才畫；另一端在收合群組 / 被篩掉 / 未排程時記到 `hidden`；`unknown` 不畫；衝突線排在上層。列高讀第一列的實際高度（不寫死 40）。
- **繪製**：`.gantt-body` 內、`.gantt-overlay` 後一層 `<svg class="gantt-deps">`（z-index 與 overlay 相同：在列底色之上、長條與 sticky 左欄之下）。一般線 `--color-text-tertiary` 1.5px；衝突 `--color-warning` 2px；滑過長條或鍵盤焦點在某列時，相連的線 `is-related`、其他線 `is-dim`；拖曳 / 鍵盤改日期中的任務，相連的線暫時隱藏。樣式在 `gantt/ganttDeps.css`（前綴 `gantt-dep-`）。
- **長條與左欄**（以任務欄位為準，另一端不在畫面也會標示）：等待中 → 長條起點側 3px 琥珀色條、左欄標題前 `clock` 圖示；時程衝突 → 另加 1px `--color-warning-border` 外框，條外接「 · 預計延後 N 天」（無延後天數時「時程衝突」）。逾期維持既有樣式並存。
- **提示**：長條 Tooltip 追加「等待：「A」、「B」」（超過 3 個「等 N 個任務」，另一端不在畫面加「（不在目前畫面）」）、「完成後可開始：「C」」、衝突時「預計延後 3 天：「A」預計 12/10 完成，這個任務原定 12/08 開始，差 3 天」（取差距最大的邊）。任務列 `aria-label` 追加「，等待 N 個前置任務」「，時程衝突，預計延後 N 天」；SVG `aria-hidden`。
- 語氣沿用 [delay-link.md](delay-link.md) §6.1：「等待中」「前置任務」「預計延後」，不寫「卡住」「拖延」，不用紅色。

## 5. B：任務區「只看」條件（`focus`）

- `GET /api/tasks?focus=<六選一>`，與 `project` / `assignee` / `status` / `q` 為 AND；不合法 → 400（`VALIDATION_ERROR`，path `focus`）；空字串視同未指定。延遲鏈端點會忽略 `focus`。
- 前端：`TASK_FOCUS` 與中文標籤的唯一來源在 `src/shared/tasks.ts`，`lib/filters.ts` 轉出；`TaskFilters.focus`、`parseTaskFilters`（不合法 → `null`）、`writeTaskFilters`、`clearTaskFilters`、`hasActiveFilters`、`toTaskQueryString` 都處理。
- FilterBar 在「狀態」後加單選「只看」（不限 + 六項）；選「不限」移除參數；「清除篩選」一併清掉。清單、看板、甘特圖都經 `useTasks(filters)`，不用個別改。
- 樂觀新增（清單 / 看板快速新增）判斷「是否符合目前篩選」時，`newTaskMatchesFocus` 只依日期判斷（新任務沒有依賴、剛更新，`conflict` / `blocking` / `stale` 一律不符）。
- 總覽「逾期 查看 →」改連 `/tasks/list?focus=overdue`。

## 6. C、D：「團隊排程」頁（`/insights`）

- **權限**：新 capability `insights.view`，預設最低角色 `user`（全員可看；底層資料本來就全員可讀，只有管理者看得到「誰一陣子沒更新」反而更像監控）。root 可在權限設定收回。沒有權限時頁面顯示「沒有權限」且不發 `GET /api/insights`；側邊欄項目放在分隔線下方（「成員管理」之前）。
- **API**：`GET /api/insights?weeks=6`（2–8，非數字回 6），計算在 `server/app/insights_compute.py`（純函式），一次鎖內讀取。回應 `{ today, thresholds, attention[6], weeks, workload: { members, unassigned }, tasks }`；`attention` 固定六類、固定順序，`count` 是全部數量、`items` 最多 20 筆；`tasks` 只含被引用的任務（含衝突原因的前置任務）。schema 在 `src/shared/insights.ts`。
- **需要留意**：左側六類為垂直分段選單（`role="tablist"`，`↑` `↓` 切換；0 的類別用 tertiary 色仍可選），預設選第一個有數量的類別；全部為 0 時一行 success 提示「目前沒有需要留意的項目」。右側每列：狀態色點、標題（`openTask`）、負責人頭像、日期（到期日用共用 `DueDate`）、原因文字；超過 20 筆顯示「另有 N 筆，在清單開啟查看」；右上「在清單開啟 →」連 `/tasks/list?focus=<key>`。

  | 類別 | 原因文字 | 排序 |
  | --- | --- | --- |
  | 時程衝突 | 「預計延後 N 天」；第二行「等待「A」（預計 12/10 完成）」（warning-text） | 延後天數大 → 小 |
  | 關鍵前置任務 | 「完成後，有 N 個任務可以往下進行」 | 下游數大 → 小，再依到期日 |
  | 逾期 | 「逾期 N 天」（沿用 `.ui-due[data-due=overdue]`） | 到期日舊 → 新 |
  | 7 天內到期 | 「今天到期」/「N 天後到期」 | 到期日近 → 遠 |
  | 一陣子沒更新 | 「N 天沒有更新 · 最後活動 …」 | 閒置天數大 → 小 |
  | 尚未排程 | 「還沒有開始日與到期日」 | 最近更新在前 |

- **每週負載**：週一至週日、從本週起 6 週；成員 = 啟用且「列入總覽統計」，指派給其他帳號的任務不出現也不算「未指派」；只算未完成任務。有效區間 `[max(s, 今天), max(e, 今天)]`（`s = 開始日 ?? 到期日`，`e = 到期日 ?? 開始日`；逾期未完成算在本週），與某週重疊即計 1 件；剩餘工時 `估時 × (100 − 進度) / 100`，依有效區間落在該週的日曆天數比例分配；沒有任何日期 → 只進「未排程」欄。`busy = 件數 ≥ 6 或（有填估時且 ≥ 40 小時）`。
- **表格**：第一欄成員（連 `/tasks/list?assignee=<id>`，sticky），「未指派」固定最後一列；本週欄寫「本週」，其餘「12/7–12/13」。每格是按鈕（`aria-pressed`）：0 件為「—」不可按；其餘「N 件」，有估時加小字「約 Nh」；`busy` 加中性小標「偏滿」。底色深淺三級（1–2 / 3–5 / 6+）用 `color-mix(var(--color-accent) 8/16/26%, var(--color-surface))`，**不用紅、橘、琥珀**。點一格在表格下方展開明細（同時只開一格）：標題「王小明 · 本週（11/30–12/6）· 4 件 · 約 18 小時（3 件有填估時）」、每個任務的日期與「剩約 Nh」、等待中徽章，連結「在甘特圖查看 →」（`/tasks/gantt?assignee=<id>&group=assignee`，未排程欄為 `/tasks/gantt?assignee=<id>`）與「在清單查看 →」。成員依姓名（`Intl.Collator('zh-Hant')`）排序，**不依負載排序**。
- **即時更新**：`lib/sync.ts` 把 `['insights']` 加進任務、成員與留言的重抓清單。
- **響應式**：≥ 1280 如上；1024–1279 左欄 180px；768–1023 六類改成一排可換行的按鈕，負載表在容器內水平捲動、第一欄 sticky。
- **導頁**（子路徑部署）：一律 `<Link to="/tasks/…">` 或 `openTask(id)`；連結由 `insights/model.ts` 的純函式產生，單元測試斷言都以 `/tasks/` 開頭。

## 7. 測試

- pytest：`test_dependencies.py`（`scheduleConflict` 四種日期組合、`edge_states`、`downstream_counts` 菱形、`/dependency-edges` 端點）、`test_task_focus.py`（六種條件邊界、`GET /api/tasks?focus=` 與 assignee 併用、400）、`test_insights.py`（跨週、工時比例、逾期算本週、進度 50% 減半、未填估時、busy 兩種觸發、排除不列入統計與停用成員、未排程、排序、20 筆上限、`attention.count` = `?focus=` 筆數、403 / 401、`weeks` 參數）。
- vitest：`gantt/depLines.test.ts`、`lib/filters.test.ts`（focus）、`insights/model.test.ts`。
- E2E：`tests/e2e/gantt-deps.spec.ts`、`tests/e2e/insights.spec.ts`（含「數字一致」、在清單開啟後看板 / 甘特圖保留 focus、權限收回後結尾還原、另一個 context 新增逾期任務後不重新整理數量加 1）。

## 8. 已知限制與第二期

- 同日交接算衝突（沿用延遲鏈既有規則）；若實驗室習慣同日交接，需另外調整推算規則（會影響延遲鏈頁所有推算）。
- 收合的群組不畫線（另一端改寫在提示文字）；不支援從長條拖曳建立依賴、點線移除。
- 「偏滿」是固定門檻，沒有每人容量 / 請假；負載以日曆天分配，不排除週末。
- 第二期候選（依建議順序）：一鍵順延後續任務（先預覽）、提醒與每週摘要（建在自動化規則上）、保存的視圖、每人容量、清單與看板的衝突標示、甘特圖互動式依賴、強調最長延遲路徑、「該開始而未開始」、專案健康度、負載表直接改派、工作日曆。詳見研究報告第 5 節。

## 9. 參考來源（查閱日期 2026-12-01）

直接讀到原文：Notion — [Sub-items & dependencies](https://www.notion.com/help/tasks-and-dependencies)、[Dashboards view](https://www.notion.com/help/dashboards)、[Timeline view](https://www.notion.com/help/timelines)；Linear — [Initiative and project updates](https://linear.app/docs/initiative-and-project-updates)、[Project dependencies](https://linear.app/docs/project-dependencies)；Atlassian — [Change how your plan timeline displays dependencies](https://support.atlassian.com/jira-software-cloud/docs/change-how-advanced-roadmaps-displays-dependencies)。

官方頁面（經搜尋摘要）：ClickUp — [Set capacity limits in Workload view](https://help.clickup.com/hc/en-us/articles/30799771936279-Set-capacity-limits-in-Workload-view)、[Reschedule Dependencies](https://help.clickup.com/hc/en-us/articles/6304547785367-Reschedule-Dependencies)、[Critical Path and Slack Time](https://help.clickup.com/hc/en-us/articles/6310440099479-Critical-Path-Slack-Time)、[Chart drill-down view](https://help.clickup.com/hc/en-us/articles/14995002699927-Chart-drill-down-view)、[Dynamic Workload Calculation based on "Time Remaining"](https://feedback.clickup.com/feature-requests/p/dynamic-workload-calculation-based-on-time-remaining-net-effort)；monday.com — [The Workload Widget](https://support.monday.com/hc/en-us/articles/360010699760-The-Workload-View)、[依賴欄](https://support.monday.com/hc/en-us/articles/360007402599)、[Dependencies - Disable new behavior](https://community.monday.com/t/dependencies-disable-new-behavior-strict-flexible/47696)、[New dependency column issues and feedback](https://community.monday.com/t/new-monday-com-dependency-column-issues-and-feedback/84324)；Asana — [Managing tasks and dependencies with timeline](https://help.asana.com/s/article/managing-tasks-and-dependencies-with-timeline)、[Auto-shifting dates for dependent tasks](https://help.asana.com/s/article/auto-shifting-dates-for-dependent-tasks)、[Workload](https://asana.com/features/resource-management/workload)、[Dependencies Red line on same day](https://forum.asana.com/t/dependencies-red-line-on-same-day/62730)；Atlassian — ["Number of Days in Column"](https://support.atlassian.com/jira/kb/option-for-admins-to-enable-disable-number-of-days-in-column-feature-in-scrum-boards-and-kanban-boards/)；Linear — [Custom Views](https://linear.app/docs/custom-views)。

使用者評論（搜尋摘要）：[G2 ClickUp](https://www.g2.com/products/clickup/reviews)、[Capterra ClickUp](https://www.capterra.com/p/158833/ClickUp/reviews/)、[G2 monday.com](https://www.g2.com/products/monday-com/reviews)、[Capterra monday.com](https://www.capterra.com/p/147657/monday-com/reviews/)、[G2 Notion](https://www.g2.com/products/notion/reviews)、[Capterra Notion](https://www.capterra.com/p/186596/Notion/reviews/)。完整清單見研究報告第 8 節。

研究限制：ClickUp 與 monday.com 說明中心擋掉直接抓取（HTTP 403），Asana 說明中心抓回來只有導覽列，這三家內容來自搜尋摘要；Reddit 沒有取得任何討論串。
