# 管理視角與面板互動：研究報告與第一期實作規格

- 查閱日期：2026-12-01
- 對象 repo：`C:\Users\629\Desktop\TasksSheets`（`main` @ `dbe55dc`）
- 本文只做研究與規格，沒有改任何程式或 repo 檔案。
- 給實作 agent：第 4 節是可以直接照做的規格；第 1–3 節是取捨的依據；第 6 節是需要使用者決定的事（都有預設值，不必等決定就能開工）。

---

## 1. 摘要（給使用者看）

### 1.1 結論

現有系統的「任務基本操作」已經比三家產品的預設體驗乾淨。缺的是三件事，第一期就補這三件：

1. **甘特圖看不到誰擋誰。** 依賴資料與延後推算都已經有了（延遲鏈頁），只是甘特圖沒畫。第一期在甘特圖畫依賴箭頭、標出等待中的長條與時程衝突，並提供「顯示依賴」開關（記住選擇）。
2. **管理者沒有一個地方能回答「現在哪裡需要我處理」。** 新增一頁「團隊排程」，上半是「需要留意」（時程衝突、關鍵前置任務、逾期、7 天內到期、一陣子沒更新、尚未排程），下半是「每人每週負載」格狀表。
3. **面板之間跳不過去。** 總覽的「逾期 查看 →」現在只能跳到沒有篩選的清單。第一期在任務區加一個「只看」條件（網址參數 `focus`），清單、看板、甘特圖共用，所有統計數字都能點進去看到同一批任務。

第一期不需要新的資料表，也不發任何通知。

### 1.2 各產品怎麼做

| 面向 | ClickUp | monday.com | Notion | 其他值得參考 |
| --- | --- | --- | --- | --- |
| 人力負載 | Workload view：單位可選任務數、預估工時、點數、自訂欄位；每人可設容量；日 / 週 / 月。Team view（舊稱 Box view）每人一格，依狀態分組，另有「未指派」格 | Workload widget：以圓圈表示每人每段時間的量；容量來自工作排程或自訂值；工時來自估時 / 數字 / 公式欄；點圓圈列出該時段的任務 | 沒有原生負載視圖，要自己用依人分組的看板或圖表拼 | Asana Workload：以件數 / 小時 / 點數計，每人每週容量，超過變紅，可直接拖曳改派 |
| 主管儀表板 | Dashboards 卡片；點長條圖、電池圖、圓餅圖的資料點會開「drill-down」列出背後的任務 | Dashboards 小工具可跨多個 board；快速篩選與進階篩選可套用到整個儀表板 | Dashboard view：每個小工具是一個資料庫視圖，最多 12 個（每列 4 個），有全域篩選；限 Business / Enterprise 方案 | Asana Portfolio：專案清單 + 人工填的狀態（順利 / 有風險 / 落後 / 暫停）。Linear：專案健康度（On track / At risk / Off track） |
| 依賴與阻塞 | 甘特圖連線；「Reschedule dependencies」開關（前置任務改期時，後續任務等量平移）；Critical path（紅）與 Slack time（虛線）可各自開關 | 依賴欄有三種模式：Flexible（保證不重疊）、Strict（維持間距，可設 lead / lag）、No action（只顯示關係） | 三種日期連動：只在重疊時平移、平移並維持間距、不自動平移；可設「避開週末」；依賴不會阻止任務被完成 | Asana、Jira、Linear 都在時間軸上把**衝突的依賴線畫成紅色**；Jira 可選「線」或「徽章」兩種顯示方式；Linear 有「有被違反的依賴」篩選 |
| 面板互動 | 儲存的篩選、Me Mode（只看自己）、每個位置可有多個視圖 | 同一 board 多個視圖；My Work 依逾期 / 今天 / 本週分組 | 每個視圖有自己的篩選；linked database 可沿用原視圖設定 | Linear：把目前篩選存成 Custom View 並分享。Jira：儲存並分享視圖 |
| 監督但不壓迫 | （本次未查到官方的停滯偵測文件） | 到期提醒要自己用自動化設定；預設逾期不會提醒 | 無 | Linear：專案更新提醒可設週期，沒更新時隔 1 個工作天、再隔 2 個工作天各催一次，並顯示「Update Missing」。Asana：每週四產生一個「更新狀態」任務給專案負責人。Jira：卡片上的「days in column」圓點表示停留天數。Slack：排程提醒 + 討論串回覆的站會範本、每日 AI recap、To-dos（原 Later） |

### 1.3 三家產品的口碑（使用者用過這三家，據此調整取捨）

資料來源是 G2 / Capterra / Trustpilot / TrustRadius 的評論彙整與各家官方社群論壇。**Reddit 的討論串這次搜尋沒有取得**，所以下表不含 Reddit 的第一手內容；數字是 G2 頁面上的標籤計數，我沒有另外驗證。

| 產品 | 常被稱讚 | 常被抱怨 | 我們應學 | 我們應避免 |
| --- | --- | --- | --- | --- |
| ClickUp | 功能齊全、視圖多、可高度自訂、儀表板能點進去看任務 | **慢**（G2 標籤「Slow Performance」約 1,049 則、「Performance Issues」約 939 則）；**功能多到讓人不知所措**（「Overwhelming Features」約 926 則）；通知與觸發設定不直覺；負載用的是完整估時而不是剩餘量（官方回饋區有人提需求） | 統計數字能點進去看到背後的任務；負載用**剩餘**工時算 | 一頁塞太多東西；需要先設定一堆才有用；通知轟炸 |
| monday.com | 直覺、上手快（G2「Simple」約 1,855 則）；顏色讓狀態一眼可辨；容易建立工作流程 | 價格與功能分級；進階自動化的學習曲線（G2「Learning Curve」約 1,163 則）；通知太多（有評論說客戶因此改用別的工具）；依賴的自動改期行為不透明、不一致（官方社群多則回報）；儀表板跨 board 篩選有缺口 | 用顏色語意讓狀態一眼可辨；點負載圓圈直接列出任務 | **自動改別人的日期**；規則不透明的自動行為 |
| Notion | 彈性、文件與資料庫合一、畫面乾淨 | 學習曲線（G2 約 1,900 則提到）；要花很多時間自己搭；資料量大時變慢；作為專案管理工具功能不足（儀表板要高階方案）；太彈性導致工作區變亂 | 乾淨的畫面、每個視圖有自己的網址 | 要使用者自己組儀表板；零預設 |

據此，第一期的取捨是：

- **零設定就有用。** 不做可自訂的儀表板、不做每人容量設定。門檻值寫死在後端並在畫面上寫明（例如「7 天沒有更新」）。
- **只顯示衝突，不自動改日期。** Asana、ClickUp、monday、Notion 都有自動平移，抱怨也集中在這裡。第一期只把衝突標出來並說明原因，由人決定怎麼改。
- **不發通知。** 系統目前沒有通知機制（只有討論區未讀徽章）。「團隊排程」是想看才去看的頁面。提醒與摘要放到第二期，並建在另一個 agent 正在做的自動化規則上。
- **快。** 新頁一次請求拿完資料，後端用純函式算，不引入圖表套件。
- **每個數字都能點進去。** 點了之後看到的任務數必須等於原本的數字（E2E 會驗）。
- **衝突的原因寫清楚。** Asana 使用者抱怨「同一天交接的依賴被畫成紅色」看起來像誤報。本系統既有規則也是「後續任務最早在前置任務到期日的隔天開始」，所以同日交接會算衝突；提示文字要寫出兩個日期與差幾天，讓人看得懂為什麼。

### 1.4 不適合照搬的做法

