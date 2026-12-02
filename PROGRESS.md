# PROGRESS

專案：實驗室專案管理工具（TasksSheets）
最後更新：2026-11-25（第六輪功能與審查修正完成，整合分支 `integration/wave6`）

## 目前階段
第六輪（11 項功能）已合併到整合分支 `integration/wave6`（已包含 `main`），並完成 fable 三方審查與修正；審查修正分支收斂後再 ff-only 合併回 `main`，等待使用者驗收。後端為 **Python（FastAPI + uvicorn + SQLite）**，前端 React + Vite。
目前 worktree：主 worktree（`main`）與整合分支；各功能分支已合併。第五輪以前的驗收數字見下方各輪紀錄，**最新數字見「第六輪」**。

## 驗收狀態（第二階段 Python 重寫時；歷史數字）
- `npm run check` 全綠：vitest 141、pytest 132、lint、typecheck、build。
- `npm run test:e2e`（預設即 Python 後端）24/24。
- `npm run backup:self-test` 通過；備份→還原演練完成。

## 軌道追蹤（第二階段：Python 重寫，2026-11-25）

| 軌道 | 分支 | 狀態 | 說明 |
|---|---|---|---|
| 介面中文化 | feat/ui-zh | 已合併 | List/Kanban/Gantt 改為 清單/看板/甘特圖 |
| Python 核心 | core/py-backend | 已合併 | 認證、session、核心資料 API、migration、pytest |
| 總覽/回饋/個人 | feat/py-overview-feedback-personal | 已合併 | 後端移植 |
| 工程追蹤簡化 + 成員管理 | feat/py-eng-admin | 已合併 | 手動輸入優先；各人電腦以 token 回報 |
| 即時同步 | feat/py-sync | 已合併 | SSE + changes |
| 部署/文件/備份 | feat/py-deploy | 已合併 | Python 備份 CLI、README、systemd、Docker |
| 切換 | feat/cutover | 已合併 | 移除 TS 後端、E2E 穩定化（修兩個前端真 bug） |

（第一階段 TS 版 T1–T9 與 hotfix 皆已合併，後端部分已被 Python 版取代。）

## 使用者決策（2026-11-25）
- 被追蹤的專案視為在各人自己的電腦上；工程追蹤一切從簡：手動輸入 → 各人電腦回報集中管理 → 本地路徑 → GitHub（未做，可在問題連結欄貼 URL）。
- 閒置 60 分鐘、其餘預設值 OK；介面中文、簡潔；後端用 Python FastAPI + uvicorn。

## 仍存在的問題
1. Dockerfile、docker-compose、Caddyfile、systemd unit 未實測（本機無 docker/caddy）。
2. Git Bash 跑 vitest 會失敗，請用 PowerShell；npm 安裝用 `npm ci --ignore-scripts`。
3. 後端不強制「改密碼前不可使用其他 API」，僅前端導向。
4. IP 登入限制取 X-Forwarded-For 第一段；README 要求 HOST=127.0.0.1 搭配反向代理。
5. 「本週完成數」為近似值（done 類別且 updated_at 在本週）。
6. Python 端成員同條件排序為近似（無 ICU，中文筆畫序可能不同）；時區在無 tzdata 時對 Asia/Taipei 用固定位移。
7. T9 差異：部分頁面失敗仍用頁內提示列而非 toast；編輯衝突「採用」鈕未做。
8. 看板 PinButton 一直顯示；768–1023px 回饋頁拖曳時「取消排程」放置列未做（鍵盤可取消）。
9. Python 部分 docstring 仍寫「行為同 src/server/…」（歷史對照，src/server 已移除）。
10. E2E 在 Windows 偶見 ConnectionResetError [WinError 10054] 訊息，不影響結果。
11. Python 後端僅支援單一 worker（SSE 廣播中心與記憶體內狀態）。

## 待決策清單
- 是否需要 GitHub issue 自動匯入（目前未做）。
- 是否在 server 端強制改密碼前封鎖其他 API。
- 「本週完成」是否新增 completed_at 欄位。
- 預設管理員帳密設定方式（目前 .env 或啟動時隨機密碼印在主控台）。

## 第二輪修正（2026-11-25，使用者指示）
- 已修：IP 限制可偽造（新增 TRUSTED_PROXY，預設忽略 X-Forwarded-For；用 Caddy 時設 true）。
- 已修：「本週完成」改為精確算法（tasks.completed_at，migration 0003）。
- 已修：中文排序（後端不再近似排序，前端用 Intl.Collator('zh-Hant')）。
- 已加：選配 GitHub 連動（migration 0004）：貼 GitHub issue 網址自動解析、同步狀態/標題、專案連動 repo、匯入、從工具建立 issue；未設 GITHUB_TOKEN 時完全不顯示。
- 驗收：vitest 147、pytest 147、E2E 25/25。
- 說明：單一 worker 指 uvicorn 只能開一個行程（SSE 廣播狀態在記憶體），實驗室規模不受影響，維持現狀。
- 未實測：真實 GitHub API（token 權限、速率限制、分頁）、Docker/Caddy/systemd。
- 問題清單第 4、5、6 項已解決；其餘維持現狀（使用者指示）。

## 第三輪修正（2026-11-25，使用者指示）
- 後端預設綁 127.0.0.1（需區網連線才設 HOST=0.0.0.0）；新增根目錄入口 `main.py` 與 `requirements.txt`；前端已建置時不論模式都由後端提供頁面。
- 預設管理員改為 `admin` / `password`（移除隨機密碼）；首次登入強制重設「帳號＋密碼」；CLI `user-add` 預設建一般帳號（給密碼就直接設定、沒給就隨機），皆首次登入強制改密碼。
- 驗收：vitest 147、pytest 168、E2E 26/26。
- 注意：舊的 data/app.db 內管理員密碼是隨機的；要得到 admin/password 需刪除 data/app.db 後重新啟動。
- 預設密碼 password 很弱，僅靠「首次登入強制重設」保護；部署到對外環境前務必先自己登入完成重設。

## 第四輪修正（2026-11-25，使用者指示）
- 甘特圖改版（docs/design/gantt-polish.md）：時間軸填滿容器、預設刻度自動、長條內顯示標題、今天標籤不遮擋刻度、週末/今天淡底、分組標頭與「無排程任務」摘要列、左欄改為狀態點+標題+日期區間、未排程區併入同卡片。
- 新增「資料管理」（管理員）：完整資料庫備份下載（.db）、可攜 JSON 匯出、匯入（預覽→選策略 keep_newer/keep_local/use_import、可逐筆覆寫→套用前自動備份→單一 transaction）、取代模式需輸入確認字樣；CLI `server.cli export/import`；migration 0005 為業務表加 uid（trigger 自動補）。
- 驗收：vitest 160、pytest 190、E2E 28/28；前端已重建（dist/web）。
- 已知小問題：長條起點在畫面左側外時條內標題被切；768 寬分組標頭同時有逾期 Badge 時成員名稱會被截斷；匯入預覽 token 存在記憶體，重啟即失效；E2E 匯入的自動備份寫到 backups/（已 gitignore）。
- 提醒：啟動新版時會自動套用 migration 0005（為既有資料補 uid）；建議先 `python -m server.cli backup` 備份。

## 第五輪（2026-11-25，使用者連續指示）— 全部合併，等待驗收
已合併（皆 ff-only，無 merge commit；worktree 與分支已清理，`git worktree list` 只剩主 worktree）：
- 權限三層 root>manager>user（docs/permissions.md）；root 可在「權限設定」頁自訂管理者/成員權限，受保護項目只限 root。
- 自由待辦小狀態（延後/取消…）+ 詳情側欄；總覽「近三週」（緩和語氣，docs/product-principles.md）。
- 清單/看板可新增與管理狀態、專案下拉可直接建立與管理專案；個人設定頁（顯示名稱/帳號/密碼）。
- 多人在線（頂欄雲朵頭像、hover 卡片、任務層級提示）與併發驗證（docs/multi-user.md）。
- 工程追蹤：UI 修正、附件（圖片/檔案/影片含 Range）、連結預覽（SSRF 防護）、可自訂狀態、一鍵掃描本機專案、多台電腦回報「不見不等於刪除」（空回報攔截、回收區）。
- 資料：完整 .db 備份、JSON 匯出匯入（預覽→策略→逐筆覆寫）、多台電腦 sync-push 增量上傳（時間差大自動採新、相近進待確認衝突；管理者以上）。
- 修正：requirements.txt 改純 ASCII（cp950 下 pip 會失敗）、E2E 對負載敏感斷言重試一次（第六輪已取消，改為 `retries: 0`）。
- 交接文件：docs/HANDOFF.md、docs/MOVE-TO-SERVER.md（搬到 server 的逐步教學，已實測演練）。
驗收（main）：vitest 227、pytest 479、E2E 53/53、build 成功；以使用者真實 DB 的複本測試 migration（9→13），資料筆數不變、integrity ok。

## 仍存在的問題（更新）
- Docker/Caddy/systemd/scp 未實測；GitHub 連動只用假資料測過。
- 後端仍不強制「改密碼前封鎖其他 API」（使用者決定維持）。
- 附件檔案本體不隨 JSON 匯出/sync-push 同步（需用完整備份帶走）。
- 單一 worker 限制；E2E 計時敏感斷言曾偶發（第六輪已改為不重試，見下）。
- 使用者本機正在運行的 server 需重啟才會載入最新程式與 migration（啟動前建議先 `python -m server.cli backup`），並 Ctrl+F5。
- 網頁掃描只掃伺服器所在電腦，且需設定 WORKTREE_SCAN_ROOTS；掃描對不可信資料夾有殘餘風險（clean filter），已寫入文件。

