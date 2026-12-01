# 日期選擇與到期日顯示（claude/date-picker）

全站的日期輸入統一成一個共用元件，並把「到期日有沒有過期」用同一套語意顏色標在所有顯示到期日的地方。

- 程式：`src/web/lib/dates.ts`（純邏輯）、`src/web/ui/DatePicker.tsx`（`Calendar`、`DatePanel`、`DateInput`）、`src/web/ui/DueDate.tsx`、`src/web/ui/date.css`
- 測試：`src/web/lib/dates.test.ts`、`src/web/ui/DatePicker.test.tsx`（vitest）、`tests/e2e/date-picker.spec.ts`（Playwright）

## 1. 改版前的狀況（2026-12-01 實測）

全站共 9 處日期輸入，全部是原生 `<input type="date">`，散在各功能自己寫：

| 位置 | 檔案 | 改版前 |
| --- | --- | --- |
| 任務清單就地編輯（開始日 / 到期日 / 自訂日期欄） | `tasks/fields.tsx` DateEditor | Popover 內原生 date + 「清除」 |
| 任務詳情抽屜（同上，共用 FieldEditor） | `tasks/fields.tsx` | 同上 |
| 甘特圖「排入日期」 | `gantt/DatePopover.tsx` | 兩個原生 date |
| 匯報報告期間 | `personal/ReportDialog.tsx` | 兩個原生 date（包在 `<label>` 內） |
| 個人待辦詳情到期日 | `personal/TodoInspector.tsx` | 原生 date + 外部清除鈕 |
| 問題回饋編輯 / 排入日期 | `feedback/FeedbackDialogs.tsx` | 原生 date |
| 稽核紀錄自訂區間 | `audit/AuditPage.tsx` | 原生 date |

快速新增、看板、延遲鏈、行事曆沒有日期輸入（行事曆用拖曳排程，不在本次範圍）。

實際操作（Playwright，Chromium）發現的問題：

1. **格式跟著瀏覽器語系走**：同一個欄位在英文語系顯示 `12/08/2026`（月 / 日 / 年），中文語系是 `2026/12/08`，不同電腦看到的不一樣，容易誤讀。
2. **月曆週日起始、沒有快捷選項**：排「明天」「下週一」要開月曆數格子。
3. **不能打字**：只能逐段輸入數字，不能打「明天」「12/5」。
4. **開始 / 到期日沒有互相參照**：選到期日時看不到開始日在哪，選到早於開始日的日期才報錯。
5. **原生月曆在 Popover 內的位置不受控**；行動寬度下原生控制項很窄。
6. **到期日顏色不一致**：清單只標逾期，沒有「今天到期」；看板有今天色；甘特圖、總覽只標逾期且總覽不排除已完成；詳情抽屜只寫「（已逾期）」不知道幾天。

前後截圖：`before-*.png` / `after-*.png`（驗收時存於 scratchpad `shots/`，見 PROGRESS 本輪紀錄）。

## 2. 參考（Linear / Notion / ClickUp）與取捨

| 做法 | 採用？ | 理由 |
| --- | --- | --- |
| 可直接打字、自然語言（Linear「tomorrow」「next fri」、Notion `@` 日期） | ✅ 中文版 | 實驗室成員最常用的是「明天」「下週五」「+3」，解析成本低（純函式，無套件） |
| 快捷選項（ClickUp：Today / Tomorrow / Next week…） | ✅ 4 個 | 今天、明天、下週一、一週後；再多會擠壓月曆，且「下週末」等在此產品少用 |
| 輸入時即時預覽解析結果（Linear） | ✅ | 「按 Enter 套用：2026/12/11（週五）· 10 天後」，打錯時顯示可接受的寫法 |
| 週一起始、週末底色、今天標記 | ✅ | 台灣工作週慣例；今天以 accent 色 + 底部小點標示 |
| 開始 / 到期區間標示 | ✅ | 編輯任一端時月曆標出區間，另一端以外的日期不可點 |
| 時間（時：分） | ❌ | 資料模型只有日期 |
| 重複規則、提醒 | ❌ | 沒有對應功能，屬另案（自動化規則由其他軌道處理） |
| 雙月曆區間選擇器 | ❌ | 兩個欄位 + 區間標示已足夠，雙月曆在窄螢幕放不下 |