- **用紅色標某個人過載**（ClickUp、monday、Asana 都這樣做）。`docs/product-principles.md` 明訂「不使用紅色或橘色警示來標示某個人的工作量」「不排名、不比較」。第一期用中性色深淺加「偏滿」文字，成員依姓名排序，不依負載排序。
- **可自訂小工具的儀表板。** 實驗室數人到數十人，一頁固定內容就夠；自訂儀表板正是 Notion / ClickUp 被抱怨「要花時間搭」的來源。
- **關鍵路徑、基準線、多種依賴類型（SS / FF）、工作日曆。** 對這個規模是過度設計；現有延遲鏈頁已有「最長延遲路徑」。
- **Slack 式的即時訊息與 AI 摘要。** 需要通知基礎建設，且實驗室是否用 Slack 尚未確認。

---

## 2. 現況盤點（以程式為準）

| 項目 | 現況 | 位置 |
| --- | --- | --- |
| 任務篩選 | 完全由網址驅動：`q`、`project`、`assignee`（可含 `none`）、`status`；清單 / 看板 / 甘特圖 / 延遲鏈共用 | `src/web/lib/filters.ts`、`useTaskFilters.ts`、`src/web/shell/FilterBar.tsx`、`server/app/features/tasks.py` `list_tasks` |
| 依賴 | 只有 finish-to-start，可設 `lag`；禁止循環；`GET /api/tasks` 每筆帶 `isBlocked`、`blockedByCount`、`blocksCount`、`delayDays`、`projectedEnd` | `server/app/dependency_calc.py`、`server/app/features/dependencies.py`、`src/shared/dependencies.ts` |
| 延遲鏈頁 | 連通元件、分層圖、最長延遲路徑 | `src/web/features/delay-link/` |
| 看板依賴標示 | 琥珀色條 + 「等待中 · 預計延後 N 天」；右上「顯示依賴標示」開關存 `localStorage['ts.kanban.showDeps']` | `features/delay-link/prefs.ts`、`DependencyBadge.tsx` |
| 甘特圖 | 單一元件 1,255 行；列等高（`--gantt-row`）；`.gantt-overlay` 是蓋在時間軸上的絕對定位層（格線、今天線）；**沒有依賴箭頭**（HANDOFF 已知問題 19） | `src/web/features/gantt/Gantt.tsx`、`gantt.css` |
| 總覽 | 統計列、成員卡、近三週、精簡甘特圖；「逾期 查看 →」連到 `/tasks/list`，不帶篩選 | `src/web/features/overview/OverviewPage.tsx`、`server/app/features/_overview_compute.py` |
| 即時更新 | SSE 依實體類型 invalidate 查詢鍵；`['tasks']` 開頭的查詢會隨任務事件重抓 | `src/web/lib/sync.ts` `ENTITY_QUERY_KEYS` |
| 導頁 | `navigateTo()` 只收路由路徑（不含 `BASE_PATH`）；React Router `basename` 自動加前綴 | `src/web/lib/navigation.ts`、`base.ts` |
| 權限 | capability 矩陣，後端 `require()` 強制，前端 `useCan()`；側邊欄有 `capability` 的項目排在分隔線下方 | `server/app/permissions.py`、`src/shared/permissions.ts`、`src/web/shell/nav.ts`、`Sidebar.tsx` |
| 通知 | 沒有獨立通知系統 | HANDOFF §11 第 14 項 |
| migration | 目前到 `0020`，下一個是 `0021` | `server/migrations/` |

另外三個 worktree（`claude/automations`、`claude/date-picker`、`claude/ui-polish`）在查閱當下都還停在 `dbe55dc`、沒有未提交的變更，所以我看不到它們實際會改哪些檔案。

---

## 3. 缺口分析

| # | 面向 | 現況 | 業界做法 | 建議 | 期別 |
| --- | --- | --- | --- | --- | --- |
| 1 | 甘特圖依賴 | 沒畫 | ClickUp / Asana / Jira / Linear / Notion 都在時間軸畫線 | 畫箭頭、標等待中的長條 | **一** |
| 2 | 時程衝突 | 只有「預計延後 N 天」的徽章（看板、清單、延遲鏈） | Asana / Jira / Linear 把衝突的線畫紅 | 衝突的箭頭與長條用琥珀色標出，提示寫明兩個日期與差距 | **一** |
| 3 | 依賴顯示開關 | 看板有，甘特圖沒有 | Jira 可選線 / 徽章；ClickUp 可開關關鍵路徑 | 甘特圖「顯示依賴」開關，存 localStorage | **一** |
| 4 | 人力負載 | 總覽成員卡只有目前的件數與未完成估時，沒有時間維度 | ClickUp / monday / Asana 的每人 × 每週格 | 「團隊排程」頁的每人每週負載表（件數 + 剩餘估時），中性色 | **一** |
| 5 | 過載提示 | 無 | 超過容量變紅 | 固定門檻的「偏滿」文字（中性色）；每人容量設定延後 | 一（簡版）/ 二 |
| 6 | 風險彙總 | 總覽只有逾期總數 | Dashboards、Portfolio | 「需要留意」六類清單 | **一** |
| 7 | 停滯偵測 | 無 | Jira days-in-column；Linear「Update Missing」 | 進行中且 7 天沒有任何更新或留言（等待中的任務不算） | **一** |
| 8 | 點數字看任務 | 狀態分佈可點；逾期不能 | ClickUp drill-down；monday 點圓圈列任務 | `focus` 條件，所有數字可點 | **一** |
| 9 | 逾期 / 等待中篩選 | FilterBar 沒有 | monday quick filter、ClickUp Me Mode | FilterBar 加「只看」單選 | **一** |
| 10 | 保存的視圖 | 無（網址可分享，但要自己留書籤） | Linear Custom Views、ClickUp 儲存篩選 | 個人 / 共用的已存視圖 | 二 |
| 11 | 自動順延後續任務 | 無 | 各家都有，也是抱怨最多的地方 | 不自動；做「一鍵順延（先預覽）」 | 二 |
| 12 | 專案健康度與定期更新 | 無 | Linear / Asana 專案更新 + 提醒 | 專案層級的狀態更新 | 二以後 |
| 13 | 到期 / 停滯提醒、每週摘要 | 無通知系統 | monday 自動化提醒、Slack 排程訊息與 recap | 建在自動化規則上 | 二 |
| 14 | 每人容量、請假 | 無 | ClickUp / Asana 每人容量 | 需要新資料表與設定畫面 | 二 |
| 15 | 關鍵路徑、基準線、SS / FF、工作日曆 | 延遲鏈頁有最長延遲路徑；以日曆天計 | ClickUp critical path、monday baseline | 規模不需要 | 不做（有需求再議） |

---

## 4. 第一期實作規格

### 4.0 範圍與施工順序

四個部分，依序做；每一部分做完都能獨立運作。時間不夠時從最後面裁（D 可以整個延後，不影響 A–C）。

| 部分 | 內容 | 後端 | 前端 |
| --- | --- | --- | --- |
| A | 甘特圖依賴顯示 + 開關 | 新端點 `GET /api/tasks/dependency-edges`；任務加 `scheduleConflict` 欄位 | `features/gantt/`、`features/delay-link/prefs.ts` |
| B | 任務區「只看」條件（`focus`） | `GET /api/tasks?focus=`；共用判定模組 | `lib/filters.ts`、`shell/FilterBar.tsx` |
| C | 「團隊排程」頁：需要留意 | 新端點 `GET /api/insights`；新 capability `insights.view` | 新資料夾 `features/insights/` |
| D | 「團隊排程」頁：每人每週負載 | 同一個端點的 `workload` 區塊 | 同上 |

**不做**：migration、通知、排程工作、環境變數、圖表套件、自動改日期、拖曳建立依賴。

**與其他 agent 共存：**