## 第六輪（2026-11-25）— 11 項功能與 fable 三方審查，整合分支 `integration/wave6`
功能（皆有 docs/design 規格；migration 0013–0020）：
1. 相關任務與複製任務（0013 `task_relations`；`task_relations.py`）。
2. 任務待辦清單 checklist（0014 `task_checklist_items`；`task_checklist.py`；清單 / 看板 ☑ 徽章）。
3. 依賴與延遲鏈（0015 `task_dependencies`；`dependencies.py`、`dependency_calc.py`；`/tasks/delay-link`）。
4. 討論區與描述鎖定（0016 `task_comments`、0017 描述鎖定；`task_comments.py`；討論串、@提及、未讀徽章）。
5. 稽核與還原（0018 `audit_log`；`audit_log.py`、`audit.py`、`audit_events.py`；`/admin/audit`、任務活動歷史）。
6. 總覽排除（0019 `users.in_overview`）：root 預設不列入總覽，成員管理可切換。**升級提醒：0019 會把既有 root 的 in_overview 設為 0，升級後 root 不再出現在總覽成員卡（設計行為，可在成員管理重新開啟）。**
7. 匯報報告（0020 `personal_items.done_at`；`personal_report.py`）。
8. 全站復原 / 重做（純前端記憶體堆疊；`POST /api/tasks/:id/restore`）。
9. 清單拖曳（換群組 / 排序，接入復原）。
10. 甘特圖未排程任務拖曳排程。
11. 工程追蹤工作樹每人一份（`?user=<id|all>`）；另含「貼上 `git worktree list` 登記」。

第六輪新增 capability：`audit.view_task_history`、`audit.view`、`audit.revert`、`comments.write`、`comments.moderate`、`tasks.lock`（`eng.status.manage`、`eng.scan`、`sync.manage`、`sync.resolve` 等第五輪已有；完整矩陣見 docs/permissions.md）。匯出格式 `schemaVersion` 升為 2。

fable 三方審查與修正：
- 後端：M1、M2 與 m3–m8（驗證、稽核隱私與還原、匯入 / 同步規則、效能）。
- 前端：M1–M4 與 m1–m11（復原堆疊、拖曳 Esc、標題徽章、討論區與即時同步等）。
- 404 根因：任務刪除後，詳情的子資源查詢仍會重抓而得 404，屬真缺陷（非測試不穩）；已把任務子資源查詢移到詳情鍵下。**retries 政策改變**：`playwright.config.ts` 由 `retries: 1` 改為預設 `0`（`E2E_RETRIES` 可臨時覆寫，不得用重試掩蓋缺陷）。
- 文件與測試收尾：realtime-feedback 等待上限放寬為 5 秒（2 秒產品目標只做單次量測記錄）；E2E 資料衛生（`tests/helpers/hygiene.ts`，每個 spec 結束清自己的任務 / 待辦；core-shell、personal 的計數斷言改為專屬前綴）；768 寬討論區測試不再於驗收時 skip；HANDOFF / README / MOVE-TO-SERVER / permissions 等文件對照現況更新。

驗收數字（實測，`npm run check` 與 `$env:E2E_PORT=3230; npm run test:e2e`，retries 0）：vitest 429（38 檔）、pytest 690、E2E 96/96（連跑皆全綠、無 skip）（連跑兩次皆全綠）。

仍存在的問題：
- sync-push 不含任務關聯、依賴、討論區留言（待辦清單會同步；JSON 匯出 / 匯入有帶，不含留言已讀位置）。
- root 預設不列入總覽（0019，見上方升級提醒）。
- 整頁網頁截圖（視覺驗收）未做。
- Docker / Caddy / systemd 未實測；真實 GitHub API 未測。
- 甘特圖尚未畫依賴箭頭；依賴只支援 finish-to-start、延後以日曆天推算。
- 後端 5 處與測試 5 檔 docstring 仍寫「行為同 src/server/…」（歷史對照）。

## 2026-12-01 日期選擇器與到期日顏色（`claude/date-picker`）

使用者：「日期選擇工具調得更好一點」＋追加「過期的到期日在全站用顏色標出來」。規格見 [docs/design/date-picker.md](docs/design/date-picker.md)。

- 全站 9 處原生 `<input type="date">`（清單 / 抽屜就地編輯、甘特排入日期、匯報報告、待辦詳情、問題回饋、稽核自訂區間）改用共用 `ui/DatePicker`：
  - 顯示固定 `YYYY-MM-DD` ＋ 星期（不再跟瀏覽器語系變成 `12/08/2026`）。
  - 可直接打字：`12/5`、`明天`、`下週五`、`+3`、`2週後`、`月底`…，輸入時預覽解析結果。
  - 快捷選項（今天、明天、下週一、一週後）、清除日期。
  - 週一起始月曆、週末底色、今天標記；方向鍵 / PageUp / PageDown / Home / End / T / Enter / Esc。
  - 開始 / 到期日互相參照：月曆標出區間，另一端以外不可點。
  - 面板用 popover（top layer），不被抽屜、表格、對話框裁切；`tasks/Popover` 上下都放不下時改為貼齊視窗。
- 到期日語意上色（`lib/dates.ts` `dueState` / `dueAttrs`、`ui/DueDate`）：未完成且過期＝`--color-status-overdue-text`、今天到期＝`--color-warning-text`、已完成不標；套用於任務清單、詳情抽屜（長格式「2026/11/28（週六） 已逾期 3 天」）、看板、個人清單（任務與待辦）、待辦詳情、甘特左欄、總覽成員卡。
- 測試：vitest 新增 `lib/dates.test.ts`、`ui/DatePicker.test.tsx`；E2E 新增 `date-picker.spec.ts`（3 個）；`task-list.spec.ts` 日期欄改以 textbox role 定位。

## 全站 UI 視覺精修（2026-12-01，分支 `claude/ui-polish`）

使用者指示：現有介面乾淨、簡單，保留這個風格，重新掃一遍把字、比例、整體質感做得更專業、更好用。不加功能、不改行為。盤點、決策理由與前後對照截圖見 [docs/design/ui-polish.md](docs/design/ui-polish.md)；token 與共用元件的現行數值已同步到 [docs/design/core-shell.md](docs/design/core-shell.md)。

做法：以 E2E 設定起站並灌示範資料，對 22 個畫面在 1440 / 768 兩個寬度截圖逐頁盤點，先改 token、再改共用元件，最後只剩三處需要改個別頁面。

改了什麼：
1. **字**：隨站附帶 Inter（48 KB，SIL OFL，不連外、子路徑部署已實測），只負責英數；中文仍用系統字型並補齊後備順序。空白與中文也會用到的標點刻意不交給 Inter，截斷處維持置中的「⋯」。
2. **對比**：輔助文字由 3.1:1 加深到 4.5:1、次要文字跟著深一階；危險按鈕白字由 4.4:1 提高到 4.8:1。
3. **層次**：浮層陰影改為兩層；所有卡片統一加細陰影（原本只有部分卡片有）；對話框圓角加大、動作列改灰底。
4. **控制項**：主要 / 危險按鈕加邊與頂緣亮線；輸入框、下拉鈕、勾選框補陰影；選單項目圓角與危險項目滑過底色；錯誤輸入框 focus 時光暈改紅色。
5. **側欄**：圖示淡一階、任務子項加導引線、分隔線下方加區段小標「管理」；收合時浮出選單項目改回靠左。
6. **其他**：全站細捲軸、空狀態圖示方塊、骨架微光、行內 `code` 淡底、鍵帽、頭像細框、瀏覽器分頁圖示、中英文之間自動補細間距。
7. **個別頁面**：總覽「近三週團隊進展」小圖置中；甘特圖左欄起訖日期改用比例數字（避免標題被多截）。

沒有改：版面骨架（側欄 232、頂欄 52、列高 40、抽屜 480）、字級、間距、控制項高度、class 名稱、DOM 結構、role / label / test id。唯一動到的 TSX 是 `shell/Sidebar.tsx`（加一行區段小標）。沒有新增 npm 相依。

驗收數字（實測，已併入 `main` 的日期選擇器後重跑）：`npm run check` 全過（lint、typecheck、vitest 486 / 42 檔、pytest 771、build）；`E2E_PORT=4012 npx playwright test` 99/99（retries 0、無 skip）。

已知限制：Windows 10 的微軟正黑體沒有 500 字重，500 與 400 看起來相同（600 正常）；層級主要靠字級與顏色，不只靠 500。這一輪沒有做深色主題（設計規格本來就只有淺色）。

## 管理者監督 / 團隊排程 第一期（2026-12-01，分支 `claude/oversight`）

使用者指示：做「管理者監督 / 團隊排程」第一期，甘特圖依賴箭頭 + 時程衝突 + 「顯示依賴」開關是必做項。研究報告全文 [docs/research/admin-oversight.md](docs/research/admin-oversight.md)，規格 [docs/design/admin-oversight.md](docs/design/admin-oversight.md)。預設值全部採規格建議。

做了什麼：
1. **甘特圖依賴（A）**：前置任務 → 等待中任務的箭頭；時程衝突的線與長條外框用琥珀色、長條外寫「預計延後 N 天」；等待中長條起點側琥珀色條、左欄時鐘圖示；長條提示寫出等誰、誰在等、衝突的兩個日期與差幾天；右上「顯示依賴」開關（記在 localStorage，預設開，關閉時不發請求）。總覽精簡甘特圖不顯示。新端點 `GET /api/tasks/dependency-edges`，任務多一個 `scheduleConflict` 欄位。
2. **「只看」條件（B）**：任務區 FilterBar 新增「只看」單選（時程衝突 / 關鍵前置任務 / 逾期 / 7 天內到期 / 一陣子沒更新 / 尚未排程），網址參數 `focus`，清單、看板、甘特圖共用；`GET /api/tasks?focus=`。總覽「逾期 查看 →」改帶 `focus=overdue`。
3. **團隊排程頁「需要留意」（C）**：新頁 `/insights`（新 capability `insights.view`，預設全員可看），六類任務清單，數字與「只看」筆數一致，「在清單開啟 →」直接帶條件。
4. **每人每週負載（D）**：成員 × 6 週的件數與剩餘工時（預估 × 未完成比例，依天數分配到各週），中性 / accent 深淺、「偏滿」（6 件或 40 小時）文字，不用紅橘色、不依負載排序；點格看明細與「在甘特圖 / 清單查看」。
5. 不新增 migration、不發通知、不自動改日期、沒有新環境變數。

測試：pytest 新增 `test_task_focus.py`、`test_insights.py`，`test_dependencies.py` 補衝突 / 邊狀態 / 下游數 / 端點；vitest 新增 `gantt/depLines.test.ts`、`insights/model.test.ts`，`lib/filters.test.ts` 補 focus；E2E 新增 `gantt-deps.spec.ts`（4 個）、`insights.spec.ts`（4 個，含數字一致、權限收回後還原、即時更新）。子路徑（`BASE_PATH=/easytasks`）以實際建置跑過一次：在清單開啟、在甘特圖 / 清單查看、成員連結、總覽「查看 →」、開關任務抽屜、切換顯示依賴，網址都是 `/easytasks/…`、沒有重複前綴。