## 3. 元件

### 3.1 值與時區

- 值一律是**本地日期字串** `YYYY-MM-DD`，`''` 代表未設定。
- 運算全部走 `new Date(y, m-1, d)` 與 date-fns（`addDays`、`startOfWeek({ weekStartsOn: 1 })`），**不使用** `toISOString()` 或 `new Date('YYYY-MM-DD')`（兩者是 UTC，台灣時區會差一天）。
- 不合法日期（2026-02-30）視為無法解析。

### 3.2 `DateInput`（表單欄位）

- 外觀：`ui-input` 文字框（顯示 `2026-12-05`，與後端格式一致、不受瀏覽器語系影響）＋右側星期（「六」）＋月曆圖示鈕。
- 可及性：`type="text"`（role textbox），接受 `id` / `aria-label` / `aria-describedby` / `invalid`，可直接放進 `Field`；`aria-haspopup="dialog"`、`aria-expanded`。
- 開啟：點輸入框（焦點留在輸入框，可繼續打字）、點月曆鈕或按 `↓`（焦點進月曆）。
- 打字：完整日期（`2026-12-05`、`2026/12/05`）**打完立即生效**（與原生 date input 一致，也讓既有 E2E 的 `fill()` 照常運作）；其他寫法按 `Enter` 或離開欄位時解析；看不懂 → Enter 時標紅不送出、離開時回復原值。
- `Esc`：面板開著 → 只關面板並把焦點還給輸入框（不會連帶關掉外層對話框 / 甘特 Popover）；有未送出的草稿 → 回復。
- `clearable`（預設 true）：清空文字或按「清除日期」送出 `''`。報告期間、排入日期等必填欄位設 `false`。
- `min` / `max`：只限制月曆**可點**的日期；打字的值照樣送出，交給呼叫端驗證並顯示錯誤（例如甘特「到期日不可早於開始日」）。
- 面板用 HTML `popover="manual"`（top layer）＋ `position: fixed` 自行定位：不會被抽屜、表格、`overflow` 容器裁切，在原生 modal `<dialog>` 之上也能操作；下方空間不夠時翻到上方，左右夾在視窗內。面板仍是輸入框的 DOM 後代，所以外層「點外面關閉」的判斷不受影響。

### 3.3 `DatePanel`（面板內容，就地編輯直接用）

由上到下：〔文字輸入（僅就地編輯）〕→ 解析預覽 → 快捷選項 4 格（附星期）→ 月曆 → 「清除日期」。

清單 / 抽屜的 DateEditor 直接把 `DatePanel` 放進既有的 `tasks/Popover`：開啟時焦點在文字框且全選，可直接打字；`↓` 進月曆；點日期 / 快捷 / Enter 即送出並關閉；`Esc` 取消（沿用 Popover）。開始日 ↔ 到期日的檢查（`checkDateRange`）不變。

### 3.4 `Calendar`（月曆格）

- 週一起始、固定 6 週 42 格（換月高度不跳）；表頭「一 … 日」，週末欄底色；月外日期淡色。
- 今天：accent 文字 + 底部小點，`aria-current="date"`，aria-label 加「（今天）」。
- 選取：accent 實心；`aria-selected`。區間：accent-soft 底，兩端描邊。超出 min / max：`aria-disabled`、淡色、不可點。
- 鍵盤（roving tabindex，只有一格可 Tab）：`←→` ±1 天、`↑↓` ±1 週、`PageUp/PageDown` ±1 月（加 `Shift` ±1 年）、`Home/End` 週一 / 週日、`T` 跳到今天、`Enter/Space` 選取。
- ARIA：`role="grid"`（aria-label 為「2026 年 12 月」）→ `row` → `gridcell`（button）。
- 窄螢幕（≤ 480px）日期格高 40px（觸控目標）。

### 3.5 文字解析（`parseDateText`）

| 寫法 | 例 |
| --- | --- |
| 完整日期 | `2026-12-05`、`2026/12/5`、`2026.12.5`、`20261205`、`2026年12月5日` |
| 今年 | `12/5`、`12-05`、`12月5日` |
| 本月 | `15號`、`15日` |
| 相對 | `今天`、`明天`、`後天`、`大後天`、`昨天`、`today`、`tomorrow` |
| 星期 | `週五` / `星期五` / `禮拜五`（本週那天，已過則下週）、`本週一`、`下週五`、`下下週一`、`下週`（= 下週一） |
| 位移 | `+3`、`-2`、`+2w`、`+1m`、`3天後`、`2週後`、`1個月後`、`3天前` |
| 其他 | `月底`、`下個月` |