- **自動化規則**：第一期不佔 migration 編號（`0021` 留給它），不新增 `changes` 的 `entity_type`。會同時動到的共用檔是 `server/app/app.py`、`server/app/permissions.py`、`src/shared/permissions.ts`、`src/web/shell/nav.ts`、`src/web/routes.tsx`、`src/web/lib/sync.ts`。這些檔都只做「在清單尾端加一項」的改動，合併衝突時兩邊都保留即可。
- **UI 精修**：新樣式只用 `core-shell.md` 的 token 與 `src/web/ui` 既有元件；新 class 一律用自己的前綴（`ins-`、`gantt-dep-`），放在自己的 css 檔。對 `FilterBar.tsx` 只新增一個 `Select`。
- **日期工具**：逾期到期日的顏色由該 agent 負責。本規格凡是顯示到期日的地方，直接用它提供的元件或 class；它還沒合併時，暫用現有的 `--color-status-overdue-text`（清單、個人頁目前的做法），合併後改用它的。**不要另訂逾期的顏色規則。**
- **顏色語意**（本規格全部沿用，不新增）：依賴相關 = 琥珀（`--color-warning*`，`delay-link.md` §6.1 規定不用紅色）；逾期 = `--color-status-overdue*`；個人負載 = 中性 / accent 深淺（`product-principles.md`）。

### 4.1 共用計算規則（後端純函式）

「今天」一律是 `today_local(ctx.now())`（`config.TZ`，預設 Asia/Taipei），與延遲鏈、總覽一致。狀態類別取自 `statuses.category`（`todo` / `doing` / `done`）。所有判定都排除軟刪除的任務。

**時程衝突（`scheduleConflict`）**——加在 `dependency_calc.compute_projections` 裡，那裡已經算出 `bound`：

- 對被擋住的任務，`bound = max(每個有效前置任務的預計完成 + 1 + lag)`（既有）。
- 原定開始 `planned = start_date`，沒有開始日就用 `due_date`。
- `scheduleConflict = planned 存在 且 bound 可推算 且 bound > planned`。
- 前置任務沒有任何日期（`unknown_blocker_date`）時為 `False`（無法判斷，不算衝突）。
- 不在任何有效依賴中的任務為 `False`。
- 說明：有開始日與到期日、或只有到期日時，這等同於既有的 `delayDays > 0`；多涵蓋的是「只有開始日」的任務。所以甘特圖標出的衝突，和看板上「預計延後 N 天」的任務是同一批。

**每條依賴的狀態（新函式 `edge_states(tasks, edges, projections)`）**——只算有效邊（兩端未完成、未刪除）：

| 欄位 | 定義 |
| --- | --- |
| `blockerEnd` | 前置任務的 `projected_end`（無法推算為 `null`） |
| `requiredStart` | `blockerEnd + 1 + lagDays`（`blockerEnd` 為 `null` 時 `null`） |
| `state` | `unknown`：`blockerEnd` 為 `null`，或後續任務沒有任何日期；`conflict`：後續任務的 `planned < requiredStart`；其餘 `ok` |
| `shortByDays` | `conflict` 時 = `requiredStart − planned`（天），其餘 `null` |

**下游數（`downstream_counts(active_edges)`）**：每個任務沿有效邊往下可到達的不同任務數（遞移，迭代 DFS 或拓撲序反向累積集合）。

**「只看」條件的判定（新模組 `server/app/task_focus.py`，`tasks.py` 與 insights 共用，確保數字一致）：**

| `focus` | 中文標籤 | 判定（皆要求未刪除） |
| --- | --- | --- |
| `conflict` | 時程衝突 | 類別 ≠ done 且 `scheduleConflict` |
| `blocking` | 關鍵前置任務 | 類別 ≠ done 且 `blocksCount > 0` |
| `overdue` | 逾期 | 類別 ≠ done 且 `due_date < 今天`（與總覽 `is_overdue` 相同） |
| `due-soon` | 7 天內到期 | 類別 ≠ done 且 `今天 ≤ due_date ≤ 今天 + 6` |
| `stale` | 一陣子沒更新 | 類別 = doing 且 **不是** `isBlocked` 且 `floor((現在 − 最後活動) / 86,400,000) ≥ 7` |
| `unscheduled` | 尚未排程 | 類別 ≠ done 且 `start_date`、`due_date` 皆為空 |

- 最後活動 = `max(tasks.updated_at, 該任務未刪除留言的最大 created_at)`。留言不會更新 `tasks.updated_at`（已核對 `task_comments.py`），所以要另外查：`SELECT task_id, max(created_at) FROM task_comments WHERE deleted_at IS NULL GROUP BY task_id`（單一查詢）。
- 等待中的任務不算停滯：它本來就在等別人，列進去只是噪音。
- 常數放在 `task_focus.py`：`STALE_DAYS = 7`、`DUE_SOON_DAYS = 7`。

### 4.2 部分 A：甘特圖依賴顯示

#### A1. API

`GET /api/tasks/dependency-edges`（登入即可，與其他讀取相同）。加在 `server/app/features/dependencies.py` 的 router，放在 `/delay-chains` 旁邊；這個 router 已經掛在 `tasks.router` 之前，不會被 `/{id}` 攔截。

```jsonc
{
  "today": "2026-12-01",
  "edges": [
    {
      "id": 12,               // task_dependencies.id
      "blockerId": 31,
      "blockedId": 40,
      "lagDays": 0,
      "state": "conflict",    // "ok" | "conflict" | "unknown"
      "blockerEnd": "2026-12-10",
      "requiredStart": "2026-12-11",
      "shortByDays": 3
    }
  ]
}
```

- 只回有效邊，依 `id` 排序。不接受篩選參數（前端只畫兩端都在畫面上的邊）。
- 沿用 `_project(conn, today)` 一次算完，不逐筆查詢。

`GET /api/tasks` 與單一任務回應新增 `scheduleConflict: boolean`：

- `Projection` 加欄位 `schedule_conflict`，`as_api()` 加 `"scheduleConflict"`。
- `dependencies.py` 第 104 行附近「不在任何依賴中」的預設值加 `"scheduleConflict": False`。
- `src/shared/dependencies.ts` 的 `TaskDependencyFields` 加 `scheduleConflict?: boolean`（選填，相容舊快取）。
- 注意：`server/tests` 有 11 處用到 `isBlocked`，若有對整個 dict 做相等比對的斷言要一併更新。

#### A2. 前端資料

`src/web/features/delay-link/api.ts` 新增：

```ts
export const depKeys = { ..., edges: () => ['tasks', 'dep-edges'] as const };
export function useDependencyEdges(enabled = true) // GET /tasks/dependency-edges，refetchInterval: listPollInterval
```

- 查詢鍵以 `['tasks']` 開頭，任務的 SSE 事件會自動 invalidate。
- `useUpdateTask` 成功後只 invalidate `['tasks','list']`，不含這個鍵。所以 `GanttPage` 在改日期（拖曳、鍵盤、日期 Popover、拖曳排程）成功後要另外 `invalidateQueries({ queryKey: depKeys.edges() })`，箭頭才會馬上更新。
- **不要**把鍵放在 `['tasks','list', …]` 底下：別處會把 list 查詢的資料當成 `Task[]` 處理。

型別放 `src/shared/dependencies.ts`：`DependencyEdge`、`DependencyEdgesResponse`。

#### A3. 開關

`src/web/features/delay-link/prefs.ts` 比照既有寫法新增：

- `GANTT_SHOW_DEPS_KEY = 'ts.gantt.showDeps'`（預設開；關閉時存 `'0'`）
- `useShowGanttDeps()`、`setShowGanttDeps(on)`

`DependencyBadge.tsx` 旁新增 `GanttDepsToggle`（沿用 `.dep-toggle` 樣式），標籤「顯示依賴」，放在 `GanttPage` 的 `<ViewTabsActions>` 最前面。`title` / Tooltip：「箭頭由前置任務指向等待中的任務；琥珀色表示時程衝突」。

關閉時：不畫 SVG、長條與左欄不加任何依賴標示、提示不加依賴說明，且 `useDependencyEdges(false)` 不發請求。

總覽的精簡甘特圖（`compact`）**不顯示依賴**，維持乾淨。

#### A4. `Gantt` 元件的新 props

```ts
/** 有提供且 showDeps 為 true 才畫依賴（compact 忽略） */
depEdges?: DependencyEdge[];
showDeps?: boolean;
```