驗收數字（實測，已併入 `main` 的日期選擇器與 UI 精修後重跑）：`npm run check` 全過（lint、typecheck、vitest 505 / 44 檔、pytest 802、build）；`E2E_PORT=4014 npx playwright test` 107/107（retries 0、無 skip）。

已知限制：同日交接算衝突（沿用延遲鏈規則）；收合群組時不畫線（提示改寫「不在目前畫面」）；「偏滿」是固定門檻，沒有每人容量；負載以日曆天分配。

## 自動化規則（2026-12-01，分支 `claude/automations`）

使用者需求：像 GitHub Actions / Notion 自動化，「某件事發生時自動做另一件事」；要直覺、不是寫程式。分全域規則與單一任務規則（例：A 是審查、B 在做，B 完成時 A 自動完成）。規格見 [docs/design/automations.md](docs/design/automations.md)。

做了什麼：
1. **規則**＝觸發（狀態從 X 變 Y／變成完成、被指派、建立任務）＋條件（全域規則：專案、負責人、優先度、標籤）＋動作（改狀態、改負責人、在討論區留系統訊息），介面組成一句話預覽。
2. **任務詳情「自動化」區**：一鍵「當其他任務完成時，自動完成本任務」（選任務即建立）、規則列表（停用 / 編輯 / 執行紀錄 / 刪除）、其他任務中牽動本任務的規則。**自動化頁 `/automations`**（側欄「自動化」）：全域規則（新 capability `automations.manage`，預設管理者以上）、所有任務的規則、最近執行紀錄。
3. **引擎**（`server/app/automations.py`）：任務 API 同一個 transaction 內執行、每條規則 SAVEPOINT（失敗整條撤回、不影響使用者操作）；循環保護（同連鎖同規則×任務×事件一次、深度 5、每連鎖 50 次）；執行紀錄每條規則保留 50 筆。
4. **看得出是自動化做的**：稽核 `source = automation`（可還原）、活動歷史 ⚡ 與「自動化」徽章、詳情頁尾「由 自動化「規則」更新」、他人變更提示條、討論區系統訊息。變更流水 actor 為空，所有分頁（含觸發者）即時更新。
5. **擴充點**：動作類型註冊表（後端 `ActionHandler` + `register_action()`、`ActionContext.after_commit()` 給 Email / webhook；前端 `actions.ts` 的 `ACTION_DEFS` + `ActionEditors.tsx` / `editorRegistry.ts`），見設計文件 §12。
6. migration `0021_automations`（`automation_rules`、`automation_runs`、`tasks.auto_*`、`task_comments.system_label`）。規則不隨 JSON 匯出 / sync-push；取代全部匯入時清除；匯入 / 同步不觸發規則。

驗收數字（實測，已併入 `main` 的日期選擇器、UI 精修與團隊排程後重跑）：`npm run check` 全過（lint、typecheck、vitest 520 / 45 檔、pytest 827（新增 `test_automations.py` 20 個）、build）；`E2E_PORT=4011 npx playwright test` 108/108（retries 0、無 skip；新增 `automations.spec.ts`，設 `SHOTS_DIR` 可輸出 1440 / 768 截圖）。

已知限制 / 後續：沒有「到期日到達 / 逾期」觸發（需背景排程，設計文件 §13 有擴充方式）；復原（Ctrl+Z）不回溯自動化的改動；狀態「改移並刪除」、稽核還原、匯入、同步不觸發規則。

## 通知串聯第一期（2026-12-01，分支 `claude/notifications`）

使用者需求：串聯 Email 與聊天頻道；不做每人 OAuth，管理員設定一次就能用。研究報告全文 [docs/research/integrations.md](docs/research/integrations.md)，規格與設定教學 [docs/design/notifications.md](docs/design/notifications.md)。使用者尚未決定的事項（寄信帳號、聊天工具、附不附留言內文、即時或摘要）全部做成後台可改的預設。

做了什麼：
1. **Email**：通用 SMTP（`smtplib`，587 STARTTLS / 465 SSL / 本機不加密），「通知與串聯」頁填寫並「寄測試信」；預設值按鈕 Gmail（專用帳號 + 16 碼應用程式密碼）/ 臺大 NTU Mail / 自訂。
2. **聊天頻道**：Discord、Slack、Teams Workflows、Google Chat、通用 JSON（Standard Webhooks HMAC 簽章），「發測試訊息」。
3. **成員 Email 與偏好**：個人設定「Email 通知」卡片（即時 / 每日摘要 / 關閉、逐項事件、摘要時間、寄測試信給我）；成員管理可代填；全員可見的成員清單不含 email。
4. **內建事件**：被指派、被 @、相關任務有新留言、任務完成（預設關）、每日摘要的到期 / 逾期。掛在自動化引擎的事件匯流（新增 `add_task_listener` / `add_comment_listener`，不另做第二套）；匯入、sync-push、稽核還原、搬家包還原不通知。
5. **佇列與背景迴圈**：先寫 outbox（同 transaction）再由常駐迴圈送出（lifespan，不持有 DB 鎖時連網）；同任務 2 分鐘內合併成一封；重試 1 / 5 / 30 / 120 分；429 依 Retry-After；認證失敗暫停到重新測試成功；連續失敗 5 次暫停 1 小時；每人每小時 20 封、全站每天 300 封，超過轉每日摘要；超過 24 小時未寄出的略過；發送紀錄與重送。
6. **自動化動作**：「通知成員（Email）」`notify_users`、「貼到頻道」`post_to_channel`（只寫 outbox，`ctx.after_commit` 叫醒迴圈；頻道停用時整條規則撤回）。
7. **安全**：機密（SMTP 密碼、webhook 網址、簽章密鑰）AES-256-GCM 加密存 DB，金鑰 `data/notify.key` 或 `NOTIFY_SECRET_KEY`，不在備份 / 搬家包內，換機器顯示「需要重新輸入」；API 不回傳機密。webhook：`link_preview.check_url` + 釘 IP + 不跟隨轉址 + 拒絕 `APP_ORIGIN` 同主機；信件標頭去換行、聊天訊息不觸發全頻道提及。新 capability `integrations.manage`（受保護，只有 root）。
8. migration `0022_notifications`（`users.email`、`notification_prefs`、`notify_channels`、`notify_outbox`、`notify_settings`）；新環境變數 `NOTIFY_ENABLED`、`NOTIFY_DAILY_CAP`、`NOTIFY_COALESCE_SECONDS`、`NOTIFY_WEBHOOK_ALLOW_PRIVATE`、`NOTIFY_SECRET_KEY`、`PUBLIC_BASE_URL`（全部有預設值，**沒有新增 Python / npm 套件**）。JSON 匯出帶成員 email（匯入只補空值），其餘通知設定不匯出、不同步。

測試：pytest 新增 `test_notifications.py`（43 個，全部用假發送器 / 假 SMTP 物件 / 假 HTTP，不連外）；vitest 新增 `integrations/model.test.ts`；E2E 新增 `notifications.spec.ts`（2 個：測試內開本機假 SMTP 伺服器與 webhook 接收端，走完「設定 SMTP → 寄測試信 → 成員填 Email → 指派 → 真的寄出 → 發送紀錄」與「新增頻道 → 測試訊息驗簽章 → 建立『完成時貼到頻道』規則 → 收到內容」）。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 533 / 46 檔、pytest 873、build）；`E2E_PORT=4015 npx playwright test` 110/110（retries 0、無 skip；設 `SHOTS_DIR` 可輸出通知與串聯頁、個人設定通知卡片的 1440 / 768 截圖）。

已知限制 / 待決策：152 本機的對外 SMTP / HTTPS 尚未實測（上線前跑 `Test-NetConnection smtp.gmail.com -Port 587`，DEPLOY-152.md 有步驟）；各家聊天工具只以通用 JSON 與本機接收端驗證，真實 Discord / Slack / Teams / Google Chat 未實測；Telegram、ntfy、關注者、退訂連結屬第二期。

## 自動化：到期 / 逾期觸發＋全域規則開放給成員（2026-12-02，分支 `claude/automation-due`）

使用者決定：(1) 「到期日 / 逾期」觸發現在就做；(2) 全域規則開放給一般成員，「先簡單就好」。規格見 [docs/design/automations.md](docs/design/automations.md) §13、§10。

做了什麼：
1. **三種日期觸發**：「到期日前 N 天（未完成）」（N = 0–60，0 = 到期當天）、「已逾期（過了到期日仍未完成）」、「開始日到了（未完成）」；全域與單一任務規則都能用，條件與五種動作照舊。句子讀成「當任務到期前 1 天且未完成，就寄 Email 通知負責人」。留言範本多一個 `{due}`。
2. **每日排程＋補跑**：每天 `AUTOMATION_SCAN_TIME`（預設 08:00，站台時區 Asia/Taipei）檢查一次；服務停機錯過時，啟動後第一輪立刻補跑（以「最後一次排定掃描的日期」判斷）。管理者可在自動化頁按「立即檢查」，server 上也可 `python -m server.cli automation-scan [--at …]`。
3. **去重**：同一條規則 × 同一個任務 × 同一個日期只觸發一次（`automation_schedule_fired`）；到期日改了就能再觸發；已完成 / 已刪除的任務不觸發；條件不符不記去重；動作失敗也算觸發過（不每天重試）。
4. **共用背景迴圈**：新增 `server/app/background.py`，通知發送與日期觸發是同一個 lifespan 迴圈的兩個工作（通知原本的 `run_forever` 併入，不各做一套）。掃描以鎖序列化、分批 transaction、每筆在 transaction 內重新確認，不長時間占住資料庫鎖。
5. **全域規則開放給成員**：`automations.manage` 預設改為全員（能建立全域規則、改 / 停用 / 刪除自己建立的）；新 capability `automations.manage_all`（預設管理者以上）管理別人建立的規則與「立即檢查」。自動化頁每條全域規則顯示建立者，別人的規則沒有編輯 / 停用按鈕，API 回 403「只能修改或刪除自己建立的全域規則」。root 仍可在權限設定調整。沒有審核流程。
6. migration `0023_automation_schedule`（`automation_schedule_fired`、`automation_schedule_state`）；新環境變數 `AUTOMATION_SCHEDULE_ENABLED`、`AUTOMATION_SCAN_TIME`、`AUTOMATION_TEST_CLOCK`（僅 E2E，允許「立即檢查」指定假的現在時間；正式環境帶 `at` 回 400）。沒有新增套件。