## 4. 到期日顯示（逾期 / 今天到期）

共用語意（`lib/dates.ts` 的 `dueState` / `dueAttrs`，元件 `ui/DueDate`）：

| 狀態 | 條件 | 顏色 token | 補充文字 |
| --- | --- | --- | --- |
| `overdue` 已逾期 | 未完成 且 到期日 < 今天 | `--color-status-overdue-text` | 「已逾期 N 天」 |
| `today` 今天到期 | 未完成 且 到期日 = 今天 | `--color-warning-text` | 「今天到期」 |
| `normal` | 其他（含已完成、未設定） | 原本的文字色 | — |

- 「已完成」：任務 = 狀態分類為 `done`；個人待辦 = `done` 或 `cancelled`。已完成的任務不標逾期。
- 元素一律帶 `class="ui-due"` 與 `data-due="overdue|today|normal"`；顏色規則寫在 `ui/date.css`（`.ui-due[data-due=…]`，specificity 0-2-0，蓋過各功能自己的文字色），只用語意 token，不寫死色碼——token 由視覺軌道調整時會自動跟著變。
- 短格式（清單格、個人清單）：顏色＋`title`＋螢幕閱讀器文字「，已逾期 3 天」；長格式（詳情抽屜、待辦詳情唯讀）：`2026/11/28（週六） 已逾期 3 天`。

套用位置：

| 位置 | 做法 |
| --- | --- |
| 任務清單到期日欄、詳情抽屜 | `FieldDisplay` → `DueDate`（抽屜用長格式；其他日期欄也改顯示星期） |
| 看板卡片 | 既有 `dueDisplay`（逾期膠囊、「今天」文字）不變，補 `data-due` 與 title |
| 個人清單 `/me`：指派任務、自由待辦 | `DueDate`（保留原短格式文字） |
| 待辦詳情（唯讀檢視他人時） | `DueDate` 長格式 |
| 甘特圖左欄「起–訖」 | `dueAttrs`：整段文字依到期日上色，Tooltip 顯示「已逾期 N 天 / 今天到期」 |
| 總覽成員卡「進行中」到期日 | `dueAttrs`（新增今天到期色） |

行事曆（問題回饋頁）的任務 chip 本身就放在到期日那一格，維持原本只標逾期。

## 5. 測試

- vitest：`dates.test.ts`（解析 35 例、跨月 / 閏年、週一起始月曆、快捷選項、到期語意）、`DatePicker.test.tsx`（以 `renderToStaticMarkup` 檢查月曆結構與 ARIA、min/max、區間、DateInput 屬性、DueDate 三種狀態）。專案 vitest 為 node 環境（無 jsdom），互動行為由 E2E 覆蓋。
- E2E `date-picker.spec.ts`：四處的到期日語意（清單、看板、個人、甘特）＋顏色確實不同於內文；就地編輯打「明天」Enter、看不懂的字不送出、`↓` 進月曆 `→` `Enter`、快捷「下週一」、清除；抽屜長格式含星期與逾期天數；匯報報告對話框內 DateInput（面板在 modal 之上可操作、Esc 只關面板、`-7` Enter、月曆鈕 → 鍵盤選日）。
- 既有 E2E：`task-list.spec.ts` 原本以 `input[type="date"]` 定位，改為 `getByRole('textbox', { name: '開始日' | '到期日' })`；其餘（甘特、個人、回饋）用 label / role 定位，不需改。

## 6. 已知限制 / 之後可做

- 只有日期、沒有時間；沒有「重複」。
- 快捷選項固定 4 個，未依欄位調整（例如開始日也可能想要「今天」以外的「本週一」）。
- 延遲鏈頁的「預計 / 延後」日期與依賴選單的日期提示仍是純文字，未套用逾期色（那裡的語意是「延後」，另有琥珀色標示）。
- 稽核紀錄「從 / 到」沒有互相驗證（只在月曆限制可點範圍），沿用原本行為。