`GanttPage` 傳入 `useDependencyEdges(show).data?.edges` 與 `show`。

#### A5. 箭頭幾何（新檔 `features/gantt/depLines.ts`，純函式 + `depLines.test.ts`）

```ts
export type DepLine = { id: number; fromId: number; toId: number; state: 'ok' | 'conflict'; d: string };
export function buildDepLines(input: {
  edges: DependencyEdge[];
  /** 目前畫面上的任務列：任務 id → 列索引（含群組列在內的 rows 索引） */
  rowIndex: Map<number, number>;
  /** 任務 id → 長條的 x 與寬（px，相對時間軸左緣；用 barGeometry 的結果，窄長條才會對齊） */
  bars: Map<number, { x: number; w: number }>;
  rowH: number;
}): { lines: DepLine[]; hidden: Map<number, { waitingFor: number[]; blocks: number[] }> };
```

- 只有兩端都在 `rowIndex` 且都有長條時才產生線。`state === 'unknown'` 的邊不畫線。
- 其餘的邊記到 `hidden`（另一端在收合的群組、被篩選掉、未排程），供提示文字使用。
- 起點 `(x1, y1)` = 前置長條右緣、列中線；終點 `(x2, y2)` = 後續長條左緣、列中線。列中線 `y = index × rowH + rowH / 2`。
- 路徑（`GAP = 10`）：
  - `x2 − x1 ≥ 2 × GAP`：`M x1 y1 H (x1+GAP) V y2 H x2`
  - 否則（重疊或太近）：`M x1 y1 H (x1+GAP) V ym H (x2−GAP) V y2 H x2`，`ym` = 起點列朝終點方向的列邊界（`y1 ± rowH/2`）
- 排序：`ok` 在前、`conflict` 在後（衝突的線畫在上層）。

列高：所有列等高（`.gantt-row { height: var(--gantt-row) }`，完整版 40、768–1023px 為 48）。在元件內用 `getComputedStyle` 讀 `--gantt-row` 的實際像素值（或量第一列的 `offsetHeight`），並在視窗寬度變動時更新；不要寫死 40。

#### A6. 繪製

在 `.gantt-body` 內、`.gantt-overlay` 之後加一層：

```html
<svg class="gantt-deps" aria-hidden="true">  <!-- 與 .gantt-overlay 相同的絕對定位與 z-index，pointer-events: none -->
  <defs><marker id="gantt-dep-arrow" …/> <marker id="gantt-dep-arrow-conflict" …/></defs>
  <path class="gantt-dep-line [is-conflict] [is-related] [is-dim]" d="…" marker-end="url(#…)" />
</svg>
```

- 線在長條之下、列底色之上，層次比照今天線（左欄 sticky 時要能蓋住線）。
- 一般：`stroke: var(--color-text-tertiary)`、1.5px、`fill: none`。衝突：`stroke: var(--color-warning)`、2px。箭頭 6px，與線同色。
- 滑鼠移到某長條或鍵盤焦點在某列時（沿用既有的 `hoverBar` 與焦點列）：與該任務相連的線加 `is-related`（一般線改 `--color-text-secondary`、2px），其餘線加 `is-dim`（`opacity: .35`）。
- 拖曳某長條期間，與它相連的線隱藏；放開並重抓後重畫。
- `useMemo` 依 `edges`、`rows`、時間軸起點、每日寬、列高重算。

#### A7. 長條、左欄與提示

以任務欄位為準（`isBlocked`、`scheduleConflict`、`delayDays`、`projectedEnd`、`blocksCount`），所以即使另一端不在畫面上也會標示。

| 條件 | 長條 | 左欄 |
| --- | --- | --- |
| `isBlocked` | 起點側內緣加 3px `--color-warning` 色條（class `is-waiting`） | 標題前 12px `clock` 圖示（`--color-warning-text`），與看板一致 |
| `scheduleConflict` | 另加 1px `--color-warning-border` 外框；條外標題後接「 · 預計延後 N 天」（`delayDays` 為 `null` 時寫「 · 時程衝突」） | 同上 |
| 逾期 | 維持既有樣式（右端色蓋與內框），與上面並存 | 依日期工具 agent 的規則 |

長條既有的 Tooltip 追加（文字盡量重用 `features/delay-link/depText.ts`）：

- 「等待：「A」、「B」」（超過 3 個寫「等 N 個任務」；另一端不在畫面時加「（不在目前畫面）」）
- 「完成後可開始：「C」」
- 衝突時：「「A」預計 12/10 完成，這個任務原定 12/8 開始，差 3 天」（取 `shortByDays` 最大的那條邊）

任務列的 `aria-label` 追加「，等待 N 個前置任務」與「，時程衝突，預計延後 N 天」。SVG 本身 `aria-hidden`。

語氣沿用 `delay-link.md` §6.1：寫「等待中」「前置任務」「預計延後」，不寫「卡住」「拖延」。

#### A8. 文件

- `docs/design/gantt-overview.md` 新增 §A8「依賴顯示」。
- `docs/design/delay-link.md` §8 與 `docs/HANDOFF.md` §11 第 19 項：刪掉「甘特圖尚未畫依賴箭頭」。

### 4.3 部分 B：任務區「只看」條件

#### B1. 後端

`GET /api/tasks` 新增查詢參數 `focus`（單一值，六選一，見 4.1）。

- 值不在清單內 → 沿用 `_query_issue('focus', …)` 回 400。
- 與既有的 `project` / `assignee` / `status` / `q` 為 AND。
- 套用時機：`attach_dependency_fields` 之後（需要 `isBlocked`、`scheduleConflict`、`blocksCount`）。另需狀態類別對照（一次查 `statuses`）與 `stale` 用的最後留言時間（只在 `focus=stale` 時查）。
- 判定函式放 `server/app/task_focus.py`：`matches_focus(task, focus, *, category, today, now_ms, last_comment_at) -> bool`。
- `GET /api/tasks/delay-chains` 會收到前端帶來的 `focus`，它的 `_parse_filters` 會忽略不認得的參數（已核對），不用改。

#### B2. 前端

`src/web/lib/filters.ts`：

```ts
export const TASK_FOCUS = ['conflict', 'blocking', 'overdue', 'due-soon', 'stale', 'unscheduled'] as const;
export type TaskFocus = (typeof TASK_FOCUS)[number];
export const TASK_FOCUS_LABELS: Record<TaskFocus, string> = {
  conflict: '時程衝突', blocking: '關鍵前置任務', overdue: '逾期',
  'due-soon': '7 天內到期', stale: '一陣子沒更新', unscheduled: '尚未排程',
};
export type TaskFilters = { q: string; project: number[]; assignee: AssigneeFilter[]; status: number[]; focus: TaskFocus | null };
```

- `FILTER_KEYS` 加 `'focus'`；`emptyFilters()`、`parseTaskFilters`（不合法的值視為 `null`）、`writeTaskFilters`、`clearTaskFilters`、`hasActiveFilters`、`toTaskQueryString` 都要處理；`filters.test.ts` 補案例。
- `TASK_FOCUS` 與標籤也放一份在 `src/shared/tasks.ts` 或由 `filters.ts` 匯出給 insights 用，只能有一個來源。

`src/web/shell/FilterBar.tsx`：在「狀態」之後加一個單選 `Select`，標籤「只看」，選項為「不限」加六個條件。選「不限」即移除 `focus`。「清除篩選」會一併清掉。

三個檢視（清單、看板、甘特圖）都透過 `useTasks(filters)` 取資料，不用個別改。

#### B3. 順手修正

`OverviewPage.tsx` 的「逾期 查看 →」從 `/tasks/list` 改成 `/tasks/list?focus=overdue`（一行）。`gantt-overview.md` §B2 的說明同步更新。

### 4.4 部分 C、D：「團隊排程」頁

#### C1. 路由、導覽、權限