測試：pytest 新增 `test_automation_schedule.py`（全部以注入的時間驅動，不 sleep）；vitest 補日期觸發句子 / 檢查與編輯權限；E2E 新增 `automation-due.spec.ts`（對話框建立「逾期就留系統訊息」規則 → 測試時鐘觸發掃描 → 討論區出現系統訊息、再掃不重複；成員建立並編輯自己的全域規則、不能改別人的），`automations.spec.ts` 改成「成員看得到新增全域規則」。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 536 / 46 檔、pytest 895（新增 `test_automation_schedule.py` 17 個）、build）；`E2E_PORT=4012 npx playwright test` 112/112（retries 0、無 skip；新增 `automation-due.spec.ts` 2 個，設 `SHOTS_DIR` 可輸出編輯對話框、自動化頁的 1440 / 768 截圖）。

已知限制 / 待決策：日期觸發一天只檢查一次（不是即時；改了到期日要等下一次檢查或按「立即檢查」）；新建「已逾期」「開始日到了」規則時，目前已符合的任務會在下一次檢查各觸發一次；成員建立的全域規則沒有審核（可用「通知成員」寄給某角色全體，受既有每人每小時 / 全站每日上限保護），若成為問題 root 可在權限設定收回 `automations.manage`；152 上的每日排程尚未實測（需部署後隔天確認「上次檢查」時間）。

## 站內通知中心（2026-12-02，分支 `claude/inbox`）

使用者回饋：不想申請 Gmail 等帳號；實驗室用 Microsoft Teams，但 Teams 的 Workflows webhook 不好用。需要「完全不用外部帳號」的通知方式。規格見 [docs/design/notifications.md](docs/design/notifications.md) §15、§16。

做了什麼：
1. **頂欄鈴鐺＋未讀數**：通知清單（誰、做了什麼、哪個任務、時間、留言摘錄；全部 / 未讀、全部標為已讀、載入更多）；點一則開啟任務抽屜，同一任務的未讀一併標為已讀。即時更新走現有 SSE（新的 `notification` 流水只送給收件人本人）。
2. **同一套事件、兩種投遞管道**：新增 `notify.deliver()` 為唯一投遞入口，內建事件（被指派、被 @、相關任務新留言、完成（預設關））與自動化「通知成員」依每個人的偏好分流到「站內」與「Email」；沒有第二套事件定義。同一任務未讀的「新留言」24 小時內合併成一則。
3. **每日到期 / 逾期提醒**：在個人的提醒時間（預設 9 點）為每個「我負責、今天到期或已逾期、未完成」的任務各一則，舊的未讀提醒被取代；由現有背景工作（通知的 job）每分鐘檢查，不需要寄信設定。
4. **個人設定「通知方式」**：事件 × 管道表（站內 / Email 分別勾；Email 沒設定 SMTP、自己關閉或沒填 Email 時整欄停用並寫出原因）、每日提醒時間、桌面通知按鈕。
5. **自動化「通知成員」**：新增「通知方式」（站內 / Email，預設站內；沒設定寄信時 Email 不能勾）；第一期舊規則（沒有 channels）視為兩者都送。站內防洪：同一人一小時最多 50 則自動化通知。
6. **桌面通知**：用頁面內的 `Notification` API（分頁開著時才有效，分頁在背景才跳）；實測 Chrome / Edge 158 在自簽憑證、已略過警告的 https 頁面 `isSecureContext = true`、授權後能跳出通知，Service Worker 註冊失敗所以不做 Web Push。
7. **保留期限**：已讀 90 天、未讀 365 天後清除（背景工作每天一次）。成員停用不再收新通知、舊的保留；任務刪除時通知隱藏、還原後重現。JSON 匯出 / 匯入與 sync-push 不帶通知；.db 備份與搬家包是整份資料庫，會帶著。
8. migration `0025_inbox`（`inbox_notifications`、`notification_prefs.inbox_events` / `inbox_due_on`）；沒有新增套件、沒有新環境變數。手機寬度頂欄隱藏頁面標題與使用者選單箭頭，放得下鈴鐺。
9. 文件：notifications.md 加 §15 站內通知、§16「為什麼不用 Teams webhook」與「寄到 Teams 頻道信箱」的查證；HANDOFF、permissions、sync 同步更新。

測試：pytest 新增 `test_inbox.py`（收件人、偏好分流、合併、已讀、分頁、只能讀寫自己的、流水只給收件人、刪除 / 還原、保留期限、到期提醒、自動化動作、防洪）；vitest 新增 `inbox/model.test.ts`、補 `integrations/model.test.ts`；E2E 新增 `inbox.spec.ts`（A 指派給 B → B 鈴鐺即時 1 → 點開跳到任務、歸零；@提及同理；全部標為已讀；設定頁與 375px 版面）。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 545 / 47 檔、pytest 911、build；再合入日期選擇器小優化後 vitest 556、pytest 911）；`E2E_PORT=4011 npx playwright test` 114/114（retries 0、無 skip；合入日期選擇器後相關 8 個 spec 22/22 再跑通過；新增 `inbox.spec.ts` 2 個，設 `SHOTS_DIR` 可輸出鈴鐺面板與設定頁的 1280 / 375 截圖）。開發中曾有一次全套跑時 `undo.spec.ts` 的 Tooltip 斷言失敗，單獨重跑與之後的全套重跑都通過，未再重現。

已知限制 / 待決策：桌面通知的「是否允許通知」詢問框能否在 152 的憑證錯誤頁跳出無法用自動化測試驗證（授權後能跳通知已實測）；桌面通知只在分頁開著時有效（不做 Web Push）；Teams 頻道信箱方案仍需一組 SMTP 帳號（臺大計中帳號即可），要不要做「寄到固定信箱」的頻道種類待使用者決定。

## 日期選擇器小優化：區間看得見（2026-12-02，分支 `claude/date-picker-polish`）

使用者需求：「變好用、變好看、方便選；選範圍的要讓人清楚看見選的範圍；小優化就好」。只調整既有的共用元件（`ui/DatePicker.tsx`、`ui/date.css`、`lib/dates.ts`），沒有改架構、沒有新套件，既有的鍵盤 / ARIA / E2E 定位不變。設計與前後截圖見 [docs/design/date-picker.md](docs/design/date-picker.md) §7、`docs/design/date-picker/`。

做了什麼：
1. **區間看得見**：開始 / 結束兩端都是實心圓、中間是跨週不中斷的連續色帶；滑鼠停在某天、鍵盤在月曆移動、或在文字框打字時，色帶即時預覽到那一天，移開就復原。
2. **區間摘要**：面板上方顯示「開始 2026-12-05（六）→ 結束 2026-12-12（六）、8 天」（含頭尾），標出正在編輯的那一端；另一端未設定或順序顛倒也會寫明。任務清單 / 抽屜、甘特排入日期、匯報期間都有，**稽核紀錄自訂區間**本輪補上。
3. **快捷區間**（一次填好兩端）：甘特「排入日期」本週 / 下週 / 本月 / 下個月；稽核自訂區間 近 7 天 / 本週 / 上週 / 本月。
4. **好點好掃**：快捷選項改 2 × 2 並附實際日期（「下週一　12/7 週一」）；匯報與稽核這種「查過去」的地方改成 今天 / 昨天 / 一週前 / 一個月前；月份箭頭並排靠右且加大、離開本月時出現「回今天」；日期格整格可點、hover / 選取為圓形；週末與月外日期只用文字深淺區分。

驗收數字（實測，合併最新 `main`（含 `claude/automation-due`）後重跑）：`npm run check` 全過（lint、typecheck、vitest 547 / 46 檔（本輪新增 11 例）、pytest 895、build）；`E2E_PORT=4013 npx playwright test` 114/114（retries 0、無 skip；`date-picker.spec.ts` 新增 2 個區間測試）。

已知限制：任務就地編輯一次只送一個欄位，所以沒有快捷區間；觸控裝置沒有 hover 預覽（仍看得到已存的區間與摘要）；仍是單月曆。

## 工程追蹤：worktree 路徑亂碼、所屬專案、總覽工程問題（2026-12-02，分支 `claude/eng-worktree-fix`）

使用者回報：(1)「編輯 worktree 紀錄」中電腦「629曉恩」的路徑顯示為 `C:/Users/629/Desktop/local?洌???worktrees/pyDMS_ntr`；(2)「worktree 管理那裡沒有顯示專案，不方便」；(3)「工程追蹤的『問題』部分，感覺可以也列在總覽裡面」。規格見 [docs/design/eng-tracking.md](docs/design/eng-tracking.md) §2.1、§16、§17 與 [gantt-overview.md](docs/design/gantt-overview.md) §B6。

做了什麼：
1. **亂碼根因**：在中文 Windows 的 PowerShell 5.1 執行 `git worktree list | Set-Clipboard`（文件原本就這樣建議），PowerShell 以 cp950 解讀 git 的 UTF-8 輸出，中文變成 `?`，資訊已遺失。已在本機重現（`[Console]::OutputEncoding` 設 950 時 `local 的 worktrees` → `local ??worktrees`）。掃描（伺服器 / CLI）與回報腳本本來就以 UTF-8 讀 git 輸出，實測含中文、空白、全形字元的路徑正確；另外都加上 `-c core.quotepath=false` 並還原 git 的 `"..."` 八進位跳脫。
2. **貼上對話框**：改為建議 `[Console]::OutputEncoding = [Text.Encoding]::UTF8; git worktree list | Set-Clipboard`（或 Git Bash `> /dev/clipboard`）；沒有遺失的 cp950 / cp1252 亂碼自動還原（「已還原編碼」），已遺失者標「路徑可能有亂碼」、預設不勾並顯示說明。
3. **以正確路徑覆蓋舊亂碼紀錄**（不產生重複）：同電腦、分支相容、去掉亂碼段後 ASCII 部分依序對得上、且唯一 → 回報自動改正；掃描 / 貼上標「修正亂碼路徑」、登記即改正；頁面上回報已有正確路徑時提示「回報中的正確路徑 → 更新路徑」。紀錄列與編輯對話框顯示「路徑可能有亂碼，請重新掃描或手動修正」。新模組 `server/app/worktree_path.py`。
4. **所屬專案**：依 repo 名稱（不分大小寫、忽略 `-` `_` 空白）或工程追蹤的 GitHub 連動設定自動對應本系統專案；編輯對話框可改為手動指定 / 不屬於任何專案 / 改回自動；清單分支前顯示專案色點標籤、工具列「依專案篩選」。migration `0024_worktree_project`（`project_id`、`project_set`），匯出入帶 `projectUid` / `projectSet`。
5. **總覽「工程問題」**：成員卡片之後一張卡片列未結案數與最近更新 5 筆（狀態、標題、專案、負責人、更新時間），點一筆開到 `/eng?issue=<id>`（展開並捲到該列），「查看全部 →」到問題分頁；0 筆時一行精簡顯示。沿用 `GET /api/eng/issues` 與既有 SSE，不新增 API；權限同工程追蹤頁（登入成員）。

