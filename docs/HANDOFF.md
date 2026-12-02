# 交接總覽

TasksSheets 是給實驗室內部用的多人任務 / 專案管理網站。本文是接手時的第一份讀物：現況、程式地圖、如何跑、如何擴充、已知問題與待決策。**要把本機資料搬到 server，請直接看 [MOVE-TO-SERVER.md](MOVE-TO-SERVER.md)。**

## 目錄

- [1. 專案現況與功能清單](#1-專案現況與功能清單)
- [2. 技術架構與目錄地圖](#2-技術架構與目錄地圖)
- [3. 如何啟動](#3-如何啟動)
- [4. 環境變數重點](#4-環境變數重點)
- [5. 帳號與權限](#5-帳號與權限)
- [6. 資料與備份概念](#6-資料與備份概念)
- [7. 多人使用與限制](#7-多人使用與限制)
- [8. 同步、匯入匯出：何時用哪個](#8-同步匯入匯出何時用哪個)
- [9. 安全注意事項](#9-安全注意事項)
- [10. 測試如何跑](#10-測試如何跑)
- [11. 已知問題與限制](#11-已知問題與限制)
- [12. 待使用者決策](#12-待使用者決策)
- [13. 如何擴充](#13-如何擴充)
- [14. 開發流程紀錄](#14-開發流程紀錄)
- [15. 文件索引](#15-文件索引)

## 1. 專案現況與功能清單

**2026-12-01 現況。**正式環境是實驗室 152 server（Windows + nginx + NSSM，網址 `https://140.112.180.152/easytasks/`），跑的是 `main`（`15af578`）。部署、更新與排錯全部看 [DEPLOY-152.md](DEPLOY-152.md)；152 整台機器（Gitea、pyDMS、nginx、EasyTasksSheet）的交接書是 artifact「152 Server 交接書」（`artifacts/152-handoff.html` 為本機鏡像）。

- **更新 152 一定要跑 `deploy\windows\update_easytasks.bat`。**只 `git pull` 加重啟服務不會換掉前端（前端是建置產物 `dist\web`）。2026-12-01 就因此以為修正沒生效。
- **分支：**修正直接 commit 到 `main` 再 push，152 從 `main` 拉。遠端只剩 `claude/pensive-ritchie-la0hex`（2.0 改版，尚未合併，見[第 12 節](#12-待使用者決策)第 8 項）；`claude/bold-gates-83jv6n` 內容已全部在 `main`，2026-12-01 刪除。
- **站內通知中心（2026-12-02）**：右上角鈴鐺＋未讀數，**不需要任何外部帳號**，被指派 / 被 @ / 相關任務新留言 / 今天到期或逾期都會出現；每人在個人設定逐項選「站內 / Email」；分頁開著時可跳瀏覽器桌面通知（[design/notifications.md](design/notifications.md) §15）。Email / 頻道 webhook 保留，有帳號時再啟用。
- **通知串聯上線前**先在 152 跑 `Test-NetConnection smtp.gmail.com -Port 587`（見 [DEPLOY-152.md](DEPLOY-152.md)「開啟 Email / 聊天頻道通知」）；寄信帳號、要用哪個聊天工具、要不要附留言內文仍待使用者決定（[第 12 節](#12-待使用者決策)第 9 項）。

後端為 Python（FastAPI + uvicorn + SQLite），前端為 React + Vite。測試數量以 `npm run check` 實跑結果為準（見[第 10 節](#10-測試如何跑)）。

| 頁面（路由）                          | 功能                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 導覽與首頁（2026-12-02 介面大更新第 5 期） | 側欄分「我的 / 團隊 / 工具 / 管理」四區（管理區預設收起、依權限顯示）；登入後與 `/` 落在「我的工作」，管理者以上可在個人設定把首頁改成「團隊近況」（只記在該瀏覽器）；舊網址自動轉到新位置。規格與**新舊網址對照表**見 [design/ui-b-p5.md](design/ui-b-p5.md) |
| 團隊近況 `/team`（頁籤「總覽」，原 `/`） | 每位成員的進行中任務卡、近三週完成 / 處理件數；語氣中性、不排名（[product-principles.md](product-principles.md)）；沒有進行中任務的成員以中性色標「可以接新任務」、排在進行中之後，加入未滿 7 天的另列「剛加入」（[design/ui-b-p5.md §3](design/ui-b-p5.md)）；「工程問題」區塊（未結案數 + 最近更新 5 筆，點一筆開到 `/eng?issue=<id>`，[design/gantt-overview.md §B6](design/gantt-overview.md)） |
| 任務 `/tasks/list` `kanban` `gantt` `calendar` | 清單（就地編輯、快速新增、自訂欄位、拖曳列換群組 / 排序；標題旁徽章放不下時收成「+N」）、看板（拖曳改狀態與排序）、甘特圖；可直接管理狀態與專案。詳情抽屜：相關任務（`task_relations`，0013）與複製任務（`features/task_relations.py`，[design/task-list.md §13](design/task-list.md)）、待辦清單 checklist（`task_checklist_items` 0014，列表 / 看板顯示 ☑ 3/5 徽章，[design/task-list.md §16](design/task-list.md)）、下方討論區（討論串、@提及、未讀徽章）與描述鎖定（[task-discussion.md](design/task-discussion.md)）。抽屜版面（2026-12 減量）：屬性只留負責人 / 到期日 / 專案三列，其餘在「更多屬性」（收合時一行摘要）；描述與待辦清單緊接在後；依賴 / 相關任務 / 自動化 / 活動歷史收進「更多」，有內容的自動展開並顯示數量；沒有留言時討論區只有一列輸入框（[design/ui-b-p3.md](design/ui-b-p3.md)） |
| 延遲鏈 `/tasks/delay-link`（入口在甘特圖頁右上，不再是頂層檢視頁籤）          | 任務依賴（前置任務 → 等待中的任務，禁止循環）、看板琥珀色「等待中 · 預計延後 N 天」、整條依賴鏈與最長延遲路徑（[design/delay-link.md](design/delay-link.md)） |
| 甘特圖依賴 / 任務「只看」             | 甘特圖畫依賴箭頭、等待中與時程衝突標示（琥珀色、提示寫出兩個日期與差幾天），右上「顯示依賴」開關記住選擇；任務區 FilterBar「只看」條件（網址 `focus`：時程衝突 / 關鍵前置任務 / 逾期 / 7 天內到期 / 一陣子沒更新 / 尚未排程），清單 / 看板 / 甘特圖共用；總覽「逾期 查看 →」帶 `focus=overdue`（[design/admin-oversight.md](design/admin-oversight.md)） |
| 團隊近況 `/team/schedule`（頁籤「團隊排程」，舊網址 `/insights` 會轉過來）                  | 「需要留意」六類任務（數字與「只看」筆數一致、可在清單開啟）＋每人每週負載表（件數、剩餘工時、中性色「偏滿」、點格看明細）；`insights.view`（預設全員）；不發通知、不自動改日期（[design/admin-oversight.md](design/admin-oversight.md)） |
| 甘特圖拖曳排程 `/tasks/gantt`         | 未排程任務拖到時間軸即排程（預設天數依預估工時、拖到別人的列同時改指派、鍵盤拖曳、可復原；純前端，沿用 `PATCH /api/tasks/:id`；規格見 [design/gantt-overview.md §A7](design/gantt-overview.md)） |
| 任務月曆 `/tasks/calendar`            | 任務第四個檢視：月 / 週、週一起始、跨日色條（跨週切段、堆疊、「+N 更多」展開）、顏色依專案 / 狀態、逾期與今天到期沿用 DueDate 語意；拖整條平移、拖兩端改開始日 / 到期日、未排程側欄拖入設定到期日（樂觀更新、失敗還原、可復原、即時同步）；`D` 改日期、`Alt+方向鍵` 移動；共用 FilterBar 與「只看」（[design/task-calendar.md](design/task-calendar.md)，純前端） |
| 回報箱 `/feedback`                    | 原「問題回饋」：成員丟問題回報 / 建議，管理者「轉成任務」（同一 transaction 建任務、寫稽核、回報標記已轉任務並互相連結，可復原）或標記已解決；成員只能改自己的回報（`feedback.manage`）；舊排程日保留顯示「原排程」；月曆已移到任務月曆（[design/report-box.md](design/report-box.md)，0026） |
| 我的工作 `/me`（原個人清單；預設首頁）          | 一行摘要（今天幾件、逾期幾件、幾件在等前置任務）；指派給我的任務與個人待辦依時間分組（逾期 / 今天 / 本週 / 之後 / 沒有日期）；列上完成圈一次點擊完成（可復原）、狀態徽章可直接改、「等待中」標示；右欄「等我回覆」「我標記的」；個人待辦卡片（原自由待辦，含延後 / 取消等小狀態，畫面上註明其他成員看得到、不能修改）；`?user=<id>` 唯讀看其他成員；「產生匯報報告」（`personal_report.py`、0020）。規格見 [design/ui-b-p2.md](design/ui-b-p2.md)、[design/personal.md](design/personal.md) |
| 個人設定 `/settings`                  | 改顯示名稱、帳號、密碼（改密碼後其他裝置登出）；「通知方式」：每類事件分別勾站內 / Email、每日提醒時間、桌面通知（本瀏覽器）、Email 與即時 / 每日摘要 / 關閉、寄測試信（[design/notifications.md](design/notifications.md)） |
| 通知中心（頂欄鈴鐺＋側欄「通知」頁 `/inbox`）                  | 未讀數、通知清單（全部 / 未讀、全部標為已讀、載入更多），點一則開啟任務抽屜並標為已讀；SSE 即時更新（只送給收件人本人）；每日到期 / 逾期提醒；已讀 90 天、未讀 365 天後清除（[design/notifications.md](design/notifications.md) §15，0025） |
| 工程追蹤 `/eng`                       | 問題（含附件圖片 / 影片 / 檔案、連結預覽、選配 GitHub 連動）、工作樹（worktree）紀錄、自訂狀態、掃描本機專案、貼上 `git worktree list` 快速登記、回收區；工作樹分頁「每人一份」（`?user=<id|all>` 檢視切換，唯讀他人，負責人預設自己，見 [design/eng-tracking.md §15](design/eng-tracking.md)）；worktree 所屬專案（依 repo 自動對應 / 手動指定、依專案篩選，§16，0024）；中文路徑亂碼的偵測與以正確路徑覆蓋（§2.1，`worktree_path.py`） |
| 成員管理 `/admin/users`               | 新增 / 停用 / 重設密碼 / 角色 / 解鎖（`members.manage`）                                                             |
| 資料管理 `/admin/data`                | JSON 匯出 / 匯入（預覽、衝突策略）、完整 .db 備份下載（root）                                                        |
| 資料同步 `/admin/data/sync`           | 多台電腦 sync-push 的來源金鑰與待確認衝突                                                                            |
| 權限設定 `/admin/permissions`         | root 調整管理者 / 成員各項權限，即時生效                                                                             |
| 自動化 `/automations`                 | 「某件事發生時自動做另一件事」：觸發（狀態改變 / 被指派 / 建立任務；**日期觸發**：到期前 N 天、已逾期、開始日到了，每天 08:00 背景排程檢查＋停機補跑、同一個到期日只觸發一次）→ 條件 → 動作（改狀態、改負責人、討論區系統訊息、通知成員、貼到頻道）。單一任務規則在詳情「自動化」區（一鍵「當其他任務完成時，自動完成本任務」）；全域規則預設全員可建（`automations.manage`），只能改自己建立的，管理全部需 `automations.manage_all`（管理者以上，另可「立即檢查」）；循環保護、執行紀錄、自動化標示（[design/automations.md](design/automations.md)，0021、0023） |
| 通知與串聯 `/admin/integrations`      | Email 通知（通用 SMTP，範例為專用 Gmail + 應用程式密碼）與聊天頻道 webhook（Discord、Slack、Teams Workflows、Google Chat、通用 JSON 簽章）：寄信設定與測試信、頻道與測試訊息、附上留言內文開關、今日用量、發送紀錄與重送；`integrations.manage`（受保護，只有 root）。被指派、被 @、相關任務有新留言時寄信（同任務 2 分鐘內合併、每人每小時 20 封 / 全站每天 300 封，超過轉每日摘要）；自動化動作「通知成員」「貼到頻道」；機密 AES-GCM 加密存 DB、webhook 有 SSRF 防護（[design/notifications.md](design/notifications.md)，0022） |
| 稽核紀錄 `/admin/audit`               | 重要改動的前後內容與一鍵還原（`audit.view` / `audit.revert`，含衝突保護）；任務詳情底部「活動歷史」（[audit-log.md](design/audit-log.md)） |
| 全站                                  | 即時同步（SSE）、在線感知（頂欄雲朵頭像）、站內通知鈴鐺、登入逾時與鎖定                                              |
| 全站外觀                              | 設計 token 與共用元件集中在 `src/web/styles`、`src/web/ui`；英數用隨站附帶的 Inter、中文用系統字型；2026-12 做過一輪視覺精修（[design/ui-polish.md](design/ui-polish.md)）。新頁面的卡片、輔助文字、捲軸等請照該文件第 8 節 |
| 全站日期選擇 / 到期日顏色             | 所有日期欄位共用 `ui/DatePicker`（可打「明天」「下週五」「+3」、快捷選項、週一起始月曆、鍵盤操作；開始 / 到期成對的欄位標出區間：兩端實心、中間連續色帶、滑鼠 / 鍵盤 / 打字即時預覽、上方「開始 → 結束 · N 天」摘要，甘特與稽核另有一次填兩端的快捷區間）；到期日在清單、看板、抽屜、個人清單、甘特、總覽統一標色：逾期＝overdue 色、今天到期＝warning 色、已完成不標（`ui/DueDate`、`lib/dates.ts`，[design/date-picker.md](design/date-picker.md)） |
| 命令面板 / 快捷鍵說明                 | `Ctrl+K`（頂欄「搜尋或跳到…」）：依標題或編號找任務（狀態、負責人、到期提示）、跳到任何看得到的頁面（清單取自 `shell/nav.ts`，依權限過濾）、「新增任務並指派給我」；`?` 顯示全站與各頁的快捷鍵說明表。純前端、不改資料表（[design/ui-b-p6.md](design/ui-b-p6.md)）。**新增或修改快捷鍵時同步更新 `features/command/helpModel.ts`** |
| 全站復原 / 重做                       | `Ctrl+Z` / `Ctrl+Shift+Z`（頂欄按鈕）：任務編輯 / 拖曳 / 新增 / 刪除（含月曆改日期）、個人待辦、回報新增與轉成任務；純記憶體（[design/undo.md](design/undo.md)） |
| 頂欄快速新增（`N`）                   | 預設指派給自己；看得懂寫在開頭或結尾的日期（明天、下週五、+3、12/5…，重用日期選擇器的解析）、`@人`、`#專案`，解析結果以標籤顯示在輸入框下方、可點 × 拿掉（解析出來的字留回標題；預設的「指派給 我」變未指派）；`@` / `#` 不唯一時給候選、不猜；專案預設＝頁面篩選 → 上次使用的專案 → 系統預設；輸入法組字中的 Enter 不送出。清單插入列與看板欄尾維持照群組 / 欄帶入；命令面板（Ctrl+K）的「新增任務」用同一套解析（`lib/quickParse.ts`、`features/tasks/QuickAdd.tsx`，[design/ui-b-p1.md](design/ui-b-p1.md)；介面大更新方向 B 第 1 期） |
| 載入速度 / 空畫面（2026-12-02 介面大更新第 7 期） | 首頁那一包只留登入、我的工作、通知、任務清單與外框，其餘 16 頁進入時才載入（`lib/lazyPage.tsx`；常用頁面閒置時背景預抓、管理頁不預抓）；程式檔抓不到時（網站剛更新、舊分頁）顯示「重新整理」而不是空白；清單 / 看板 / 月曆 / 甘特圖 / 團隊近況 / 回報箱 / 自動化 / 工程追蹤的空畫面有一句說明與主要按鈕（依權限）。改前改後的 bundle 數字、樣式順序的規則見 [design/ui-b-p7.md](design/ui-b-p7.md) |
| 手機外殼（寬度 < 768px；2026-12-02 介面大更新第 4 期） | 底部分頁列「我的 / 任務 / ＋ / 通知 / 更多」取代側欄與漢堡選單；「更多」從右側滑出其餘頁面（同一份導覽清單、依權限）、搜尋與個人設定；頂欄只留標題、鈴鐺、頭像；「＋」從底部滑出新增面板（重用快速新增的解析，預設指派給自己）；任務詳情全螢幕、左上「返回」、狀態是一排大按鈕；任務清單改卡片列（完成圈一次點擊完成、可復原）；任務區頁籤列右側的控制項收進「⋯」、篩選列收成一列；月曆上方「還有 N 件沒排日期」提醒與「排入日期」；鍵盤彈出時分頁列收起、底部的輸入框墊到鍵盤上方；點擊區 44px。768px 以上版面不變。另：討論區高度改成跟著留言多寡（上限仍是視窗的 42%，桌面也適用）。規格見 [design/ui-b-p4.md](design/ui-b-p4.md) |

## 2. 技術架構與目錄地圖

單一 Python 行程（uvicorn）同時提供 `/api/*` 與前端靜態檔（`dist/web`），資料在一個 SQLite 檔。Node 只用於建置前端與開發。

```text
main.py                  根目錄入口（python main.py [--prod] [--reload]）
requirements.txt         僅 -r server/requirements.txt（必須純 ASCII）
server/
  cli.py                 管理指令：user-add / backup / restore / export / import / sync-push / scan-worktrees / attachments-prune
  sync_client.py         sync-push 本機端
  e2e_setup.py           E2E 前建立專用 DB 與固定帳號
  migrations/            0000_init.sql … 0026_report_box.sql（共 27 個，下一個編號 0027），啟動時自動套用
  app/
    main.py / app.py     組裝 app、掛全部 router、middleware（CSRF、登入、寫入權限守門）
    config.py            唯一的環境變數來源（預設值、驗證）
    db.py                SQLite 連線（單一連線 + RLock）、migration、seed
    permissions.py       capability 預設矩陣、中文名稱、受保護項目、require()
    security.py / pwcheck.py   session、CSRF、登入限制、密碼檢查
    backup.py            備份 / 還原（VACUUM INTO、附件）
    data_transfer.py     JSON 匯出匯入核心（CLI 與網頁共用）
    sync_push.py / sync_hub.py   多電腦同步中央邏輯 / SSE 廣播中心
    presence.py          在線登錄（記憶體）
    attachments.py / link_preview.py / github.py / worktree_scan.py
    features/            每個功能一個檔案（見下表）
src/
  shared/                前端用的 zod schema 與型別（permissions.ts 名稱表須與後端一致）
  web/features/<功能>/   每個頁面一個資料夾（頁面元件、api.ts、model.ts + model.test.ts、css）
  web/shell/             外殼：AppShell、導覽（nav.ts 定義側欄四個區段）、Header、RequireAuth
  web/styles/            全站樣式：tokens.css（設計 token）、fonts.css（隨站附帶的 Inter）、components.css（共用元件）、shell.css、motion.css
  web/ui/                共用元件（Button、Input、Select、Dialog、Badge、DatePicker、DueDate…），外觀規格見 design/core-shell.md；日期輸入一律用 DateInput / DatePanel
  web/assets/fonts/      Inter 字型檔與 OFL 授權（只供英數使用，中文用系統字型）
  web/lib/               auth、sync（SSE）、permissions（useCan）、dates（純日期運算 / 解析 / 到期語意）、quickParse（快速新增的文字解析：開頭 / 結尾的日期、@人、#專案）、lazyPage（進入時才載入的頁面：骨架、載入失敗畫面、背景預抓）、quickAddFocus（空畫面的「新增任務」叫出頂欄快速新增）
deploy/                  Caddyfile、systemd、Dockerfile、docker-compose（皆未實測）
tests/e2e/               Playwright；tests/helpers/e2eUsers.ts 固定帳號
docs/                    規格與說明；docs/design/ 為各頁面介面規格
```

功能對應（後端 `server/app/features/` → 前端 `src/web/features/`）：

| 功能          | 後端                                       | 前端                          |
| ------------- | ------------------------------------------ | ----------------------------- |
| 登入 / 帳號   | `auth.py`、`profile.py`                    | `auth/`、`settings/`          |
| 任務 / 專案 / 狀態 / 自訂欄位 | `tasks.py`、`projects.py`、`properties.py` | `tasks/`、`kanban/`、`gantt/` |
| 總覽          | `overview.py`、`_overview_compute.py`      | `overview/`                   |
| 團隊近況（外層頁籤） | （無）                                     | `team/`（`TeamLayout` 包住 `overview/` 與 `insights/`；首頁轉址與舊網址轉址也在這裡） |
| 回報箱        | `feedback.py`（轉成任務共用 `tasks.insert_task`；0026） | `feedback/`（含任務詳情的 `SourceReportLink`） |
| 任務月曆      | （沿用 `tasks.py`）                        | `task-calendar/`（`model.ts` 排版與拖曳換算）、`calendar/dates.ts`（日期文字） |
| 我的工作（原個人清單） | `personal.py`（任務沿用 `tasks.py`、等我回覆沿用 `inbox.py` 與 `task_comments.py`） | `personal/`（`model.ts` 時間分組、`AgendaSection.tsx` 主清單、`SideCards.tsx` 右欄小卡） |
| 工程追蹤      | `eng.py`、`eng_status.py`、`eng_attach.py`、`eng_paste.py`（+ `worktree_paste.py` 解析器、`worktree_path.py` 路徑編碼 / 亂碼比對、`worktree_scan.py` 掃描） | `eng/`（`projectModel.ts` 專案篩選）；總覽的 `overview/EngIssues.tsx` |
| 成員 / 權限   | `admin.py`、`users.py`、`permissions_admin.py` | `admin/`                  |
| 資料匯出入 / 備份下載 | `data_admin.py`                    | `admin/DataPage.tsx`          |
| 多電腦同步    | `sync_push.py`、`sync.py`（SSE）           | `admin/SyncPage.tsx`          |
| 在線感知      | `presence.py`                              | `presence/`                   |
| 相關任務 / 複製任務 | `task_relations.py`（0013）          | `tasks/`（詳情抽屜）          |
| 任務待辦清單  | `task_checklist.py`（0014）                | `tasks/`（詳情抽屜、徽章）    |
| 依賴與延遲鏈  | `dependencies.py` + `dependency_calc.py`（0015） | `delay-link/`、`gantt/depLines.ts`（甘特圖箭頭） |
| 團隊排程 / 只看條件 | `insights.py` + `insights_compute.py`、`task_focus.py`（無 migration） | `insights/`、`lib/filters.ts`（`focus`） |
| 討論區與描述鎖定 | `task_comments.py`（0016、0017）        | `tasks/`（討論區、鎖定橫幅）  |
| 稽核與還原    | `audit_log.py` + `audit.py` + `audit_revert.py` + `audit_events.py`（0018） | `audit/`      |
| 自動化規則    | `automations.py`（API）+ `server/app/automations.py`（引擎、動作註冊表）+ `server/app/automation_schedule.py`（日期觸發的每日排程、去重、補跑）（0021、0023） | `automations/`（頁面、詳情區、編輯對話框、`actions.ts` 註冊表） |
| 匯報報告      | `personal_report.py`（`personal_items.done_at`，0020） | `personal/`    |
| 通知串聯      | `notifications.py`（API）+ `server/app/notify*.py`（核心與投遞入口 `deliver`、事件、動作、組信、發送、加密、背景迴圈的工作）（0022） | `integrations/`（通知與串聯頁、個人設定的通知卡片）、`automations/`（兩個通知動作） |
| 站內通知中心  | `inbox.py`（API）+ `server/app/notify_inbox.py`（寫入 / 合併 / 已讀 / 保留期限 / 到期提醒）（0025） | `inbox/`（頂欄鈴鐺與面板、桌面通知） |
| 復原 / 重做   | （純前端，記憶體堆疊）                     | `undo/`                       |
| 命令面板 / 快捷鍵說明 | （純前端，沿用 `GET /api/tasks`）  | `command/`（`model.ts` 比對排序、`helpModel.ts` 快捷鍵總表、`store.ts` 開關；按鍵在 `shell/useGlobalShortcuts.ts`） |

`automations.py`（引擎）、`automation_schedule.py`（日期觸發排程）、`background.py`（全站唯一的常駐背景迴圈：通知發送、日期觸發；lifespan 啟動）、`notify.py` / `notify_inbox.py` / `notify_events.py` / `notify_actions.py` / `notify_render.py` / `notify_send.py` / `notify_secrets.py` / `notify_dispatch.py`（通知）、`audit.py`、`audit_revert.py`、`audit_events.py`、`dependency_calc.py`、`personal_report.py`、`timeutil.py`、`data_transfer_specs.py`、`task_focus.py`、`insights_compute.py` 位於 `server/app/`（非 `features/`）。

資料庫以純 SQL migration 管理（沒有 ORM），參數化查詢。每次寫入同一個 transaction 記一筆 `changes` 流水，SSE hub 每 250 ms 查新流水推給所有連線。

## 3. 如何啟動

**開發**（需要 Node 22.18+ 與 Python 3.11+）：

```powershell
$env:Path += ";C:\Program Files\nodejs"     # PowerShell 找不到 npm 時
$env:PYTHONUTF8 = '1'
npm ci --ignore-scripts                     # 前端相依；--ignore-scripts 避免 Windows 上安裝腳本失敗
npm run py:install                          # 建立 .venv 並安裝後端相依
Copy-Item .env.example .env                 # 可省略，全部有預設值
npm run dev                                 # 後端 :3000（自動重載）+ Vite :5173，開 http://localhost:5173
```

**單機執行（含已建置前端）**：`npm run build` 後 `python main.py`，開 `http://localhost:3000`。預設只綁 `127.0.0.1`。

**正式**：`python main.py --prod`（cookie 要求 HTTPS，需反向代理）或 systemd（`deploy/linux/tasks-sheets.service`）。完整的 Linux + systemd + Caddy 流程見 README「從零部署」；搬資料見 [MOVE-TO-SERVER.md](MOVE-TO-SERVER.md)。純 http 的區網測試**不要**加 `--prod`。

第一次啟動自動建立資料庫、套用 migration、寫入預設狀態與專案；沒有任何帳號時建立 `admin` / `password`。

## 4. 環境變數重點

全部在專案根目錄 `.env`（範本 `.env.example`；定義在 `server/app/config.py`）。系統環境變數優先於 `.env`，空值視同未設定。完整表格見 README「環境變數」，交接時最重要的：

| 變數                                  | 重點                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| `NODE_ENV`                            | `production` = cookie `Secure`；`--prod` 等同設定它                          |
| `HOST` / `PORT`                       | 預設 `127.0.0.1:3000`；有反向代理就別改 HOST                                 |
| `APP_ORIGIN`                          | 對外網址；設了之後修改類請求只接受此 Origin                                  |
| `TRUSTED_PROXY`                       | 有 Caddy / nginx 時必須 `true`，直連維持 `false`                             |
| `DATABASE_PATH` / `ATTACHMENTS_DIR` / `BACKUP_DIR` | 資料、附件、備份位置（相對於工作目錄）                          |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD`   | 首次啟動的預設管理員，預設 `admin` / `password`                              |
| `SESSION_MAX_HOURS` / `SESSION_IDLE_MINUTES` | 登入絕對期限 9 小時、閒置 60 分鐘                                     |
| `WORKTREE_REPORT_TOKEN` / `WORKTREE_SCAN_ROOTS` | 選用：各人電腦回報 worktree、網頁掃描本機專案；空 = 停用           |
| `GITHUB_TOKEN`                        | 選用：GitHub 連動；空 = 完全不連網                                           |
| `LINK_PREVIEW_ALLOW_PRIVATE`          | 維持 `false`（SSRF 風險）                                                    |
| `NOTIFY_ENABLED` / `NOTIFY_DAILY_CAP` / `NOTIFY_COALESCE_SECONDS` | 通知總開關（預設開）、全站每天 Email 上限 300、合併等待 120 秒。寄信與頻道在網頁設定，不放 `.env` |
| `NOTIFY_WEBHOOK_ALLOW_PRIVATE`        | 維持 `false`（webhook 的 SSRF 防護；E2E 為 `true`）                          |
| `NOTIFY_SECRET_KEY` / `PUBLIC_BASE_URL` | 選用：機密加密金鑰（空 = 資料庫旁的 `notify.key`，**不在備份內**）、通知連結前綴（空 = `APP_ORIGIN + BASE_PATH`） |
| `AUTOMATION_SCHEDULE_ENABLED` / `AUTOMATION_SCAN_TIME` | 自動化日期觸發的每日排程（預設開、`08:00`，`TZ` 時區）；停機錯過時啟動後補跑 |
| `AUTOMATION_TEST_CLOCK`               | 維持 `false`（只給 E2E：「立即檢查」API 可指定假的現在時間）                 |

## 5. 帳號與權限

- **預設管理員**：資料庫沒有任何帳號時建立 `admin` / `password`（角色 root）。首次登入強制「同時重設帳號與密碼」：新帳號不可再是 `admin`，密碼至少 8 字元且不可是 `password`。
- **其他帳號**：管理者以上在「成員管理」新增（臨時密碼、首次登入須改密碼）；或 `python -m server.cli user-add <帳號> [--role root|manager|user] [--password …]`，預設 `user`。
- **三層角色**：`root`（超級管理員）> `manager`（管理者）> `user`（成員）。root 恆有全部權限且不可被覆寫；至少保留一位啟用中的 root。
- **總覽統計開關**：`users.in_overview`（migration 0019；root 預設 0、其餘 1），成員管理可切換；關閉者不出現在總覽成員卡與近三週統計，任務不受影響（見 design/gantt-overview.md §B）。
- **權限設定頁**：root 可在 `/admin/permissions` 勾選 / 取消 manager 與 user 的每項權限（capability），儲存後即時生效（只存與預設不同的格子，`role_permissions` 表）。
- **受保護權限**（只限 root，無法授予）：`data.backup_db`（完整 .db 下載）、`data.import_replace`（匯入取代全部）、`roles.assign_root`、`permissions.configure`、`integrations.manage`（通知與串聯：能決定 server 對外連到哪裡）。
- **後端強制、前端只顯示**：所有判斷在後端 `require(capability)` 與寫入守門 middleware；前端以 `useCan()` 顯示 / 隱藏，不以角色字串判斷。CLI 屬伺服器本機操作，不受權限限制。
- 完整矩陣與端點對照：[permissions.md](permissions.md)。

## 6. 資料與備份概念

- **資料庫**：單一 SQLite 檔（預設 `data/app.db`），WAL 模式；旁邊的 `-wal`、`-shm` 是暫存檔，運行中**不可刪除，也不可單獨複製 `app.db`**。必須放本機磁碟，不可放 NFS / SMB。
- **changes 流水修剪**：`changes`（即時同步補漏用）啟動時與每日修剪一次，保留天數由 `CHANGES_RETENTION_DAYS` 控制（預設 30，須 > 0）；修剪後過舊的 `since` 重連會收到 `reset` 並全部重抓。
- **附件**：檔案存在 `ATTACHMENTS_DIR`（預設 `data/attachments`），檔名是 32 位隨機 id，與資料庫 `attachments` 表一一對應。
- **migration**：`server/migrations/*.sql` 依編號在啟動與任何 CLI 指令時自動套用，已套用者記在 `_migrations`；升級程式後不需手動動資料庫。
- **備份**：`python -m server.cli backup`（運行中可執行）以 `VACUUM INTO` 產生一致快照 `backups/app-<時間>.db` 與附件資料夾 `app-<時間>.db.attachments`，並依 `BACKUP_KEEP`（預設 14）清除舊備份。每日備份用 `deploy/linux/tasks-sheets-backup.timer`。
- **還原**：停止服務 → `python -m server.cli restore <備份檔> --yes`；原資料庫保留為 `.before-restore-<時間>`。
- `python -m server.cli backup --self-test` 在暫存目錄演練備份與還原。

## 7. 多人使用與限制

- **單一 worker**：SSE 廣播中心與在線登錄都在行程記憶體，不可開多個 worker 或多台機器分流。常駐背景工作（通知發送、自動化日期觸發）也只有一個迴圈（`server/app/background.py`），多 worker 會重複執行。
- **併發寫入**：單一連線序列化，欄位層級合併（不同欄位都保留，同欄位後寫者勝）。
- **建議規模**：同時在線 ≤ 30 人、SSE 連線 ≤ 60。實驗室 10–20 人綽綽有餘。
- **閒置計時**：只有非 GET 的寫入與前端的實際操作心跳會刷新；presence 回報與 SSE 不刷新，所以分頁開著不動 60 分鐘仍會登出。
- **反向代理**必須關閉 SSE 緩衝（`deploy/linux/Caddyfile` 已處理），否則即時更新延遲；斷線時前端自動退回 30 秒輪詢。
- 細節與併發測試結果：[multi-user.md](multi-user.md)。

## 8. 同步、匯入匯出：何時用哪個

| 方式                   | 帶什麼                                   | 用在                                         |
| ---------------------- | ---------------------------------------- | -------------------------------------------- |
| 完整 .db 備份 + 附件   | 全部，含密碼雜湊與 session、附件檔案     | 備份、整機搬家（server 還是空的）            |
| JSON 匯出 / 匯入       | 業務資料；不含密碼、session、附件        | 合併進已有資料的系統、有衝突需要預覽與決定   |
| `sync-push`            | 同 JSON，增量、單向（本機 → 中央）       | 多台電腦長期並存，定期匯總                   |

**附件檔案只有完整備份會帶走。** 同步與匯入都不處理附件。選擇建議與實測步驟見 [MOVE-TO-SERVER.md](MOVE-TO-SERVER.md)；設計見 [sync.md](sync.md)、[design/data-export.md](design/data-export.md)。

## 9. 安全注意事項

- **預設密碼 `password` 很弱**，只靠「首次登入強制重設」保護。部署到可被他人連到的環境前，務必自己先登入完成重設。
- **`TRUSTED_PROXY`**：有反向代理必須 `true`（取 `X-Forwarded-For` 最右段，防偽造）；直連 uvicorn 必須 `false`，否則攻擊者可偽造 IP 繞過登入限制。
- **`HOST`**：預設 `127.0.0.1`。設 `0.0.0.0` 會讓區網直連（沒有 HTTPS）；正式環境請放在反向代理後面。
- **cookie / HTTPS**：正式模式 cookie 帶 `Secure`；`COOKIE_SECURE=false` 只限無 HTTPS 的臨時測試。
- **通知串聯**：SMTP 密碼、webhook 網址、簽章密鑰以 AES-256-GCM 加密存資料庫，API 不回傳；金鑰 `data/notify.key`（或 `NOTIFY_SECRET_KEY`）不在備份與搬家包內，換機器要重新輸入。webhook 只接受 https、每個解析 IP 都須公開、釘 IP、不跟隨轉址、拒絕指向本系統主機（[design/notifications.md](design/notifications.md) §7）。通知內容會經過 Google / Discord 等校外服務，預設不附留言內文。
- **SSRF 防護**：連結預覽只抓 http/https，拒絕本機與內網位址（含雲端 metadata 位址、各種 IP 寫法）、每次轉址重新檢查、不帶 cookie；`LINK_PREVIEW_ALLOW_PRIVATE=true` 會關掉防護，只限測試。不想連網就 `LINK_PREVIEW_ENABLED=false`。
- **附件**：以檔案內容驗證類型（改副檔名無效）、不接受 SVG、有單檔與每筆數量上限；檔名為隨機 id，不使用上傳檔名存檔。
- **敏感檔**：完整 `.db` 備份含密碼雜湊與 session，只走可信通道、用完刪除。`.env` 已 gitignore，勿提交。
- **其他**：Argon2 密碼雜湊、登入失敗鎖定（帳號與 IP 兩層）、CSRF（Origin 檢查 + SameSite）、同步金鑰只存 SHA-256 且只接受 HTTPS。

## 10. 測試如何跑

Windows 一律用 **PowerShell**（Git Bash 跑 vitest 會失敗）：

```powershell
$env:Path += ";C:\Program Files\nodejs"
$env:PYTHONUTF8 = '1'                # 繁中 Windows（cp950）必設，否則中文輸出 / 讀檔出錯
npm ci --ignore-scripts
npm run py:install
npm run check        # lint + typecheck + vitest + pytest + build，一次全跑
npm test             # 只跑 vitest（前端單元）
npm run py:test      # 只跑 pytest（後端）
npm run test:e2e     # Playwright（會 build 並以 E2E 專用 DB 啟動，port 3999）
npm run backup:self-test
npx prettier --check .
```

- 測試數量會隨功能增加；以 `npm run check` 與 `npm run test:e2e` 實跑結果為準。2026-11-25 第六輪審查修正後實測：vitest 429（38 檔）、pytest 690、Playwright E2E 96/96（連跑皆全綠、無 skip）。
- **E2E 不重試**：`playwright.config.ts` 預設 `retries: 0`。偶發失敗多半是真缺陷（曾經的偶發 404 就是真 bug），**不得用重試掩蓋缺陷**；高負載機器臨時可設環境變數 `E2E_RETRIES=1`，但失敗仍須查明根因。
- E2E 資料衛生：每個 spec 以 `tests/helpers/hygiene.ts` 的 `useDataHygiene()` 在結束時清掉自己建立的任務與自由待辦（軟刪除），任務計數類斷言一律用專屬標題前綴（`?q=`），不依賴檔名順序或前一個 spec 的清理。
- **`requirements.txt` 必須維持純 ASCII**：pip 以系統碼頁讀取，繁中 Windows（cp950）遇到非 ASCII 會安裝失敗（曾因此出過 bug）。
- E2E 帳號（由 `server/e2e_setup.py` 建立，同 `tests/helpers/e2eUsers.ts`）：`admin`（root）、`manager`、`member`（user）、`newbie`（首次登入須改密碼）、`bootstrap`（模擬預設管理員，ADMIN_USERNAME）、`peer`。其他 spec 請勿動 `newbie` 與 `bootstrap`。
- E2E 固定帳號的建立時間是 14 天前（`e2e_setup.py`）：總覽不把加入未滿 7 天的成員列進「可以接新任務」；要測「剛加入」請在 spec 裡用成員管理 API 現建帳號。
- 側欄「管理」區預設收起：斷言管理連結前先呼叫 `tests/helpers/e2e.ts` 的 `openAdminNav(page)`（等權限即時生效用 `adminNavLink()`）。
- 只跑一支 spec 時，Playwright 的條件是比對**完整路徑**的正規表示式：worktree 資料夾名稱剛好含同樣的字（例如在 `TasksSheets-wt/ui-perf` 裡下 `npx playwright test ui-perf`）會整套全跑，要寫成 `npx playwright test "ui-perf\.spec"`。
- 空畫面的 E2E 用 `page.route` 把清單 API 的回應換成空的（測試資料庫裡一定有任務），見 `tests/e2e/ui-perf.spec.ts`。
- E2E 手機寬度（390 × 844）：`tests/e2e/mobile-shell.spec.ts`；共用動作（登入、分頁列、更多選單、新增面板、量點擊區、等動畫停下來再量位置）在 `tests/helpers/mobile.ts`。
- E2E 專用 DB 路徑必須含 `e2e`（`e2e_setup.py` 會拒絕其他路徑，避免誤刪正式資料）。

## 11. 已知問題與限制

出處為 PROGRESS.md 與各 docs，並已對照 2026-11-25 的程式核對（無法在本機驗證的標「未重驗」）。

**部署與環境**

1. Dockerfile、docker-compose、Caddyfile、systemd unit **未實測**（本機無 docker / caddy / Linux）；真實 GitHub API（token 權限、速率限制、分頁）未實測。
2. Git Bash 跑 vitest 會失敗，請用 PowerShell；`npm ci` 要加 `--ignore-scripts`。
3. 僅支援單一 worker；SQLite 不可放網路磁碟；權限覆寫與同步速率限制快取都是單一行程設計。
4. E2E 在 Windows 偶見 `ConnectionResetError [WinError 10054]` 訊息，不影響結果（未重驗）。
4a. **子路徑部署的 bug 在本機看不到**（本機掛在根目錄）。2026-12-01 的「開任務跳到 `/easytasks/easytasks/` 找不到頁面」就是這樣漏掉的（`0e4c9e2`、`15af578` 修正）。改到網址或導頁的程式，要用 `BASE_PATH=/easytasks` 建置並實際點過；E2E 目前沒有子路徑的組合。
4b. **伺服器沒有開壓縮（未確認 152 的實際設定）**：後端不壓縮回應，`deploy/windows/nginx-easytasks.conf` 範例也沒有 `gzip`。若 152 的 nginx 沒有另外開，瀏覽器下載的是未壓縮的前端（首頁約 0.97 MB，壓縮後約 0.31 MB）。確認與設定方式見 [design/ui-b-p7.md §5](design/ui-b-p7.md)。
4c. **部署後還開著的舊分頁**：延遲載入的頁面檔名每次建置都會換。常用頁面開站後會在背景預抓，所以多半不受影響；沒抓到的（管理頁）會顯示「這個頁面沒有載入成功」＋「重新整理」。

**行為**

5. 後端**不強制**「改密碼前不可使用其他 API」，只有前端導向（已核對：`security.py` 無此檢查）。直接打 API 的人用預設密碼就能操作。
6. 預設管理員密碼 `password` 很弱，僅靠首次登入強制重設保護（見[第 9 節](#9-安全注意事項)）。
7. 匯入預覽 token 存在記憶體，服務重啟即失效（重新預覽即可）。
8. 權限：一般協作權限（`tasks.edit` 等）只限制寫入、不隱藏前端控制項，被收回的人操作時才看到「沒有權限」；授予 user `members.manage` 等於可把自己升為 manager；直接用 SQL 改 `role_permissions` 需重啟才生效；權限設定不在 JSON 匯出入 / 同步範圍。
9. 附件不隨 JSON 匯入 / sync-push 同步（紀錄與檔案都不會建立）。任務待辦清單（checklist）隨 JSON 匯出入，也會被 sync-push 同步（`taskChecklistItems` 在 `data_transfer.SPECS` 內；規則見 [sync.md](sync.md)）。sync-push 不得改變任務的描述鎖定，中央已鎖定的描述也不會被覆寫。
10. 同步依各電腦時鐘判斷新舊，時鐘誤差大會誤判；同步單向，中央變更不回寫。
11. 在線感知：多分頁以最後回報為準；重啟後即時狀態全部視為離線。
12. 匯入「取代全部」後可能留下沒有對應問題的附件檔，用 `python -m server.cli attachments-prune` 清除。
13. 稽核紀錄（feat/audit-log，[audit-log.md](design/audit-log.md)）：留言、描述鎖定、待辦清單、相關任務、依賴已接入（範圍見 audit-log.md「記錄範圍」）；匯入與同步只記一筆摘要、不可逐筆還原，同步衝突的手動處理不記錄；個人待辦、回報箱（轉成任務建立的任務有記錄）、工程追蹤不記錄；專案與成員的「建立」、狀態「改移並刪除」不可還原；保留 `AUDIT_RETENTION_DAYS`（預設 365）天後自動刪除。即時更新沿用各資料本身的變更流水（不另寫 `audit` 流水）。
13a. 自動化規則（[design/automations.md](design/automations.md)）：只有任務 API 的建立 / 修改會觸發（匯入、sync-push、稽核還原、狀態改移不觸發）；復原（Ctrl+Z）不會回溯自動化做的改動；規則不隨 JSON 匯出 / sync-push，取代全部匯入會清除規則；日期觸發（到期前 N 天 / 已逾期 / 開始日）每天只在固定時間檢查一次（不是即時；新建的「已逾期」規則會在下一次檢查時對目前已逾期的任務各觸發一次），見設計文件 §13；全域規則開放給成員後沒有審核機制，只保護「不能改別人的」；Email / webhook 動作已加上（「通知成員」「貼到頻道」，見 [design/notifications.md](design/notifications.md)）。
14. 任務討論區：留言**不透過 sync-push 同步**；JSON 匯出 / 匯入有帶留言（`taskComments`），但**不含各人的已讀位置**（匯入後未讀徽章重新計算）；@提及除了未讀徽章，成員填了 Email 時也會寄信（[design/notifications.md](design/notifications.md)；手機推播 / Telegram 等屬第二期）；「與我有關」篩選只看已載入的討論串；軟刪除的訊息內容仍留在資料庫與匯出檔；資料管理頁尚未顯示留言的匯入統計（API 回應有 `taskComments`）。描述鎖定只在詳情抽屜切換（快速新增未提供「建立後鎖定」）。見 [design/task-discussion.md](design/task-discussion.md) §9。

**UI 小瑕疵（依 PROGRESS，未重驗）**

15. 部分頁面失敗仍用頁內提示列而非 toast；編輯衝突「採用」鈕未做。
16. 看板 PinButton 一直顯示。任務月曆拖曳時不會自動換月（跨月請先切換期間或按 `D`），也不標示依賴（[design/task-calendar.md](design/task-calendar.md) §8）。
17. 甘特圖：長條起點在畫面左側外時，條內標題被切；768 寬時分組標頭同時有逾期 Badge，成員名稱會被截斷。

**任務依賴（feat/delay-link，[design/delay-link.md](design/delay-link.md)）**

18. 多台電腦同步（sync-push）不同步任務依賴、任務關聯與討論區留言（JSON 匯出 / 匯入有包含，依賴成環者略過並列出原因）；待辦清單會同步，描述鎖定旗標不會被同步改寫。要搬關聯 / 依賴 / 留言請用整包搬或 JSON（見 [sync.md](sync.md)、[MOVE-TO-SERVER.md](MOVE-TO-SERVER.md)）。
19. 只支援 finish-to-start；延後以日曆天推算（不排除週末與假日）；同日交接（前置到期日 = 後續開始日）算時程衝突；甘特圖收合群組時不畫依賴線、不能在甘特圖上建立依賴（[design/admin-oversight.md](design/admin-oversight.md) §8）。

**升級提醒**

20. **migration 0019 會把既有 root 帳號的 `in_overview` 設為 0**：升級後 root 不再出現在總覽成員卡與近三週統計。這是設計行為（超級管理員預設不列入總覽），可在「成員管理」重新開啟；任務本身不受影響。

## 12. 待使用者決策

1. **GitHub issue 自動匯入**：目前只有手動「匯入開啟中的 issue」與貼連結同步，是否要自動排程匯入。
2. **後端強制改密碼**：是否在 server 端於改密碼前封鎖其他 API（目前僅前端導向，見問題 5）。
3. **預設管理員帳密設定方式**：目前是 `admin` / `password`（或 `.env` 覆寫）加首次強制重設；是否改為首次啟動互動設定或隨機密碼。
4. **本機資料如何搬到 server**：整包搬或 JSON 合併（見 [MOVE-TO-SERVER.md](MOVE-TO-SERVER.md)）。
5. ~~**正式環境形態**~~：已定案為 152 Windows server（nginx + NSSM），見 [DEPLOY-152.md](DEPLOY-152.md)。Linux 部署檔留在 `deploy/linux/` 備用。
6. **備份異地**：`BACKUP_DIR` 放哪裡、是否 rsync 到 NAS。
7. **是否開啟選用功能**：GitHub 連動（`GITHUB_TOKEN`）、各人電腦 worktree 回報（`WORKTREE_REPORT_TOKEN`）、網頁掃描本機專案（`WORKTREE_SCAN_ROOTS`）。
8. **2.0 改版要不要、何時合併**（分支 `claude/pensive-ritchie-la0hex`，2026-11-26，前端改成不需 Node 的 Preact ES modules，由後端直接提供 `web/`）。依它自己的施工表 0～5 階段已完成，但 2026-12-01 檢查發現**現在合進 `main` 會讓 152 壞掉**，合併前必須先處理：
   1. **Windows 大小寫衝突**：`web/static/js/lib/` 同時有 `IdleWarning.js`（元件）與 `idleWarning.js`（工具函式），Windows 不分大小寫，checkout 時互相覆蓋，前端載入失敗（本機 `server/tests/test_web_modules.py` 因此失敗）。其中一個要改名。
   2. **子路徑 bug 一樣在 2.0 裡**（從舊 TS 機械轉換過來）：`web/static/js/lib/openTask.js`、`features/tasks/drawerNav.js` 的 `url.pathname + url.search` 要改成 `stripBase(url.pathname) + url.search`；`lib/base.js` 加 `toRoutePath()`，`lib/navigation.js` 的 `navigateTo` 先過 `toRoutePath()`（與 `main` 的 `15af578` 相同）。
   3. **152 的更新流程會改**：2.0 的 `update_easytasks.bat` 不再建置前端。合併後要先在 152 以外的 Windows 機器跑過 `update` 與子路徑實測，並更新 DEPLOY-152.md 與 152 交接書。

9. **通知串聯（[design/notifications.md](design/notifications.md)）**：目前做成後台可改的預設，待確認：
   1. 寄信帳號：新開專用 Gmail（建議，用應用程式密碼）或臺大信箱。
   2. 實驗室平常用哪個聊天工具（Discord / Slack / Teams / Google Chat），決定先驗證哪一家的 webhook（目前只以本機假接收端與通用 JSON 驗證過）。
   3. 信與頻道訊息要不要附留言內文（預設不附，內容會經過校外服務）。
   4. 預設即時寄還是每天早上一封摘要（目前每人預設即時，同任務 2 分鐘內合併；`due` 每日那一封預設開）。
   5. 2026-12-02 起有不需帳號的**站內通知中心**（預設開）；以上 Email 事項不急，有帳號再決定。若想讓通知進 Teams，可考慮「寄到 Teams 頻道信箱」（§16，仍需一組 SMTP 帳號，臺大計中帳號即可）。

「本週完成」已改為 `completed_at` 精確算法，不再是待決策。

## 13. 如何擴充

新增一個功能的慣例（參考既有功能照抄結構）：

1. **後端 router**：在 `server/app/features/<name>.py` 建 `APIRouter`，於 `server/app/app.py` 以 `app.include_router(<name>.router, prefix="/api/<name>")` 掛上；請求內容用 pydantic 驗證（`schemas.py` 或該檔內），錯誤用 `errors.py` 的 `HttpError`。需登入的路由預設就受 `api_guard` 保護；免登入的要加進 `PUBLIC_PATHS`（慎用）。
2. **寫入要記變更流水**：在 transaction 內呼叫 `record_change(conn, entity_type, id, action, actor, t)`，SSE 才會推給其他使用者；前端 `src/web/lib/sync.ts` 的 `ENTITY_QUERY_KEYS` 依 `entity_type` 重抓對應查詢（新的 entity_type 要在此登記）。
3. **migration 編號**：在 `server/migrations/` 新增下一個編號（目前為 `0027_<說明>.sql`）（四位數字連號，**已合併的 migration 不要修改**）。純 SQL，語句可用 `--> statement-breakpoint` 分隔；啟動時自動套用。需要的 trigger / uid 欄位參考 `0005_uid.sql`。
4. **權限 capability 登錄**：在 `server/app/permissions.py` 的 `CAPABILITIES` 加入 `名稱: 最低角色`，在 `CAPABILITY_INFO` 補中文名稱 / 說明 / 分組；端點用 `Depends(require("名稱"))`；寫入類的一般協作路徑則加進 `WRITE_GUARDS`。受保護項目加進 `PROTECTED_CAPABILITIES`。前端名稱表 `src/shared/permissions.ts` 要同步（pytest 會比對兩邊一致）。新 capability 不需 migration，自動採預設。更新 [permissions.md](permissions.md) 的矩陣。
5. **前端 feature 資料夾**：`src/web/features/<name>/` 放頁面元件、`api.ts`（fetch 與 TanStack Query hooks）、`model.ts`（純邏輯，附 `model.test.ts`）、`<name>.css`；在 `src/web/routes.tsx` 註冊路由、`src/shared/<name>.ts` 放 zod schema；導覽項目依 capability 以 `useCan()` 顯示。 新頁面用 `lazyPage(() => import(…), (m) => m.XxxPage, PRELOAD)` 註冊（管理頁不加 `PRELOAD`）；`src/web/ui/` 共用元件的 CSS 一律在 `styles/index.css` 匯入、不要在元件檔 import（拆檔後順序會跑到全域樣式前面，[design/ui-b-p7.md §2.4](design/ui-b-p7.md)）；空畫面給一句說明＋一個主要按鈕（任務類用 `features/tasks/NoTasksYet.tsx`），沒有權限就不放按鈕。
6. **介面規格**：先在 `docs/design/<name>.md` 寫規格（現有 19 份可參考）。
7. **測試**：後端 `server/tests/test_<name>.py`（pytest，共用設定在 `server/tests/conftest.py`、`helpers.py`）；前端純邏輯 vitest；關鍵流程加 `tests/e2e/<name>.spec.ts`，帳號用 `tests/helpers/e2eUsers.ts`。新增的環境變數要同時寫進 `config.py`、`.env.example`、README 的環境變數表。
8. 新增功能前先對照 [product-principles.md](product-principles.md)（尤其總覽相關：不排名、不比較）。
9. **任務詳情抽屜加新區塊**：查詢鍵放在 `['tasks','detail',id,…]` 之下（或在 `src/web/lib/sync.ts` 的 `isTaskDetailOf` 登記），hook 接 `useDrawerActive()`（否則刪除任務後會重抓到 404）；少用的區塊包進 `TaskDrawer.tsx` 的 `MoreSection` 並把筆數傳給 `count`（有內容才自動展開）。規則見 [design/ui-b-p3.md](design/ui-b-p3.md) §2.3、§3；E2E 要操作收合的區塊用 `tests/helpers/drawer.ts`。
10. **手機外殼（< 768px）**：判斷手機寬度一律用 `lib/storage.ts` 的 `useIsMobile()` 或 CSS 的 `@media (max-width: 767px)`（同一個門檻；外框在手機寬度有 `data-mobile="true"`）。新頁面放進 `shell/nav.ts` 就會出現在「更多」選單；任務檢視的控制項照舊放進 `<ViewTabsActions>`，手機會自動收進「⋯」；要叫出新增任務的入口一律呼叫 `lib/quickAddFocus.ts` 的 `focusGlobalQuickAdd()`（手機會改開底部新增面板）；貼在畫面底部的固定元素要讓出 `--bottom-nav-height` 與 `--safe-bottom`，鍵盤開著時改用 `--kb-inset`（`styles/mobile.css`）；手機上的主要操作點擊區至少 44px。E2E 在手機寬度登入用 `tests/helpers/mobile.ts` 的 `loginMobile()`（`loginViaUi` 以側欄判斷登入完成，手機沒有側欄）。規則見 [design/ui-b-p4.md](design/ui-b-p4.md) §12。

## 14. 開發流程紀錄

專案以 `parallel-dev-orchestrator` 流程開發：先有 PLAN.md（經使用者審核）；核心分支先行（foundation → auth-data → shell），共用的資料表、路由掛載點、相依套件一次建好；其餘功能每條軌道一個 `git worktree`（獨立 `PORT`、獨立 DB 檔），只改自己的 `features/<name>`，避免互踩；完成後以 **`git merge --ff-only`** 合併回 `main`（保持線性歷史）並立即清理 worktree 與分支；hotfix 另開 `hotfix/<topic>` 同樣 ff-only。每輪結束更新 PROGRESS.md。第六輪（11 項功能）以多條功能分支平行開發後合併到整合分支 `integration/wave6`（已先合併 `main`），再經 fable 三方審查與修正分支（後端 / 前端 / 文件與測試）收斂；現況 worktree 有主 worktree（`main`）與整合分支；交接文件（本文）已隨 `main` 合併，審查修正完成後整合分支再 ff-only 回 `main`。

## 15. 文件索引

| 文件                                             | 內容                                         |
| ------------------------------------------------ | -------------------------------------------- |
| [../README.md](../README.md)                     | 快速開始、環境變數表、從零部署、備份、常見問題 |
| [MOVE-TO-SERVER.md](MOVE-TO-SERVER.md)          | 本機資料搬到 server 的逐步教學（已演練）     |
| [permissions.md](permissions.md)                 | 角色、預設矩陣、受保護項目、端點對照         |
| [multi-user.md](multi-user.md)                   | 多人架構、閒置計時、在線感知、併發測試       |
| [sync.md](sync.md)                               | 多台電腦 sync-push 設計                      |
| [product-principles.md](product-principles.md)   | 產品原則（總覽不評比）                       |
| [core-interfaces.md](core-interfaces.md)         | 核心介面                                     |
| [design/](design)                                | 各頁面介面規格                               |
| [design/task-discussion.md](design/task-discussion.md) | 任務討論區、捲軸設計與描述鎖定        |
| [design/core-shell.md](design/core-shell.md)     | 設計 token 與共用元件的現行規格（全專案基準） |
| [design/ui-polish.md](design/ui-polish.md)       | 2026-12 全站視覺精修：盤點、決策理由、前後對照截圖、之後開發要遵守的規則 |
| [design/date-picker.md](design/date-picker.md)  | 共用日期選擇器、文字解析、到期日語意顏色     |
| [design/admin-oversight.md](design/admin-oversight.md) | 甘特圖依賴顯示、任務「只看」條件、團隊排程（需要留意、每週負載） |
| [research/admin-oversight.md](research/admin-oversight.md) | 管理視角研究報告全文（ClickUp / monday / Notion 等做法與口碑、第二期候選） |
| [design/ui-b-p3.md](design/ui-b-p3.md) | 任務詳情抽屜減量（UI 大更新方向 B 第 3 期）：三列屬性 +「更多屬性」、「更多」的自動展開規則、討論區一列輸入框、查詢時機、前後截圖與元件數 |
| [design/ui-b-p5.md](design/ui-b-p5.md) | 介面大更新第 5 期：側欄分組、預設首頁、團隊近況兩頁籤、「可以接新任務」、延遲鏈入口、**新舊網址對照表** |
| [design/ui-b-p6.md](design/ui-b-p6.md) | 介面大更新第 6 期：命令面板（Ctrl+K）的比對與排序規則、鍵盤與無障礙、快捷鍵說明表（?）、頂欄搜尋鈕 |
| [design/ui-b-p7.md](design/ui-b-p7.md) | 介面大更新第 7 期：進入時才載入的頁面（改前改後 bundle 數字、背景預抓、載入失敗畫面、樣式順序規則、子路徑實測）、各空畫面的說明與主要按鈕對照表、刪除規則提示的修正 |
| [design/ui-b-p4.md](design/ui-b-p4.md) | 介面大更新第 4 期：手機外殼（底部分頁列與更多選單、頂欄、新增面板、全螢幕詳情與大狀態鈕、清單卡片列、頁籤列「⋯」與篩選列、月曆未排程提醒、鍵盤與 iPhone 底部留白、44px 點擊區）、討論區高度、和提案的差異、截圖 |
| [design/task-calendar.md](design/task-calendar.md) | 任務月曆檢視：版面、色條排版、拖曳改日期、鍵盤替代、響應式 |
| [design/ui-b-p2.md](design/ui-b-p2.md) | 介面大更新 B・P2「我的工作」：時間分組規則、摘要句、完成圈與復原、個人待辦混排、等我回覆的推算方式、和提案的差異、截圖 |
| [design/report-box.md](design/report-box.md) | 回報箱（原問題回饋）：名稱、狀態、轉成任務、權限、既有排程資料、匯出入與同步 |
| [design/notifications.md](design/notifications.md) | 通知：站內通知中心（§15，不需外部帳號）、Email（SMTP）、聊天頻道 webhook、每人偏好、自動化通知動作；含 Gmail 應用程式密碼與各聊天工具 webhook 的設定教學、為什麼不用 Teams webhook 與 Teams 頻道信箱（§16） |
| [research/integrations.md](research/integrations.md) | 串聯外部服務研究報告全文（Email 服務、聊天 / 推播、LINE、iCal 的比較與 152 的網路條件） |
| `../PROGRESS.md`、`../PLAN.md`                   | 進度與原始規劃（PLAN 內的 TS 後端為歷史紀錄） |