- 路由 `/insights`，標題「團隊排程」，放在 `PageLayout` 底下（`src/web/routes.tsx`）。
- 導覽：`NAV_ENTRIES` 加 `{ key: 'insights', label: '團隊排程', to: '/insights', icon: 'gantt', capability: 'insights.view' }`，放在「成員管理」之前。有 `capability` 的項目會排在分隔線下方，不用改 `Sidebar.tsx`。
- 新 capability `insights.view`：
  - `CAPABILITIES`：預設最低角色 `user`（全員可看；理由見第 6 節第 1 項，root 可在權限設定頁收回）。
  - `CAPABILITY_INFO`：`("團隊排程", "查看每人每週負載與需要留意的任務", "work")`。
  - `src/shared/permissions.ts` 同步（pytest 會比對兩邊一致）。
  - `docs/permissions.md` 矩陣與端點對照各加一列。
- 沒有此權限直接開 `/insights`：頁面以 `useCan('insights.view')` 判斷，顯示「沒有權限」的 `EmptyState`，且不發 `GET /api/insights`（比照 `AuditPage.tsx`、`AdminUsersPage.tsx` 的做法）。

#### C2. API

`GET /api/insights?weeks=6`，`Depends(require("insights.view"))`。`weeks` 範圍 2–8，預設 6，非數字回到 6。

- router：`server/app/features/insights.py`，`app.include_router(insights.router, prefix="/api/insights")`。
- 計算：`server/app/insights_compute.py`（純函式，比照 `_overview_compute.py`，方便用固定資料測試）。
- 讀取：一次鎖內取 `statuses`、`users`（`is_active`、`in_overview`）、未刪除的 `tasks`、依賴圖（`_project`）、最後留言時間。

```jsonc
{
  "today": "2026-12-01",
  "thresholds": { "staleDays": 7, "dueSoonDays": 7, "busyTasks": 6, "busyHours": 40 },
  "attention": [
    { "key": "conflict",    "count": 2, "items": [ { "taskId": 40, "delayDays": 3, "shortByDays": 3, "blockerId": 31 } ] },
    { "key": "blocking",    "count": 3, "items": [ { "taskId": 31, "downstream": 4 } ] },
    { "key": "overdue",     "count": 1, "items": [ { "taskId": 12, "overdueDays": 5 } ] },
    { "key": "due-soon",    "count": 4, "items": [ { "taskId": 18, "dueInDays": 2 } ] },
    { "key": "stale",       "count": 2, "items": [ { "taskId": 22, "idleDays": 9, "lastActivityAt": 1764000000000 } ] },
    { "key": "unscheduled", "count": 6, "items": [ { "taskId": 51 } ] }
  ],
  "weeks": [ { "start": "2026-11-30", "end": "2026-12-06", "current": true } ],
  "workload": {
    "members": [
      {
        "user": { "id": 3, "username": "wang", "displayName": "王小明" },
        "weeks": [ { "count": 4, "hours": 18, "hoursKnown": 3, "busy": false, "taskIds": [12, 18, 22, 40] } ],
        "unscheduled": { "count": 2, "taskIds": [51, 52] }
      }
    ],
    "unassigned": { "weeks": [ /* 同上 */ ], "unscheduled": { "count": 1, "taskIds": [60] } }
  },
  "tasks": [
    { "id": 12, "title": "…", "statusId": 2, "assigneeId": 3, "projectId": 1,
      "startDate": "2026-11-20", "dueDate": "2026-11-26", "estimateHours": 8, "progress": 50,
      "isBlocked": false, "scheduleConflict": false, "delayDays": null, "projectedEnd": null }
  ]
}
```

- `attention` 固定六項、固定順序（如上）。`count` 是全部符合的數量；`items` 最多 20 筆。
- `tasks` 只含被 `attention[].items` 或 `workload` 引用到的任務，前端轉成 Map。
- zod schema 放 `src/shared/insights.ts`。

**`attention` 各類的排序（排的是任務，不是人）：**

| key | 排序 |
| --- | --- |
| `conflict` | `delayDays` 大 → 小（`null` 排後），再依 id |
| `blocking` | `downstream` 大 → 小，再依到期日近 → 遠（無到期日排後） |
| `overdue` | 到期日舊 → 新 |
| `due-soon` | 到期日近 → 遠 |
| `stale` | `idleDays` 大 → 小 |
| `unscheduled` | `updated_at` 新 → 舊 |

判定一律呼叫 `task_focus.matches_focus`，不要另寫一份。

**負載計算（D 部分）：**

- 週：週一至週日，以 `config.TZ` 計，從本週起連續 N 週（可重用 `_overview_compute.week_of` 的寫法）。
- 列入的成員：`is_active = 1` 且 `in_overview = 1`（與總覽相同）。指派給其他帳號（停用、不列入統計）的任務不出現在任何一列，也不算進「未指派」。
- 列入的任務：未刪除、類別 ≠ done。
- 沒有任何日期的任務 → 只算進該成員的 `unscheduled`。
- 有日期的任務：
  - 原始區間 `[s, e]`：`s = start_date ?? due_date`，`e = due_date ?? start_date`。
  - **有效區間** `[s', e'] = [max(s, 今天), max(e, 今天)]`。整段都在過去（已逾期未完成）時就是 `[今天, 今天]`，也就是算在本週。
  - 任務計入某週 ⇔ 有效區間與該週有重疊。同一任務可跨多週，每週各算 1 件。
  - 剩餘工時 `r = estimate_hours × (100 − progress) / 100`（沒填估時就不算工時）。
  - 該週工時 = `r × (有效區間落在該週的天數 ÷ 有效區間總天數)`，以日曆天計（與甘特圖、延遲推算一致）。
- 每格：`count`、`hours`（四捨五入到小數 1 位）、`hoursKnown`（該格有填估時的件數）、`taskIds`（依到期日近 → 遠）。
- `busy = count ≥ 6 或（hoursKnown > 0 且 hours ≥ 40）`。常數 `BUSY_TASKS = 6`、`BUSY_HOURS = 40` 放在 `insights_compute.py`。
- 成員順序：後端依使用者 id；前端用 `Intl.Collator('zh-Hant')` 依顯示名稱排（比照 `overview/sortMembers.ts`）。**不依負載排序。**

用剩餘工時而不是完整估時，是刻意避開 ClickUp 被回報的問題（做到一半的任務仍以完整估時佔滿容量）。

#### C3. 版面（≥ 1280px）

```
 團隊排程                                                      更新於 剛剛
 ┌ 需要留意 ────────────────────────────────────────────────────────────────────┐
 │ ┌──────────────────┐ ┌─────────────────────────────────────────────────────┐ │
 │ │ 時程衝突       2 │ │ 時程衝突（2）                        在清單開啟 →   │ │
 │ │ 關鍵前置任務   3 │ │ ● API 串接      (李) 12/08–12/12  預計延後 3 天     │ │
 │ │ 逾期           1 │ │    等待「設計登入頁」（預計 12/10 完成）            │ │
 │ │ 7 天內到期     4 │ │ ● 整合測試      (王) 12/15        預計延後 1 天     │ │
 │ │ 一陣子沒更新   2 │ │                                                     │ │
 │ │ 尚未排程       6 │ │                                                     │ │
 │ └──────────────────┘ └─────────────────────────────────────────────────────┘ │
 └──────────────────────────────────────────────────────────────────────────────┘
 ┌ 每週負載 ─────────────── 大約的數字，方便安排；有填預估工時才顯示小時 ──────────┐
 │            本週        12/7–12/13  12/14–12/20  12/21–12/27  …      未排程    │
 │ (王) 王小明  4 件       3 件        1 件         —                    2       │
 │             約 18h     約 12h                                                 │
 │ (李) 李大華  6 件 偏滿  2 件        2 件         1 件                  0       │
 │ ○ 未指派     1 件       —           —            —                    1       │
 ├──────────────────────────────────────────────────────────────────────────────┤
 │ 王小明 · 本週（11/30–12/6）· 4 件 · 約 18 小時（3 件有填估時）                │
 │ ● 設計登入頁   11/24–12/02   剩約 6h      ● 校正儀器  12/03–12/05  剩約 8h    │
 │ 在甘特圖查看 →    在清單查看 →                                                │
 └──────────────────────────────────────────────────────────────────────────────┘
```