測試：pytest 新增 `test_eng_worktree_fix.py`（中文路徑解析、八進位跳脫、cp950 亂碼模擬與比對、回報 / 貼上 / 掃描覆蓋亂碼紀錄、真實 git 中文路徑掃描、專案對應規則與 API、匯出）；vitest 新增 `projectModel.test.ts`、`overview/engIssues.test.ts`，擴充 `model.test.ts`、`pasteModel.test.ts`；E2E 新增 `eng-worktree-fix.spec.ts`（3 個；設 `ENG_SHOT_DIR` 可輸出 1440 / 768 截圖）。

驗收數字（實測，已併入 main 的自動化到期觸發與日期選擇器小優化後重跑）：`npm run check` 全過（lint、typecheck、vitest 557、pytest 917（新增 `test_eng_worktree_fix.py` 22 個）、build）；`E2E_PORT=4014 npx playwright test` 115/115（retries 0、無 skip；併入日期選擇器小優化後重跑 eng 相關 5 個 spec + gantt-overview + date-picker 共 20/20）。

使用者那筆亂碼紀錄怎麼修：`?` 處原字已遺失，無法從資料庫還原。三種方式擇一：(a) 在那台電腦用 UTF-8 重新複製 `git worktree list`（見貼上對話框說明）貼上，該筆會標「修正亂碼路徑」，登記即改正；(b) 在那台電腦執行回報腳本 `node scripts/report-worktrees.mjs --server <網址>`，回報後自動改正；(c) 「⋯ → 編輯」直接把路徑改成正確的中文路徑。

## 任務月曆檢視＋「問題回饋」改為回報箱（2026-12-02，分支 `claude/calendar-reportbox`）

使用者決定：(A) 任務月曆做「完整版」；(B) 問題回饋頁改成「回報箱」。先做 A 再做 B（B 拿掉回饋頁月曆前，任務月曆已可用）。規格：[docs/design/task-calendar.md](docs/design/task-calendar.md)、[docs/design/report-box.md](docs/design/report-box.md)。

做了什麼：
1. **任務月曆** `/tasks/calendar`：任務區第四個檢視（清單 / 看板 / 甘特圖 / 月曆，`G` `C` 快捷）。月 / 週切換、今天、上一 / 下一期間（`PageUp` / `PageDown` / `T`），週一起始。開始日 + 到期日畫成跨日色條（跨週切段、同格堆疊、超出「+N 更多」展開整週）；只有到期日 / 開始日的放在當天。顏色依專案（預設）或依狀態，逾期 / 今天到期沿用 `DueDate` 語意色並有圖例。
2. **拖曳改日期**：拖整條平移（保持長度）、拖右端改到期日、拖左端改開始日；只有到期日的卡片拖曳改到期日。右側「未排程」側欄（可收合）拖進某天設定到期日。樂觀更新、失敗還原 + 重試、`Ctrl+Z` 復原（沿用 useUpdateTask）、即時同步。鍵盤替代：`D` 開啟改日期、`Alt + 方向鍵` 移動一天 / 一週、`Enter` 開詳情。共用 FilterBar、「只看」與搜尋（存網址），`cal` / `date` / `color` 也存網址。只排版可見範圍；768 寬側欄移到下方。純前端、沒有 migration。
3. **回報箱**（原問題回饋，路由沿用 `/feedback`）：頁首說明用途；類型改稱「問題回報 / 建議」（避免與工程追蹤的「問題」撞名）；狀態「待處理 / 已轉任務 / 已解決」；拿掉月曆與排程拖曳（`features/calendar/MonthCalendar.tsx` 刪除）。
4. **轉成任務**：管理者（新 capability `feedback.manage`，另需 `tasks.edit`）一鍵開小對話框（預填標題、描述 + 回報人、專案、負責人、到期日）→ `POST /api/feedback/:id/convert` 同一個 transaction 建立任務（與 `POST /api/tasks` 共用 `insert_task`：稽核 note 寫來源、自動化與通知照常）並把回報標記已轉任務、連到任務；卡片顯示「任務：X」可點開；任務詳情顯示「來自回報箱：…」連回回報。`Ctrl+Z` 復原 = 取消轉換並軟刪除轉出的任務。
5. **權限**：一般成員可新增回報、編輯 / 刪除 / 解決自己的；他人的回報唯讀（後端 403）。
6. **既有資料**：migration `0026_report_box`（取號時 main 已到 0025）只新增 `task_id`、`converted_at`、`converted_by`，舊 `scheduled` 狀態改為 `open`，**排程日與更新時間原封保留**；卡片顯示「原排程 12/24」，轉任務時預填為到期日。匯出入 / sync-push 帶 `taskUid` 等欄位，舊狀態自動正規化（[docs/sync.md](docs/sync.md)「回報箱」）。

測試：vitest 新增 `task-calendar/model.test.ts`（可見範圍、跨週切段、堆疊、+N、拖曳換算等 24 個），改寫 `feedback/model.test.ts`；pytest 改寫 `test_feedback.py`（轉成任務、權限、關聯、取消轉換、migration 保留排程資料、匯入正規化），`test_permissions.py` 加 `feedback.manage`；E2E 新增 `task-calendar.spec.ts`（色條 → 拖右端改到期日 → 另一個瀏覽器即時看到、平移 + 復原、未排程拖入、鍵盤、篩選、週檢視、768），`report-box.spec.ts` 取代 `feedback-calendar.spec.ts`（成員新增 / 篩選 / 編輯 / 解決 / 他人唯讀 / 刪除；管理者轉成任務 → 任務出現、回報已轉任務可點過去、任務詳情連回、復原 / 重做；舊排程預填到期日）；`core-shell`、`presence`、`delay-link` 依新名稱 / 分頁更新。

驗收數字（實測，已合併最新 main 後）：`npm run check` 全過（lint、typecheck、vitest 591 / 50 檔、pytest 943、build）；`E2E_PORT=4015 npx playwright test` 122/122（retries 0、無 skip；新增 `task-calendar.spec.ts` 2 個、`report-box.spec.ts` 3 個取代原 `feedback-calendar.spec.ts` 2 個；設 `CAL_SHOTS` / `SHOTS_DIR` 可輸出月曆 1440 / 拖曳中 / 週 / 768 與回報箱 1280 / 轉成任務 / 任務詳情 / 768 截圖）。

已知限制：月曆拖曳不會自動換月、不標示依賴、不能在月曆上新增任務或拖回側欄清空日期；回報沒有討論區、回報本身不寫稽核；轉換的復原不另外詢問衝突。

## 介面大更新（方向 B）第 6 期：命令面板與快捷鍵說明（2026-12-02，分支 `claude/ui-command`）

使用者看過提案頁後決定照方向 B 做、待決事項全採預設；本節是第一波 P6（提案「示意 5：Ctrl+K 搜尋與跳頁」）。規格：[docs/design/ui-b-p6.md](docs/design/ui-b-p6.md)。不改資料表、不加後端端點、不加套件。

做了什麼：
1. **命令面板**（`Ctrl+K` / `⌘K`，新 `src/web/features/command/`）：一個輸入框，下面分「任務 / 動作 / 前往」。任務依標題與編號（`#12`）找，顯示狀態、編號、負責人、到期提示（逾期 3 天 / 今天到期…），Enter 開啟任務詳情；用前端已有的任務清單在本地比對（開頭 → 詞的開頭 → 部分字 → 多個詞 → 中文縮寫，不分大小寫與全半形；同分時未完成、自己負責、最近更新的在前）。
2. **前往**：頁面清單取自 `shell/nav.ts`（依權限過濾，沒有另外寫死一份），可打名稱或英文路徑；右側順便顯示既有的 `G` 序列。頁面名稱相符時「前往」排最前面，打「看板」+ Enter 直接跳頁。
3. **動作**：「新增任務「<輸入>」· 指派給我」（沿用任務建立與復原、toast「已建立任務 · 開啟」）、「快捷鍵說明」。
4. **快捷鍵說明**（按 `?`）：全站、跳頁（G 序列）、清單、看板、甘特圖、月曆、個人待辦、回報箱、任務詳情的快捷鍵總表（`features/command/helpModel.ts`）；游標在輸入框裡不觸發，面板裡可打 `?` 或按底部按鈕開啟。
5. **頂欄搜尋鈕**「搜尋或跳到… Ctrl K」（`Header.tsx` 只加一行）；< 1280px 縮成圖示。
6. 鍵盤與無障礙：方向鍵（頭尾相接）、Enter、Esc；中文輸入法組字中的 Enter 不執行（`isComposing` / `keyCode 229`）；ARIA combobox + listbox + `aria-activedescendant`；關閉後焦點回到開啟前的元素。`Ctrl+K` 在 capture 階段攔截，游標在輸入框（例如頂欄快速新增）裡也能開。

和提案不同：三組順序在「頁面名稱相符」或「沒有符合的任務」時把「前往」往前排（避免打「看板」卻新增一個叫「看板」的任務）；結果列多顯示編號；底部「? 快捷鍵說明」做成按鈕。沒有新增 `G` 序列。

碰到別人的檔案（都只是接點）：`shell/Header.tsx` 加一行 `<SearchButton />`、`shell/AppShell.tsx` 加一行 `<CommandHost />`、`lib/shortcuts.ts` 新增 `?` 動作與 `isPaletteShortcut()`（沒有動 `GOTO_KEYS`）。沒有改 `nav.ts`、`Sidebar.tsx`、`routes.tsx`、`QuickAdd.tsx`、`TaskDrawer.tsx`、`features/personal/*`。

測試：vitest 新增 `features/command/model.test.ts`（28 個：中英混合、全半形、部分字、空字串、多個詞、中文縮寫、排序、高亮、到期提示、頁面攤平與權限、說明表），`lib/shortcuts.test.ts` 補 3 個；E2E 新增 `tests/e2e/command-palette.spec.ts` 6 個（前五個全程只用鍵盤）。另以 `BASE_PATH=/easytasks` 建置＋後端實跑（headless）：面板跳頁、開任務、新增任務、個人設定、重新整理的網址都正確，沒有重複前綴。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 622 / 51 檔（本輪新增 31 個）、pytest 943、build）；`E2E_PORT=4025 npx playwright test` 128/128（新增 6 個）（retries 0、無 skip）。

已知限制：只找標題與編號（不找描述、留言、個人待辦）；任務在本地比對（資料量大到變慢時再改用既有的 `GET /api/tasks?q=`）；390px 寬的頂欄多一顆搜尋圖示、快速新增框更窄（第二波手機外殼會重排頂欄）；合併當下 main 還沒有 P1 的快速新增解析器與 P5 的新導覽，面板的新增任務是「標題 + 指派給我」，頁面名稱與 `G` 序列提示會跟著 `nav.ts` / `GOTO_KEYS` 自動更新。

## 介面大更新 B・P2：「我的工作」頁（2026-12-02，分支 `claude/ui-mywork`）

使用者看過介面提案後決定做方向 B「我的工作優先」。這一輪是 P2：把 `/me`（原「個人清單」）改成依時間分組的「我的工作」。規格與截圖：[docs/design/ui-b-p2.md](docs/design/ui-b-p2.md)。路由不變；沒有資料表、API、套件的變更。

做了什麼：
1. **頁首一行摘要**：「今天有 N 件要做，M 件已經逾期。另有 K 件在等前置任務完成。」數字為 0 的子句省略；都沒有時是一句平和的話。
2. **時間分組**：指派給我的任務與個人待辦排進同一張清單，分成 逾期 / 今天 / 本週 / 之後 / 沒有日期，標題帶數量；「本週」先顯示 7 筆、「之後」「沒有日期」先顯示 3 筆，其餘「另外 N 件…」。一週從週一開始；只有開始日的任務未開始排在開始那天、已開始排在今天。邏輯在 `features/personal/model.ts`。
3. **每一列**：左邊完成圈一次點擊完成（`Ctrl+Z` 或提示上的「復原」，走現有任務復原）；狀態徽章可點開直接改；被前置任務擋住顯示「等待中」；到期日用 `DueDate`（昨天 / 今天 / 明天 / 週五 / 12/08）。390 寬每列兩行，狀態與到期日都看得到，完成圈點擊區 44px。
4. **個人待辦**（原「自由待辦」）：待處理 / 進行中的依到期日混排進清單並標「個人待辦」；原本的待辦卡片（新增、排序、小狀態、篩選、已完成、詳情）保留在清單下方。卡片上註明「其他成員看得到、不能修改」；看別人的頁面時提示唯讀、沒有完成圈與可點的狀態。
5. **右欄兩張小卡**（窄螢幕排到下方）：「等我回覆」＝未讀的「提到你」通知扣掉已經在該任務回過話的（用現有 `/api/inbox` 與 `/api/tasks/:id/comments` 推算，屬近似，見設計文件 §5）；「我標記的」＝原本的書籤清單。
6. **空畫面**：加主要按鈕「新增任務」，把游標放進頂欄的快速新增。
7. 「產生匯報報告」與成員切換保留在頁首右側。

沒有動：`QuickAdd.tsx`（P1）、`TaskDrawer.tsx`（P3）、`shell/*`、`routes.tsx`（P5、P6）、後端。側欄與頂欄標題仍寫「個人清單」，由 P5 改。

測試：vitest 新增 `features/personal/agenda.test.ts`（39 個：跨週、週日／週一邊界、時區、沒有日期、只有開始日、混排順序、摘要句、等我回覆的篩選）；E2E 新增 `my-work.spec.ts`（7 個：分組標題數量與待辦混排、390 寬看得到狀態與到期日、完成圈 + `Ctrl+Z` / 提示復原 + 狀態選單、待辦勾選與復原、等我回覆、空畫面按鈕、檢視他人唯讀）；`personal.spec.ts`、`date-picker.spec.ts` 依新版面更新（沒有刪測試）。另以 `BASE_PATH=/easytasks` 建置實際點過這一頁的導航（開任務、開待辦、等我回覆、切換成員、回到我的工作、重新整理），都留在 `/easytasks/me` 底下。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 657 / 52 檔、pytest 943、build）；`E2E_PORT=4022 npx playwright test` 135/135（retries 0、無 skip；新增 `my-work.spec.ts` 7 個）。以上為合併最新 `main`（含 `claude/ui-command`）後重跑的數字；合併前本分支單獨為 vitest 626、E2E 129/129。

已知限制：見設計文件 §10（「等我回覆」是近似；P1 合併前從空畫面新增的任務沒有負責人、不會出現在這一頁；一週固定週一到週日）。

## 介面大更新（方向 B）第 1 期：快速新增升級（2026-12-02，分支 `claude/ui-quickadd`）

使用者看過介面提案後決定做方向 B「我的工作優先」，七個待決事項採預設。本輪是第 1 期（P1），規格與截圖見 [docs/design/ui-b-p1.md](docs/design/ui-b-p1.md)、`docs/design/ui-b/p1-*.png`。純前端，沒有 migration、沒有新套件。

做了什麼：
1. **預設指派給自己**：頂欄的快速新增（`N`）建立的任務負責人是自己（原本是未指派）。輸入框下方的「指派給 我」標籤可以點掉變回未指派，連續新增時保持。
2. **看得懂開頭或結尾的日期、@人、#專案**：新增 `src/web/lib/quickParse.ts`（純函式）。日期一律呼叫日期選擇器的 `parseDateText`，沒有改 `DatePicker.tsx` / `dates.ts`；只從兩端往內剝、以空白分段，標題中間的字不動（「跟廠商確認明天的會議」維持原樣）。另外擋掉容易誤判的寫法（`3.5`、`-2`、昨天…），沒寫年份又過去超過 92 天的月日當成明年。
3. **標籤面板**：解析結果顯示為「到期 明天 12/03 ×」「指派給 晴恩 ×」「專案 國科會期末報告 ×」。點 ×：解析出來的 → 那幾個字留在標題；預設的「指派給 我」→ 未指派；預設專案 → 改用系統預設專案。`@` / `#` 符合好幾個時列出候選、不猜，沒選之前按 Enter 不建立；對不到的留在標題並提示。
4. **專案預設**：頁面的專案篩選 → 上次用快速新增建立任務的專案（localStorage `ts.quickadd.lastProject`）→ 後端預設（原行為）。這一項所有快速新增（含清單插入列、看板欄尾）都適用。
5. **輸入法**：組字中的 Enter 不送出（`isComposing`、`keyCode 229`、compositionstart / end 三重檢查）。
6. 面板用 portal 掛在 `body`（頂欄的堆疊層比詳情抽屜低，直接放會被蓋住）；Tab 可以進面板操作標籤；390 寬左右貼齊畫面。

7. **命令面板的「新增任務」改用同一套解析**（協調者指定，改 `features/command/CommandPalette.tsx` 的 `create` 動作）：`Ctrl+K` 輸入「明天 交週報」→ 選項顯示「到期 明天 12/03 · 指派給我」，建立出來到期日是明天。面板沒有標籤可以點，所以不唯一的 `@` / `#` 留在標題、整句只有日期時整句當標題（`planQuickCreate`）。

範圍：只有頂欄的全域實例開啟第 1–3 項（`QuickAdd` 的 `smart` 屬性，預設等於 `global`）；清單插入列、看板欄尾維持照所在群組 / 欄帶入。沒有改 `Header.tsx`、`AppShell.tsx`、`shell.css`。

測試：vitest 新增 `lib/quickParse.test.ts`（37 個：開頭、結尾、中間不解析、@ 不唯一與點選、# 前綴、多個指令、空白與全形符號、點掉後留在標題、跨年、專案預設順序、命令面板用的 `planQuickCreate`）；E2E 新增 `quick-add.spec.ts`（6 個：在個人清單輸入「明天 交週報」→ 我的任務多一件、到期日明天、負責人自己；中間不解析與點掉標籤；@ / # 唯一、不唯一、對不到、專案預設；輸入法組字；鍵盤操作、抽屜開著時面板不被蓋住、390 寬；命令面板新增任務帶入到期日 / 人 / 專案）。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 694 / 53 檔（本輪新增 37）、pytest 943、build）；`E2E_PORT=4021 npx playwright test` 141/141（已含 main 的命令面板與我的工作；retries 0、無 skip；新增 `quick-add.spec.ts` 6 個；`task-list.spec.ts` 有一處依新行為更新——頂欄快速新增的任務現在在自己的群組，不再出現「未指派」群組）。子路徑：`BASE_PATH=/easytasks` 建置後 headless 走過登入 → `/easytasks/me` 快速新增 → 面板「開啟」，網址前綴正確、沒有重複。設 `QUICKADD_SHOTS_DIR` 可重產 1280 / 390 截圖。

已知限制：沒有用空白隔開就不解析（「明天交週報」整句是標題）；專案標籤只能點掉、不能直接改選（要打 `#專案`）；「上次使用的專案」記在瀏覽器不跟帳號；一次只解析一個日期 / 人 / 專案。

## 介面大更新・方向 B 第 5 期：導覽重組、預設首頁、團隊近況（2026-12-02，分支 `claude/ui-nav`）

使用者看過提案頁後決定做方向 B「我的工作優先」，七個待決事項都採預設。這一節是第 5 期（代號 P5）；規格與**新舊網址對照表**見 [docs/design/ui-b-p5.md](docs/design/ui-b-p5.md)，截圖在 `docs/design/ui-b/p5-*.png`（1280 與 390 寬）。