**需要留意（C 部分）**

- 左側六列是分段選單（`role="tablist"`，垂直；`↑` `↓` 切換）。每列：標籤 + 數量。數量為 0 的列用 `--color-text-tertiary`，仍可選。
- 預設選第一個數量 > 0 的類別；六類都是 0 時整塊改為一行 success 提示「目前沒有需要留意的項目」。
- 右側清單每列：狀態色點、標題（點擊 `openTask(id)`）、負責人 `Avatar sm`、日期、原因文字。原因文字：

  | 類別 | 原因文字 |
  | --- | --- |
  | 時程衝突 | 「預計延後 N 天」；第二行「等待「A」（預計 12/10 完成）」 |
  | 關鍵前置任務 | 「完成後，有 N 個任務可以往下進行」 |
  | 逾期 | 「逾期 N 天」（顏色依日期工具 agent 的逾期規則） |
  | 7 天內到期 | 「今天到期」/「N 天後到期」 |
  | 一陣子沒更新 | 「N 天沒有更新」+ 既有的 `<UpdatedAt>` |
  | 尚未排程 | 「還沒有開始日與到期日」 |

- 超過 20 筆：清單底部「另有 N 筆，在清單開啟查看」。
- 右上「在清單開啟 →」：`<Link to={`/tasks/list?focus=${key}`}>`。
- 顏色：類別標籤與數字一律中性色；只有「時程衝突」的原因文字用 `--color-warning-text`、逾期用逾期色。不用紅底、不用大面積警示色。
- 語氣：不出現人的排名、不寫「落後」「拖延」。這裡列的是任務。

**每週負載（D 部分）**

- `<table>`，第一欄成員（`Avatar sm` + 名稱，連到 `/tasks/list?assignee=<id>`），接著每週一欄，最後一欄「未排程」。「未指派」固定最後一列（連到 `/tasks/list?assignee=none`）。
- 欄標題：本週寫「本週」，其餘寫「12/7–12/13」；`<th>` 的 `title` 寫完整日期。
- 每格是一顆按鈕（`aria-pressed`），內容：
  - `count = 0`：「—」，不可按。
  - 其餘：「N 件」；`hoursKnown > 0` 時第二行小字「約 Nh」（整數），Tooltip「N 件中有 M 件填了預估工時」。
  - `busy`：加一個中性小標「偏滿」（`--color-text-secondary` 字、`--color-surface-active` 底），Tooltip「這週同時有 N 件任務，可以看看是否需要調整」。
- 底色深淺（輔助，數字永遠以文字呈現）：1–2 件、3–5 件、6 件以上三級，用 `color-mix(in srgb, var(--color-accent) 8% / 16% / 26%, var(--color-surface))`。**不用紅色、橘色、琥珀色**（`product-principles.md`）。門檻是固定值，不是和別人比。
- 點一格 → 表格下方展開明細列（同時只開一格，再點一次收合）：
  - 標題列：「王小明 · 本週（11/30–12/6）· 4 件 · 約 18 小時（3 件有填估時）」
  - 任務列：狀態色點、標題（`openTask`）、日期區間、有估時者「剩約 Nh」、`isBlocked` 時沿用既有的 `DependencyBadge`。
  - 連結：「在甘特圖查看 →」`/tasks/gantt?assignee=<id>&group=assignee`；「在清單查看 →」`/tasks/list?assignee=<id>`。未指派列用 `assignee=none`。
- 點「未排程」欄的數字 → 同一個明細列，列出該成員未排程的任務，連結為 `/tasks/gantt?assignee=<id>`（未排程區在甘特圖下方）。
- 說明文字（標題列右側，`--text-xs` text-tertiary）：「大約的數字，方便安排；有填預估工時才顯示小時」。

**頁面狀態**

- 載入中：兩塊各自 Skeleton。錯誤：`ErrorState` + 重試。
- 沒有任何任務：`EmptyState`「還沒有任務」。
- 沒有列入統計的成員：負載區顯示「還沒有列入統計的成員，可在成員管理開啟『列入總覽統計』」（與總覽同一句）。

**響應式**

| 寬度 | 版面 |
| --- | --- |
| ≥ 1280px | 如線框 |
| 1024–1279px | 需要留意的左欄縮為 180px |
| 768–1023px | 需要留意改上下排列（六類變成一排可換行的按鈕）；負載表在自身容器內水平捲動，第一欄 sticky |
| < 768px | 不在支援範圍，但不可產生整頁水平捲軸 |

#### C4. 前端檔案

```
src/shared/insights.ts                  zod schema 與型別
src/web/features/insights/
  InsightsPage.tsx                      頁面
  AttentionPanel.tsx                    需要留意
  WorkloadTable.tsx                     每週負載 + 明細列
  api.ts                                useInsights(weeks)：queryKey ['insights', weeks]，refetchInterval: listPollInterval
  model.ts + model.test.ts              純函式：成員排序、底色級距、原因文字、連結路徑
  insights.css                          class 前綴 ins-
```

`src/web/lib/sync.ts`：把 `['insights']` 加進 `TASK_DEPENDENT`，以及 `user` 與 `task_comment` 的清單（留言會影響「一陣子沒更新」）。

#### C5. 導頁規則（子路徑部署）

正式環境掛在 `/easytasks/`，本機看不到這類錯誤（HANDOFF §11 第 4a 項）。

- 一律用 React Router 的 `<Link to="/tasks/list?...">`，或 `navigateTo('/tasks/list?...')`。傳入的是**路由路徑**，不含 `BASE_PATH`。
- 不用 `window.location`、不用 `<a href>` 接站內路徑、不用 `withBase()` 的結果去導頁。
- 開任務一律 `openTask(id)`。
- 連結路徑由 `model.ts` 的純函式產生（`focusLink(key)`、`memberListLink(id)`、`memberGanttLink(id)`），單元測試斷言都以 `/tasks/` 開頭。
- 交付前用 `BASE_PATH=/easytasks` 建置一次（`.env` 設 `BASE_PATH=/easytasks` 後 `npm run build`，再 `python main.py`），實際點過 4.6 節標示「子路徑」的項目。

#### C6. 文件

- 新增 `docs/design/insights.md`（本節內容整理成介面規格）。
- `docs/HANDOFF.md`：功能表加一列、功能對應表加一列、文件索引。
- `docs/permissions.md`：矩陣與端點對照。
- `docs/product-principles.md`：加一段「團隊排程」沿用相同原則（負載用中性色、不排名、列的是任務不是人）。

### 4.5 測試

**pytest**

- `test_dependency_calc.py`（或既有對應檔）：`scheduleConflict` 的四種日期組合（有起訖、只有到期、只有開始、都沒有）、前置未排程為 `False`、前置完成後解除；`edge_states` 的 `ok` / `conflict` / `unknown` 與 `shortByDays`；`downstream_counts` 的菱形圖（A→B、A→C、B→D、C→D，A 的下游是 3 不是 4）。
- `test_task_focus.py`：六種條件各自的邊界（到期日 = 今天不算逾期、算 7 天內到期；今天 + 6 算、今天 + 7 不算；停滯剛好 7 天算；等待中的任務不算停滯；留言會重置停滯；已完成與軟刪除一律不算）。
- `test_tasks.py`：`GET /api/tasks?focus=…` 六種值、與 `assignee` 併用、不合法的值回 400。
- `test_dependencies.py`：`GET /api/tasks/dependency-edges` 只含有效邊、不被 `/{id}` 攔截。
- `test_insights.py`：純函式 `compute_insights`——跨兩週的任務各週計 1 件、工時依天數比例分配且總和等於剩餘工時、逾期未完成算在本週、`progress = 50` 時工時減半、沒填估時 `hoursKnown = 0`、`busy` 的兩種觸發、不列入統計與停用的成員不出現、未排程只進 `unscheduled`；`attention` 的 `count` 與 `GET /api/tasks?focus=` 的筆數逐類相等；沒有 `insights.view` 回 403。
- 權限名稱表兩邊一致的既有測試要通過。

**vitest**

- `gantt/depLines.test.ts`：一般路徑、重疊時的繞行路徑、另一端不在畫面時進 `hidden`、`unknown` 不畫、衝突排在後面。
- `lib/filters.test.ts`：`focus` 的解析、寫回、清除、不合法值。
- `insights/model.test.ts`：成員排序不受負載影響、底色級距、連結路徑以 `/tasks/` 開頭。

**E2E**（新檔，比照 `delay-link.spec.ts`：`useDataHygiene()`、標題帶時間戳前綴、用 API 建資料、`retries: 0`）

`tests/e2e/gantt-deps.spec.ts`

1. 建 A（今天 +1 ～ +5）與 B（今天 +3 ～ +6），B 等待 A。開 `/tasks/gantt?q=<前綴>`：出現一條依賴線且帶衝突樣式；B 的長條有等待中標示；滑到 B 的長條，提示含「預計延後」與 A 的標題。
2. 把 B 改到 A 之後（API PATCH 開始日 = 今天 +6）：重新整理後線仍在但不是衝突樣式，B 仍有等待中標示、沒有「預計延後」。
3. 關掉「顯示依賴」：線與標示都消失；重新整理後仍是關閉；再打開後恢復。
4. 把 A 設為完成：線消失，B 不再有等待中標示。
5. 收合 A 所在的群組（依負責人分組，A、B 指派給不同人）：線不畫，B 仍有標示。
6. 總覽頁的精簡甘特圖沒有依賴線。
7. 拖曳長條改日期、未排程拖曳排程的既有 spec（`gantt-overview`、`gantt-schedule-drag`）仍全綠。

`tests/e2e/insights.spec.ts`

1. `manager` 登入，側邊欄有「團隊排程」，進入後看到「需要留意」與「每週負載」。
2. 用 API 建：一筆逾期、一筆 3 天後到期、一筆未排程、一組衝突的依賴（同上面的 A、B）。頁面上「逾期」「7 天內到期」「尚未排程」「時程衝突」「關鍵前置任務」的數量都 ≥ 1（共用資料庫，不斷言絕對值）。
3. 選「時程衝突」→ 清單出現 B，原因含「預計延後」；點標題 → 任務抽屜開啟（網址有 `?task=`），關閉後回到原頁。
4. **數字一致**：對每一類，讀頁面上的數量，再以 API `GET /api/tasks?focus=<key>` 取筆數，兩者相等。
5. 點「在清單開啟 →」→ 網址為 `/tasks/list?focus=conflict`，FilterBar 的「只看」顯示「時程衝突」，清單出現 B、不出現未涉及依賴的任務；切到看板與甘特圖分頁，`focus` 仍在網址上。把「只看」改回「不限」→ `focus` 從網址消失。
6. 負載：建一筆指派給 `member`、本週內、估時 8、進度 50 的任務。`member` 那一列的本週格含「件」與「約」；點開明細看到該任務與「剩約 4h」；點「在甘特圖查看 →」→ 網址含 `/tasks/gantt` 與 `assignee=`。
7. 總覽頁「逾期 查看 →」→ 網址為 `/tasks/list?focus=overdue`。
8. 權限：`admin` 在權限設定取消成員的 `insights.view` → `member` 的側邊欄沒有「團隊排程」，`GET /api/insights` 回 403；**結尾還原權限**（比照 `delay-link.spec.ts`）。
9. 即時更新：開著「團隊排程」，另一個 context 用 API 新增一筆逾期任務 → 不重新整理，「逾期」數量加 1。

**子路徑手動驗收**（E2E 沒有子路徑組合，必須手動，見 C5）

- [ ] 「在清單開啟 →」「在甘特圖查看 →」「在清單查看 →」、成員名稱連結、總覽「查看 →」：網址都是 `/easytasks/tasks/…`，沒有 `/easytasks/easytasks/`。
- [ ] 在「團隊排程」點任務標題開抽屜、關抽屜，網址正確。
- [ ] 在甘特圖切換「顯示依賴」不影響網址。

**交付條件**：PowerShell 下 `npm run check` 與 `npm run test:e2e` 全綠（不得靠重試）。

### 4.6 部署

沒有 migration、沒有新環境變數。合併到 `main` 後，152 上跑 `deploy\windows\update_easytasks.bat`（只 `git pull` 加重啟不會換前端）。回報完成前先確認線上載入的 js 是新版本。

---

## 5. 第二期以後的候選

依建議順序：

1. **一鍵順延後續任務。** 在衝突的任務上提供「依前置任務順延」，先顯示會改哪些任務、各移幾天，確認後才寫入，可用既有的復原機制還原。不做自動平移。
2. **提醒與每週摘要。** 到期前提醒、停滯提醒、每週一則「需要留意」摘要。需要先有站內通知（收件匣）；建在自動化規則上，不另起一套。
3. **保存的視圖。** 把目前的篩選（含 `focus`、分組、刻度）存成個人或共用視圖。需要 migration。
4. **每人每週容量與不在的日子。** 有了容量才能把「偏滿」從固定門檻改成個人化。需要 migration 與設定畫面。
5. **清單與看板的衝突標示。** 目前只有「等待中 · 預計延後」；可加上 `scheduleConflict` 的專屬標示與「只看」的快捷。
6. **甘特圖互動式依賴。** 從長條端點拖曳建立依賴、點線檢視或移除、收合群組時把線接到群組列。
7. **甘特圖強調最長延遲路徑。** 延遲鏈頁已有 `criticalPath`，可在甘特圖加一個開關。
8. **「該開始而未開始」。** 開始日已過但仍是待辦的任務，加為第七類。
9. **專案健康度與定期更新。** 專案層級的「順利 / 有風險 / 落後」加一段文字，比照 Linear 的週期提醒。
10. **負載表直接改派。** 把任務從一格拖到另一人或另一週。
11. **工作日曆。** 延後推算與負載分配跳過週末與假日。
12. **Slack 或 Email 整合。** 視實驗室實際使用的工具而定。

---

## 6. 需要使用者決定的事（都有預設，不擋開工）

1. **「團隊排程」誰看得到？** 預設全員可看（`insights.view` 預設 `user`）。理由：所有底層資料本來就全員可讀；只有管理者看得到「誰的任務一陣子沒更新」反而更像監控。若要只給管理者，把 `CAPABILITIES["insights.view"]` 改成 `"manager"` 即可，root 也能在權限設定頁隨時調整。
2. **負載「偏滿」能不能用琥珀色？** 預設不行，用中性色加文字。現行產品原則明訂不用紅 / 橘標示個人工作量。若希望更醒目，需要先改 `product-principles.md`。
3. **門檻值。** 停滯 7 天、7 天內到期、偏滿 = 6 件或 40 小時。都是後端常數，改一個數字即可。
4. **同日交接算不算衝突？** 既有規則是「後續任務最早在前置任務到期日的隔天開始」，所以 A 12/10 到期、B 12/10 開始會算差 1 天。本規格沿用（改了會連帶改變延遲鏈頁的所有推算）。Asana 的使用者對同樣的行為有抱怨；若實驗室習慣同日交接，需要另開一項調整推算規則。
5. **是否要系統自動順延？** 預設不要，第二期做「一鍵順延（先預覽）」。
6. **實驗室用不用 Slack？** 決定第二期的摘要走站內還是 Slack。

---

## 7. 研究的限制