做了什麼：
1. **側欄分四區**：我的（我的工作、通知）／團隊（任務、團隊近況、回報箱）／工具（工程追蹤、自動化）／管理（依權限；可收合、預設收起、進入管理頁自動展開、記住狀態）。任務的四個檢視改成「任務」底下固定的一行連結「清單 · 看板 · 月曆 · 甘特圖」，任何頁面都能一步到。側欄收成圖示時管理區是一個圖示加浮出選單；手機仍在漢堡選單裡。
2. **通知頁** `/inbox`：側欄「通知」是鈴鐺那份清單的整頁版，側欄顯示未讀數（與鈴鐺共用查詢）。鈴鐺照舊。
3. **團隊近況** `/team`：原「總覽」與原「團隊排程」原封不動變成兩個頁籤（`/team`、`/team/schedule`），新增 `features/team/` 只包外層；每個頁籤有自己的網址可分享。舊網址 `/insights` 轉到 `/team/schedule`（保留 query）。
4. **「目前無任務」降調**：改稱「可以接新任務」、中性色、統計列排到逾期與本週完成之後、成員區排到進行中之後；加入未滿 7 天（帳號建立時間）的成員不列，另放「剛加入」。後端只在 `GET /api/overview` 的成員多帶 `user.createdAt`，沒有資料表變更。
5. **預設首頁**：登入後與 `/` 都到「我的工作」；管理者以上可在「個人設定 → 登入後的首頁」改成「團隊近況」（存 localStorage，依帳號分開，只記在該瀏覽器）。404 / 沒有權限頁的按鈕改為「回到首頁」。
6. **延遲鏈**：不再是頂層檢視頁籤，入口在甘特圖頁右上；網址 `/tasks/delay-link` 不變，在該頁時頁籤列顯示「甘特圖 › 延遲鏈」。

測試：vitest 新增 `shell/nav.test.ts`、`lib/homePref.test.ts`、`features/team/tabs.test.ts`、`features/overview/memberGroups.test.ts`，更新 `sortMembers`、`presence`、`shortcuts`；pytest 更新 `test_overview.py`；E2E 新增 `ui-nav.spec.ts`（8 個：側欄分組與角色、圖示模式與手機選單、首頁與管理者改首頁、兩頁籤與舊網址、延遲鏈入口、可以接新任務與 7 天規則、通知頁、命令面板找得到新項目），既有 13 個 spec 依新名稱 / 路徑 / 管理區收合更新（沒有刪測試）；`tests/helpers/e2e.ts` 新增 `openAdminNav()` 等。E2E 固定帳號的建立時間改為 14 天前。

驗收數字（實測，合併最新 main 後）：`npm run check` 全過（lint、typecheck、vitest 713 / 57 檔、pytest 943、build）；`E2E_PORT=4024 npx playwright test` 149/149（retries 0、無 skip；已含同一波先合併的 P6 命令面板、P2 我的工作、P1 快速新增）。

子路徑實測：`BASE_PATH=/easytasks` 另建一份前端，headless 逐項點過側欄每一項、兩個頁籤、舊網址、延遲鏈入口、首頁設定、登出再登入、未登入開分享連結，46 項全過，沒有任何導頁跑出 `/easytasks/` 或出現重複前綴。

與 P6（命令面板）的接點：面板的「前往」清單讀 `shell/nav.ts` 的 `NAV_ENTRIES`（保留為不分區段的平面清單），新項目自動出現；延遲鏈已不在側欄，在 `features/command/model.ts` 的 `EXTRA_PAGES` 補一筆。`G` `O` 改到 `/team`。

已知限制：首頁設定只記在該瀏覽器；手機寬度下任務區頁籤列右側的控制項（含延遲鏈入口）要往右滑才看得到（原本就有，第二波手機外殼處理）；「我的工作」頁內標題由 P2 負責；`/` 不再是總覽（存了 `/` 書籤的人會先到我的工作，總覽在側欄「團隊近況」）。

## 介面大更新（方向 B）第 3 期：任務詳情減量（2026-12-02，分支 `claude/ui-drawer`）

使用者看過提案後決定做方向 B「我的工作優先」；這一期是其中的「任務抽屜減量」（桌面版）。改版前打開一件新任務，要捲大約兩屏才看得到描述與待辦清單，九個區塊全部攤開、討論區沒有留言也佔掉下半部。設計、和提案的差異、前後截圖見 [docs/design/ui-b-p3.md](docs/design/ui-b-p3.md)、`docs/design/ui-b/p3-*.png`。

做了什麼（只改 `tasks/TaskDrawer.tsx` 的版面與 `tasks.css`；各區塊元件內部不動，沒有資料表變更、沒有新 API、沒有新套件）：
1. **屬性只留三列**：負責人、到期日、專案。優先度、開始日、預估工時、進度與自訂欄位收進可展開的「更多屬性」；收合時那一列就是摘要，只列有填的值（例：「優先度 高 · 開始 11/24 · 工時 24 小時 · 進度 60%」），展開狀態記在瀏覽器。
2. **描述與待辦清單上移**到屬性區正下方，新任務首屏就看得到描述輸入區。
3. **「更多」**：依賴、相關任務、自動化、活動歷史各收成一列。**有內容的區塊自動展開並在標題顯示數量**（有依賴的任務不會漏看）；空的區塊展開後會記住「空的也常開」；有內容的區塊收起來只影響這一次；展開中的區塊被清空（移除最後一筆）時，這次開抽屜期間保持展開。數量沿用各區塊原本的查詢（同一個查詢鍵，一次請求），都在 `isTaskDetailOf` 範圍內並受 `useDrawerActive()` 控制。
4. **討論區**：沒有留言時只有一列輸入框（「寫下想法、疑問或筆記…」），聚焦後才展開完整討論區、焦點直接在輸入框；沒有留言時不查詢討論串。有留言或有未送出的草稿時直接顯示完整討論區。`DiscussionSection` 為此多一個選用參數 `startOpen`（沒傳時行為不變）。
5. 新增純函式 `tasks/drawerSections.ts`（展開規則、摘要）；E2E 共用操作 `tests/helpers/drawer.ts`、可操作元件計數 `tests/helpers/drawerMetrics.ts`。
6. 順手修掉 E2E 抓到的兩個舊問題（都與這次改版無關，已用舊版抽屜的程式重現確認）：(a) 移除依賴後，只要任務清單的重抓比依賴慢，「已移除依賴」的復原提示與復原紀錄就會不見（完整 E2E 因此偶發失敗過一次）——`delay-link/DependenciesSection.tsx` 改用 `mutateAsync().then()`；(b) 開抽屜後 600ms 內就刪除任務時，討論區的「標記已讀」會打到已刪除的任務而得到 404——抽屜非使用中就不送（`DiscussionSection.tsx`）。

測試：vitest 新增 `drawerSections.test.ts`（14 個：展開規則、偏好、各型別自訂欄位的摘要）；E2E 新增 `task-drawer-layout.spec.ts`（6 個：移除最後一筆依賴時區塊留在原地且復原提示不會不見（刻意讓清單回應變慢）；新任務首屏看得到描述且可操作元件 ≤ 30、三種視窗尺寸含 390 寬不破版；更多屬性的摘要與記住展開；有依賴 / 相關任務 / 自動化時自動展開並顯示數量、即時更新；討論區一列 → 展開、草稿；刪除全展開的任務沒有 404）。既有 E2E 依新版面調整 6 個檔（`task-list`、`task-relations`、`delay-link`、`automations`、`task-discussion`、`review-fixes`：要操作收合的區塊時先展開、空討論區改為驗證一列輸入框），沒有刪除任何測試。

驗收數字（實測，已合併最新 main（含同一波的 `claude/ui-command`、`claude/ui-mywork`、`claude/ui-quickadd`、`claude/ui-nav`）後重跑）：`npm run check` 全過（lint、typecheck、vitest 727 / 58 檔、pytest 943、build）；`E2E_PORT=4023 npx playwright test` 155/155（retries 0、無 skip）。新任務 1280×900 首屏可操作元件 22 → 18、整個抽屜 32 → 19（提案的驗收條件是 30 個以下），描述從「不在首屏」變成在首屏（1280×720、390×844 亦同）。另以 `BASE_PATH=/easytasks` 建置後 headless 實際操作抽屜（開啟、展開區塊、點抽屜內連結、展開討論區、關閉），網址都在子路徑下、沒有 console error。

已知限制：自動化規則列的「已刪除」提示與 (a) 是同一種寫法（清單重抓較慢時提示可能不出現，規則仍會刪除），這次沒有動；有留言時討論區仍固定佔視窗高度的 42%（這一期沒有動討論區本身的大小，留給第 4 期手機全螢幕詳情一起處理）；展開偏好存在瀏覽器，換電腦後回到預設；用 Tab 經過那一列討論輸入框也會展開討論區。

## 介面大更新（方向 B）第 7 期：載入速度與空畫面（2026-12-02，分支 `claude/ui-perf`）

提案「選做」裡的兩項，加一個小修正。設計、bundle 數字表、空畫面對照表與截圖見 [docs/design/ui-b-p7.md](docs/design/ui-b-p7.md)、`docs/design/ui-b/p7-*.png`。沒有資料表變更、沒有新 API、沒有新套件。

做了什麼：
1. **進入時才載入**：`routes.tsx` 把 16 頁（看板、月曆、甘特圖、延遲鏈、團隊近況兩個頁籤、回報箱、個人設定、工程追蹤、自動化、六個管理頁）改用新的 `lib/lazyPage.tsx`（`React.lazy` + `Suspense`，載入中顯示骨架）。首頁那一包只留登入、我的工作、通知、任務清單、任務詳情與外框。首頁初次載入的 JS：gzip 407.8 → 305.8 kB（−25%）、未壓縮 1,329.5 → 965.7 kB（−27%）；主 chunk 1,329.5 → 672.8 kB（−49%）。
2. **背景預抓**：一般成員會用到的 10 頁在開站後、瀏覽器閒下來時一頁一頁抓好（`preloadLazyPages()`，`main.tsx` 呼叫）；管理頁不預抓；開了「節省流量」不預抓。這樣點進去不用等，部署後還開著的舊分頁也多半不受影響。
3. **載入失敗的畫面**：程式檔抓不到時（網站剛更新、網路中斷）顯示「這個頁面沒有載入成功」＋「重新整理」，側欄與頂欄都還在。
4. **樣式順序**：拆檔後共用元件的 CSS 會排到全域樣式前面（日期輸入框的內距會被蓋掉），所以 `ui/date.css` 改由 `styles/index.css` 匯入、`vite.config.ts` 設 `cssCodeSplit: false`（樣式維持單一檔）、`index.html` 固定 cascade layer 的先後。規則寫在 `main.tsx` 的註解與設計文件 §2.4。
5. **空畫面的主要按鈕**：清單、看板、月曆、甘特圖、團隊近況沒有任務時顯示「新增任務」（`features/tasks/NoTasksYet.tsx`，叫出頂欄快速新增；清單是跳到下方輸入列）；回報箱「寫一則回報」、自動化「新增規則」、工程追蹤「新增問題」「從 git worktree list 登記」。沒有對應權限的人只看到一句說明。「我的工作」是第 2 期做的，沒有動。
6. **刪除自動化規則的提示**：`automations/RuleRow.tsx` 改用 `mutateAsync().then()`。實際會出問題的時機是「刪除的回應還沒回來，規則清單就先重抓」（回到分頁、連線中斷時的定時重抓），這一列先卸載、回呼不執行；清單重抓比較慢本身不會觸發（這支刪除成功後不等清單）。兩種情境都放進回歸測試，前一種在拿掉修正時會失敗（已確認）。規則列沒有「復原」，這次沒有加。

測試：E2E 新增 `tests/e2e/ui-perf.spec.ts` 6 個（延遲載入與樣式順序、載入失敗畫面與重新整理後恢復、四個任務檢視的空畫面按鈕、沒有權限時沒有按鈕、回報箱 / 自動化 / 工程追蹤的按鈕、刪除規則的提示）；既有 E2E 沒有刪也沒有改。

驗收數字（實測）：`npm run check` 全過（lint、typecheck、vitest 727 / 58 檔、pytest 943、build）；`E2E_PORT=4027 npx playwright test` 161/161（retries 0、無 skip）。子路徑：`BASE_PATH=/easytasks` 建置＋後端（只綁 127.0.0.1）＋ headless，16 個延遲載入的頁面各以「直接開網址」與「站內導航」進一次，32 次全部正常，沒有 404、沒有 console error，程式檔都從 `/easytasks/assets/` 取得。

和交辦不同的地方：延遲載入的範圍多了看板、月曆、團隊近況、回報箱、個人設定——只做交辦列的那幾頁只能省 12%（甘特圖的時間軸被團隊近況共用，拆不出去），多做這幾頁才到 25%，代價以背景預抓補上。

已知問題：(a) **後端與 nginx 範例都沒有開壓縮**，152 若沒有另外設定，實際下載的是未壓縮大小（首頁 0.97 MB，開壓縮後約 0.31 MB）；這次沒有碰 152，無法確認，確認與設定方式見設計文件 §5 與 HANDOFF §11 第 4b 點。(b) 主 chunk 仍有 672.8 kB，剩下的大塊是 react-dom、react-router 與任務清單 / 任務詳情；任務詳情掛在外框上（這一波由手機外殼那一期負責），沒有動。(c) 手機外殼若把頂欄快速新增收起來，空畫面的「新增任務」要改成開底部面板：改 `lib/quickAddFocus.ts` 的 `focusGlobalQuickAdd()` 一處即可。

## 介面大更新（方向 B）第 4 期：手機外殼（2026-12-02，分支 `claude/ui-mobile`）

方向 B 的最後一塊：寬度小於 768px 時換成手機專用的外殼。提案量到「在手機上把一件任務標成完成要點 6 次」，目標是 1 次。設計、和提案的差異、截圖見 [docs/design/ui-b-p4.md](docs/design/ui-b-p4.md)、`docs/design/ui-b/p4-*.png`。沒有資料表變更、沒有新 API、沒有新套件；**768px 以上的版面不變**（唯一共用的改動是第 8 點的討論區高度）。

做了什麼：
1. **底部分頁列**（`shell/BottomNav.tsx`）：我的 / 任務 / ＋ / 通知 / 更多。任務回到上次用的檢視；通知帶未讀數（與鈴鐺同一個查詢）；目前所在的那一格有選中態；iPhone 底部橫條留白（`viewport-fit=cover` + `env(safe-area-inset-bottom)`）。側欄與漢堡選單在手機不再出現。
2. **「更多」選單**（`shell/MoreDrawer.tsx`）：從右側滑出，搜尋（開命令面板）、團隊近況、回報箱、工程追蹤、自動化、管理（依權限、預設收起）、個人設定；讀的是 `shell/nav.ts` 同一份清單。有可復原的動作時底部多一列「復原：…」。
3. **手機頂欄**：只留頁面標題、鈴鐺、頭像。搜尋搬進「更多」；快速新增框改成「＋」；復原 / 重做與在線成員的按鈕收起來（元件仍掛載：復原衝突對話框、回報自己的動態照常運作）。
4. **「＋」新增面板**（`shell/AddSheet.tsx`）：從底部滑出、輸入框全寬，重用 `QuickAdd` 的解析（新增 `sheet` 模式：標籤排在輸入框下方、「建立」鈕、專案標籤可點開改選）。「明天 交週報」→ 到期日明天、指派給自己。✕、Esc、點背景、返回鍵都能收；建立後自動收起並跳出「已建立 · 開啟」。快捷鍵 `N` 與各頁空畫面的「新增任務」經由 `lib/quickAddFocus.ts`，在手機也是開這個面板。
5. **任務詳情全螢幕**：左上「‹ 返回」取代 ✕；狀態是一排大按鈕（開詳情一次、點狀態一次，兩次點擊改好）；內部結構沿用第 3 期，只把列高與點擊區調到 44px。
6. **任務清單卡片列**（`features/tasks/ListCards.tsx`）：每張卡有完成圈、標題、狀態、到期日、負責人、專案；點卡片開詳情，點完成圈直接完成並跳出「已完成 · 復原」。分組 / 排序 / 篩選沿用清單頁的網址參數。完成後的提示與「我的工作」共用 `features/tasks/useStatusChange.ts`。
7. **任務區的頁籤列與篩選列**：右側控制項（分組、顏色、月 / 週、延遲鏈入口、顯示依賴、時間刻度）收進頁籤列右端的「⋯」，不用再橫向捲動；篩選列收成一列（搜尋框＋「篩選」＋結果數），點開才展開四個下拉，已套用條件時預設展開並標示項數。
8. **討論區高度跟著留言多寡**（第 3 期留下的問題）：視窗高度的 42% 從固定高度改成上限。一則留言時 336px → 約 200px（1280×800），留言多了才長到上限。桌面與手機都適用。
9. **月曆的未排程提醒**（使用者特別要求）：手機在月曆正上方顯示「還有 N 件沒排日期」，點開是清單，每列一顆「排入日期」（開啟與桌面相同的日期面板；可復原）。全部排好後提醒消失。桌面的未排程側欄沒有變。
10. **螢幕鍵盤**（`lib/keyboardInset.ts`）：量出版面底部被鍵盤蓋住多少（visual viewport），新增面板與全螢幕詳情的底部墊高到鍵盤上緣，分頁列在鍵盤開著時收起；舊版 Android 的行為另外處理。
11. **點擊區 44px**：上面新增或改過的手機元件都量過；我的工作列上的狀態徽章與書籤、頁首按鈕、通知頁的切換也補足（外觀不變）。

合併 main（含同一波的 `claude/ui-perf`）時配合的事：空畫面的「新增任務」統一走 `focusGlobalQuickAdd()`，手機寬度時改開新增面板（原本放在外框裡的替身元素拿掉了）；新增面板的開關搬到 `lib/addSheet.ts`；`ListPage.tsx` 的 import 衝突兩邊都保留。

測試：vitest 新增 `shell/bottomTabs.test.ts`、`lib/keyboardInset.test.ts`（共 11 個）；E2E 新增 `tests/e2e/mobile-shell.spec.ts`（11 個，390 × 844：分頁列導航與選中態、更多選單依權限、新增面板與解析、我的工作一次點擊完成、清單卡片完成與復原、全螢幕詳情改狀態與返回、頁籤列「⋯」、篩選列、月曆未排程提醒、討論區高度、模擬鍵盤彈出；最後一個以 1280 寬確認桌面版沒變並測 768 / 767 的切換）與共用動作 `tests/helpers/mobile.ts`。既有 E2E 依新行為更新 3 處（沒有刪除任何測試）：`ui-nav`（手機漢堡選單 → 底部分頁列＋更多選單）、`command-palette`（390 寬的搜尋入口 → 更多選單）、`quick-add`（390 寬的頂欄快速新增 → 新增面板）。

驗收數字（實測，已合併最新 main 後重跑）：`npm run check` 全過（lint、typecheck、vitest 738 / 60 檔、pytest 943、build）；`E2E_PORT=4026 npx playwright test` 172/172（retries 0、無 skip）。子路徑：`BASE_PATH=/easytasks` 另外建置＋後端（只綁 127.0.0.1）＋ 390 寬 headless，逐項點過底部分頁列五格、新增面板建立任務、全螢幕詳情開啟與返回、「更多」選單的每一項（一般成員 5 項＋搜尋跳頁；超級管理員的管理區 6 項）、頁籤列「⋯」的延遲鏈入口、重新整理，共 31 項檢查全部正確，36 次導頁都在 `/easytasks/` 底下、沒有前綴重複、沒有 404、沒有 console error。

`delay-link.spec.ts` 的偶發失敗：第 3 期提過曾有一次原因不明的失敗（頁面停在 `?task=3`、搜尋條件不見）。這一期跑了兩次完整 E2E，另外把 `delay-link.spec.ts` 連跑 8 輪（24 個），**都沒有再出現**，所以沒有重現、也沒有查到根因。讀程式時排除了幾條路（會自動改寫網址參數的只有篩選列的搜尋延遲寫入，它在輸入框內容與網址一致時不會動作），沒有找到會無故拿掉搜尋條件的地方。之後若再出現，請保留 `test-results/` 裡那一次的 `error-context.md`（看當時在哪一頁、哪一步）。

已知限制：重做在手機沒有入口；在線成員頭像在手機頂欄不顯示；新增面板建立後會收起（連續新增要再按一次「＋」）；看板 / 甘特圖 / 月曆的內部在手機沒有重做，它們的小按鈕不一定有 44px；鍵盤避讓只能用模擬的方式自動測試，沒有在實機上逐一驗證；任務詳情仍在主要的程式包裡（沒有改成延遲載入）。