- **ClickUp 說明中心與 monday.com 支援中心擋掉了直接抓取（HTTP 403）。** 這兩家的內容來自搜尋引擎回傳的官方頁面摘要，沒有逐字讀到原文；細節（例如 ClickUp 負載超過容量時確切的顯示方式）以官方頁面為準。
- **Asana 說明中心的頁面抓回來只有導覽列，沒有內文。** Asana 的內容同樣來自搜尋摘要與官方部落格、社群論壇。
- 直接讀到原文的：Notion 說明中心三頁、Linear 文件兩頁、Atlassian 支援文件一頁。
- **Reddit 沒有取得任何討論串。** 口碑一節來自 G2 / Capterra / Trustpilot / TrustRadius 的搜尋摘要與官方社群論壇；G2 的標籤計數未另外驗證，且部分評論來源是競品的行銷文章（已在文中標明或捨去）。
- Slack 的 recap 方案限制、To-dos 改名來自 Slack 說明中心的搜尋摘要。
- 「2025–2026 版本」：多數官方頁面沒有標示版本日期；Linear 的資料含 2024-08 的更新紀錄，Capterra / G2 頁面標示為 2026。
- 另外三個 worktree 還沒有任何提交，「共存」一節是依它們的任務名稱推測會動到的檔案，不是看過它們的變更。

---

## 8. 參考來源（查閱日期皆為 2026-12-01）

**直接讀到原文**

- Notion — Sub-items & dependencies：https://www.notion.com/help/tasks-and-dependencies
- Notion — Dashboards view：https://www.notion.com/help/dashboards
- Notion — Timeline view：https://www.notion.com/help/timelines
- Linear — Initiative and project updates：https://linear.app/docs/initiative-and-project-updates
- Linear — Project dependencies：https://linear.app/docs/project-dependencies
- Atlassian — Change how your plan timeline displays dependencies：https://support.atlassian.com/jira-software-cloud/docs/change-how-advanced-roadmaps-displays-dependencies

**官方頁面，經搜尋摘要取得（未讀到原文）**

- ClickUp — Set capacity limits in Workload view：https://help.clickup.com/hc/en-us/articles/30799771936279-Set-capacity-limits-in-Workload-view
- ClickUp — Measure availability or capacity in Workload view：https://help.clickup.com/hc/en-us/articles/30799838221335-Measure-availability-or-capacity-in-Workload-view
- ClickUp — Box view overview（Team view）：https://help.clickup.com/hc/en-us/articles/6310063253911-Box-view-overview
- ClickUp — Rescheduling dependencies：https://help.clickup.com/hc/en-us/articles/6304547785367-Reschedule-Dependencies
- ClickUp — Critical Path and Slack Time：https://help.clickup.com/hc/en-us/articles/6310440099479-Critical-Path-Slack-Time
- ClickUp — How to use Gantt charts for project planning：https://help.clickup.com/hc/en-us/articles/40982447293207-How-to-use-Gantt-charts-for-project-planning
- ClickUp — Drill-down view for Dashboard cards：https://help.clickup.com/hc/en-us/articles/14995002699927-Chart-drill-down-view
- ClickUp — Intro to Me Mode and the assignee sidebar：https://help.clickup.com/hc/en-us/articles/6308948062871-People-sidebar-and-Me-Mode-overview
- ClickUp 回饋區 — Dynamic Workload Calculation based on "Time Remaining"：https://feedback.clickup.com/feature-requests/p/dynamic-workload-calculation-based-on-time-remaining-net-effort
- ClickUp 部落格 — How ClickUp uses Workload Views：https://clickup.com/blog/clickup-workload-views-team-capacity/
- monday.com — The Workload Widget：https://support.monday.com/hc/en-us/articles/360010699760-The-Workload-View
- monday.com — Resource management with Workload：https://support.monday.com/hc/en-us/articles/360010166559-Resource-management-with-Workload
- monday.com — The Dashboards：https://support.monday.com/hc/en-us/articles/360002187819
- monday.com — Filters on your Dashboard：https://support.monday.com/hc/en-us/articles/26236621618578-Filters-on-your-Dashboard
- monday.com — 依賴欄（Flexible / Strict / No action）：https://support.monday.com/hc/en-us/articles/360007402599
- monday.com — Alerts and Reminders with Automations：https://support.monday.com/hc/en-us/articles/360000227739-Alerts-and-Reminders-with-Automations
- monday.com — Deadline Mode：https://support.monday.com/hc/en-us/articles/360002646059-Deadline-Mode
- monday.com 社群 — Workload calculation：https://community.monday.com/t/workload-calculation/115961
- monday.com 社群 — Dependencies - Disable new behavior (Strict/Flexible)：https://community.monday.com/t/dependencies-disable-new-behavior-strict-flexible/47696
- monday.com 社群 — New dependency column issues and feedback：https://community.monday.com/t/new-monday-com-dependency-column-issues-and-feedback/84324
- monday.com 社群 — What happens when a task is over due?：https://community.monday.com/t/what-happens-when-a-task-is-over-due/31534/2
- Notion — Views, filters, sorts & groups：https://notion.com/help/views-filters-and-sorts
- Asana — Managing tasks and dependencies with timeline：https://help.asana.com/s/article/managing-tasks-and-dependencies-with-timeline
- Asana — Auto-shifting dates for dependent tasks：https://help.asana.com/s/article/auto-shifting-dates-for-dependent-tasks
- Asana — Project progress and status updates：https://help.asana.com/s/article/project-progress-and-status-updates
- Asana — Portfolio progress and reporting：https://help.asana.com/s/article/portfolio-progress-and-reporting
- Asana — Workload 功能頁：https://asana.com/features/resource-management/workload
- Asana — Now available: Workload with effort and capacity：https://asana.com/inside-asana/workload-effort
- Asana 論壇 — Dependencies Red line on same day：https://forum.asana.com/t/dependencies-red-line-on-same-day/62730
- Linear — Issue relations：https://linear.app/docs/issue-relations
- Linear — Changelog 2024-08-08 Project dependencies：https://linear.app/changelog/2024-08-08-project-dependencies
- Linear — Custom Views：https://linear.app/docs/custom-views
- Atlassian — What are dependencies on the timeline?：https://support.atlassian.com/jira-software-cloud/docs/manage-dependencies-between-epics-on-the-timeline/
- Atlassian — "Number of Days in Column" 設定：https://support.atlassian.com/jira/kb/option-for-admins-to-enable-disable-number-of-days-in-column-feature-in-scrum-boards-and-kanban-boards/
- Atlassian 社群 — How to make "Days in column" more obvious?：https://community.atlassian.com/t5/Jira-questions/How-to-make-quot-Days-in-column-quot-more-obvious-no-add-ons/qaq-p/1472758
- Atlassian — Save and share views in Jira：https://support.atlassian.com/jira-software-cloud/docs/save-and-share-views-from-your-list/
- Slack — Run daily standups or check-ins：https://slack.com/slack-tips/run-daily-standups-or-check-ins
- Slack — Automations: Schedule recurring messages in a channel：https://slack.com/slack-tips/simplify-recurring-progress-updates
- Slack — Guide to AI features in Slack（recap）：https://slack.com/help/articles/25076892548883-Guide-to-AI-features-in-Slack
- Slack — Later is now To-dos：https://slack.com/help/articles/55757634348435-Later-is-now-To-dos
- Slack — Set a reminder：https://slack.com/help/articles/208423427-Set-a-reminder

**使用者評論（搜尋摘要）**

- G2 — ClickUp reviews：https://www.g2.com/products/clickup/reviews
- Capterra — ClickUp reviews：https://www.capterra.com/p/158833/ClickUp/reviews/
- TrustRadius — ClickUp review（通知與觸發不直覺而改用其他工具）：https://www.trustradius.com/reviews/clickup-2024-09-19-08-16-15
- G2 — monday.com reviews：https://www.g2.com/products/monday-com/reviews
- Capterra — monday.com reviews：https://www.capterra.com/p/147657/monday-com/reviews/
- TrustRadius — monday.com review（2025-07）：https://www.trustradius.com/reviews/monday-com-2025-07-10-15-58-24
- G2 — Notion reviews：https://www.g2.com/products/notion/reviews
- Capterra — Notion reviews：https://www.capterra.com/p/186596/Notion/reviews/
