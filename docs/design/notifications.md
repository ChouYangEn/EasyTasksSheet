# 設計規格 — 通知串聯第一期（Email + 頻道 webhook）

> 目的：成員被指派任務、被 @ 提及、自己相關的任務有新留言時**收到 Email**；管理員可以另外把通知**貼到聊天頻道**
> （Discord、Slack、Teams、Google Chat、通用 JSON webhook）；自動化規則可以把「通知成員」「貼到頻道」當成動作。
> 不需要任何人「登入 Google」：超級管理員在後台填一次寄信設定或 webhook 網址就能運作。
>
> 研究報告全文：[../research/integrations.md](../research/integrations.md)（第 5 節是本期範圍）。

## 1. 範圍

**本期完成**

- 通用 SMTP 寄信（全站一組設定，後台填寫、可寄測試信）；介面以「專用 Gmail + 應用程式密碼」為範例，也能填臺大或其他 SMTP。
- 頻道 webhook：Discord、Slack、Microsoft Teams（Workflows）、Google Chat、通用 JSON（Standard Webhooks HMAC 簽章），可發測試訊息。
- 成員 `users.email`（自己在個人設定填，或成員管理代填）與每人通知偏好：**即時**（預設，同任務 2 分鐘內合併）/ **每日摘要** / **關閉**，可逐項關閉事件、選摘要時間。
- 發送佇列（outbox）＋背景發送迴圈、重試、合併、防洪（每人每小時 20 封、全站每天 300 封，超過轉摘要）、發送紀錄頁與手動重送。
- 自動化規則的兩個動作：`notify_users`（通知成員）、`post_to_channel`（貼到頻道）。
- 「附上留言內文」全站開關（預設關閉）。

**不做（第二期候選，見 §14）**：Telegram、ntfy、LINE、關注者（watcher）、免登入退訂連結、iCal、incoming webhook、各家郵件服務的專屬 API。

## 2. 介面

| 位置 | 內容 |
| --- | --- |
| 個人設定 `/settings`「Email 通知」卡片 | Email、寄送方式（即時 / 每日摘要 / 關閉）、每日摘要時間、要通知我的事（五個勾選）、「寄測試信給我」（每人 10 分鐘 3 次） |
| 成員管理（新增 / 編輯成員） | 「Email」欄，管理者可代填；全員可見的成員清單（`/api/users`）**不含** email |
| 通知與串聯 `/admin/integrations`（側欄「通知與串聯」，需 `integrations.manage`，預設只有超級管理員） | 今日用量、寄信設定（預設值按鈕：Gmail / 臺大 NTU Mail / 自訂；寄測試信）、通知內容（附上留言內文開關）、聊天頻道（新增、發測試訊息、停用、編輯、刪除）、發送紀錄（篩選、重送失敗的） |
| 自動化規則的動作 | 「通知成員（Email）」：通知誰（負責人、建立者、討論區參與者、討論區被提及的人、某角色、指定成員）＋選填訊息；「貼到頻道」：選頻道＋選填訊息 |

新卡片照 [ui-polish.md](ui-polish.md) §8：白底卡片加 `box-shadow: var(--shadow-xs)`、只用 `src/web/ui` 元件與語意 token、必讀的次要文字用 `--color-text-secondary`。

## 3. 設定教學

### 3.1 寄信（SMTP）

**建議：新開一個實驗室專用的 Gmail 帳號**，不要用個人帳號（個人帳號改密碼時所有應用程式密碼都會失效，寄件人也會顯示成那個人）。

1. 用新帳號登入 Google →「管理你的 Google 帳戶」→「安全性」→ 開啟**兩步驟驗證**（沒有開就看不到應用程式密碼）。
2. 開啟 <https://myaccount.google.com/apppasswords>（或在帳戶頁搜尋「應用程式密碼」）→ 名稱填「EasyTasks」→ 建立 → 畫面顯示 16 碼密碼（`abcd efgh ijkl mnop`，只顯示一次）。
3. 用超級管理員登入 EasyTasks → 側欄「通知與串聯」→ 寄信設定按 **Gmail**（自動填 `smtp.gmail.com`、587、STARTTLS）。
4. 帳號填完整的 Gmail 地址、密碼貼上 16 碼（空白可留可不留，系統會去掉）、寄件地址同 Gmail 地址、寄件人名稱可用「EasyTasks 通知」→ 儲存。
5. 「寄測試信到」填自己的信箱 →「寄測試信」→ 到收件匣（第一次可能在垃圾郵件匣）確認。

注意：Gmail 個人帳號每天約 500 封上限，所以全站預設上限 `NOTIFY_DAILY_CAP=300`。學校 / 公司的 Google Workspace 帳號可能被管理員關閉應用程式密碼。
失敗訊息「SMTP 帳號或密碼錯誤」通常是填了 Google 帳號密碼而不是應用程式密碼。

**臺大 NTU Mail**：按「臺大 NTU Mail」（`mail.ntu.edu.tw`、587、STARTTLS；或手動改 `smtps.ntu.edu.tw`、465、SSL），帳號密碼是計中帳號。
缺點：這組密碼同時是校內其他系統的登入密碼，存在 server 上風險較高；寄信上限沒有公開文件。

**其他 SMTP**（Resend、Brevo、學校或公司的轉信主機）：按「自訂」填主機、埠與加密方式。「不加密」只給本機轉信或測試，且不可填密碼。

### 3.2 聊天頻道

在「通知與串聯 → 聊天頻道 → 新增頻道」選種類、取名、貼網址 → 新增 →「發測試訊息」。網址本身就是密鑰，儲存後加密、不再顯示（只顯示主機與最後 4 碼）。

| 種類 | 取得 webhook 網址 |
| --- | --- |
| Discord | 頻道設定（齒輪）→ 整合 → Webhook → 新 Webhook → 選頻道 → 複製 Webhook 網址（`https://discord.com/api/webhooks/…`） |
| Slack | <https://api.slack.com/apps> → Create New App（From scratch）→ Incoming Webhooks 開啟 → Add New Webhook to Workspace → 選頻道 → 複製（`https://hooks.slack.com/services/…`） |
| Microsoft Teams | 舊的 Incoming Webhook connector 已於 2026 年 5 月停用。改在頻道「…」→ Workflows → 範本「Post to a channel when a webhook request is received」→ 選團隊與頻道 → 完成後複製網址。流程綁在建立者帳號上，那個人離開後要換擁有者 |
| Google Chat | 需要 Google Workspace（Business / Enterprise）帳號。聊天室名稱 → 應用程式與整合 → Webhook → 新增 → 複製（`https://chat.googleapis.com/v1/spaces/…`） |
| 通用 JSON webhook | 任意 https 端點（n8n、Make…）。需要**簽章密鑰**（至少 16 字元，可按「隨機產生」，請先複製保存）。每次 POST 帶 `webhook-id`、`webhook-timestamp`、`webhook-signature: v1,<base64(HMAC-SHA256(key, "{id}.{timestamp}.{body}"))>`；`whsec_` 開頭的密鑰以 base64 解碼後當 key（[Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks)） |

通用 webhook 的內容：

```jsonc
{
  "type": "task.assigned",            // 一次只有一件事時是 task.<event>；合併多件時 task.updates；測試訊息 test
  "timestamp": "2026-12-01T08:00:00Z",
  "id": "msg_…",                      // 同 webhook-id
  "data": {
    "task": { "id": 12, "title": "整理實驗數據", "status": "進行中", "statusCategory": "doing",
              "assignee": "王小明", "project": "預設專案", "dueDate": "2026-12-05", "priority": "high",
              "url": "https://140.112.180.152/easytasks/tasks/list?task=12" },
    "events": [ { "event": "assigned", "at": "…Z", "actor": "李小華", "text": "李小華 把這個任務指派給你" } ]
  }
}
```

接收端驗證簽章（Node 範例）：
`createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${rawBody}`).digest('base64')`，前面加 `v1,` 後與標頭比對。

## 4. 事件與收件人

| 事件 | 觸發 | 收件人 | 預設 |
| --- | --- | --- | --- |
| `assigned` | 建立任務時已有負責人，或負責人換成另一個人（含自動化改的） | 新的負責人 | 開 |
| `mentioned` | 新留言的 @；編輯留言時**新增**的 @；自動化系統留言的 @ | 被提及的人 | 開 |
| `commented` | 任務有新留言（回覆寫「在討論串回覆」） | 負責人、建立者、同一討論串發過言的人 | 開 |
| `completed` | 狀態從非完成類變成完成類 | 建立者、負責人 | 關 |
| `due` | 每日摘要時間 | 負責人（今天到期或已逾期、未完成的任務） | 開（只出現在每日那一封） |
| `rule` | 自動化規則的「通知成員」 | 規則設定的對象 | 不受逐項勾選影響，但「關閉」有效 |

共用的過濾規則（純函式 `notify.filter_recipients`）：

1. 排除動作者本人（自己改的不通知自己）。自動化的「通知成員」**不**套用這條（規則就是要通知這些人）。
2. 排除停用帳號、沒有 email、`email_mode = off`、把該事件關掉的人。
3. 同一則留言已收到「提及」的人不再收「新留言」。
4. **批次來源不通知**：JSON 匯入、sync-push、稽核還原、整站搬家包還原、CLI。通知只掛在任務 API 的建立 / 修改（經自動化引擎的事件匯流）與留言 API 的建立 / 編輯，批次路徑本來就不經過那裡。
5. 任務已軟刪除時不寄（寫入與發送時都檢查）。
6. 寄信尚未設定或已停用時**不寫佇列**（不會在設定好之後一次湧出舊通知）。

### 事件掛點（沿用自動化的事件匯流，不另做一套）

`server/app/automations.py` 新增 `add_task_listener(fn)` / `add_comment_listener(fn)`：
`on_task_written()` 推出事件後先通知訂閱者（不論有沒有規則），自動化的 `ActionContext.update_task()` / `add_comment()` 也會通知，
所以「規則把負責人改成 B」B 一樣收到指派通知。訂閱者各自包在 SAVEPOINT 裡，出錯只撤回通知、記警告。
規則被撤回（`ActionFailed`）時，規則造成的通知也一併撤回。`notify_events.py` 在 import 時登錄。

## 5. 即時、摘要、防洪

- **即時**：寫入時 `not_before = 現在 + NOTIFY_COALESCE_SECONDS`（預設 120 秒）。發送時，`group_key`（`u<收件人>:t<任務>`、`c<頻道>:t<任務>`）中**最早一筆**到期就把整組（含還沒到期的）合併成一封。看板拖曳、連續編輯只會產生一封。主旨：一件事用該事件的句子（例：`[EasyTasks] 王小明把「整理實驗數據」指派給你`），多件時 `[EasyTasks]「整理實驗數據」有 3 項更新`。
- **每日摘要**：`digest` 模式的通知寫成 `status = digest`；每天 `digest_hour`（台北時間，預設 9 點）連同 `due` 寄一封 `[EasyTasks] 每日摘要 2026-12-01：N 項更新、M 個任務到期或逾期`；沒有內容就不寄。**即時模式的人也會在摘要時間收到「今天到期與已逾期」那一封**（`due` 預設開，可關）。
- **防洪**：同一收件人一小時已寄 20 封時，其餘轉 `digest`；全站當天（台北時間）已寄 `NOTIFY_DAILY_CAP` 封時也轉 `digest`，後台顯示警告。測試信也計入（同樣用掉 Gmail 額度）。
- 一封信只有一位收件人（不用 Cc / Bcc），成員的 email 不會互相曝光。

### 信件內容（自足）

信裡的連結（`https://140.112.180.152/easytasks/tasks/list?task=<id>`）只有校內網路打得開，而且會跳自簽憑證警告，所以本文一定寫清楚：
每件事的時間與句子（誰做了什麼、狀態從 X 改為 Y）、任務目前的狀態 / 負責人 / 專案 / 到期日 / 優先度，連結旁註明「只有校內網路打得開，瀏覽器可能先出現憑證警告」。
標頭：`Auto-Submitted: auto-generated`、`X-Auto-Response-Suppress: All`（避免自動回覆）、`References: <task-<id>@easytasks>`（同任務成串）。
頁尾固定：這是系統通知、請勿直接回覆、到「個人設定 → 通知」可以改成每日摘要或關閉。純文字與簡單 HTML 兩份。
「附上留言內文」開啟時才附留言前 200 字。

## 6. 佇列、重試、單一 worker

- **先寫 outbox，再送**：通知列與任務變更同一個 transaction；API 不連網（資料庫是單一連線＋RLock，鎖內做網路 I/O 會卡住全站）。
- **背景迴圈**（`notify_dispatch.py` 提供工作，迴圈本身在 `background.py`，與自動化的日期觸發排程共用同一個迴圈）：`create_app(background=True)`（只有 `server/app/main.py` 這麼做；測試建立的 app 不啟動）以 FastAPI lifespan 建立 asyncio task；每 5 秒一輪（有新通知時提早叫醒），在執行緒池跑 `Dispatcher.tick()`：
  1. transaction 內取出到期的組（每輪最多 20 組）、套用防洪、組信 / payload、標 `sending`；
  2. **放開資料庫鎖**後送出；
  3. 再開 transaction 記結果。每分鐘檢查一次每日摘要；每天修剪一次 30 天前的 sent / failed / skipped。
- **啟動時**把殘留的 `sending` 改回 `pending`：服務在送出途中被重啟時，那一筆可能重寄一次（至少一次送達，可接受）。
- 單一 uvicorn worker（HANDOFF §7），所以只有一個迴圈，不需要跨行程鎖。
- 即時通知超過 24 小時還沒寄出（管道長期暫停、資料庫從別處還原）就標 `skipped`，不寄過時的通知。

| 失敗情況 | 處理 |
| --- | --- |
| 連線逾時、SMTP 4xx、HTTP 5xx / 408 | 1 分、5 分、30 分、2 小時後重試，第 5 次仍失敗標 `failed`（可在發送紀錄按「重送」） |
| HTTP 429 | 依 `Retry-After` 等待（沒有就 60 秒），不算失敗次數 |
| SMTP 認證失敗、HTTP 401 / 403 / 404 / 410、機密解不開 | 不重試、標 `failed`，**管道暫停到管理員重新測試成功為止**（避免對 Gmail 連續送錯密碼、避免 Discord 封鎖來源 IP） |
| 對方要求轉址（3xx） | 不跟隨，標 `failed` |
| 同一管道連續失敗 5 次 | 暫停 1 小時，後台顯示 |
| 同一頻道 | 兩則訊息至少間隔 1 秒（Slack、Google Chat 每秒 1 則） |

## 7. 安全

- **SSRF**：webhook 網址只有 `integrations.manage`（root）能設定。送出前沿用連結預覽的 `link_preview.check_url`：只接受 https、網址不得含帳密、主機解析後**每個 IP** 都必須是公開位址（含 IPv4-mapped、十進位 / 十六進位等寫法）、連線釘在驗證過的 IP（防 DNS rebinding）、**完全不跟隨轉址**。
  另外拒絕目標主機（或解析出的 IP）等於本系統 `APP_ORIGIN` / `PUBLIC_BASE_URL` 的主機：152 的位址是公開 IP，私有位址清單擋不到，同機的 Gitea、pyDMS 都在那個位址後面（不分埠）。
  Discord / Slack / Google Chat 限定官方主機。`NOTIFY_WEBHOOK_ALLOW_PRIVATE=true` 才放行 http 與內網（只給自架 n8n 或測試）。
- **內容注入**：信件標頭（主旨、寄件人名稱）去掉換行；Discord 設 `allowed_mentions.parse = []`、Slack / Google Chat 逸出 `< > &`，任務標題裡的 `@everyone`、`<!channel>` 不會變成全頻道提及。
- **不外洩回應內容**：只記狀態碼與本系統自己的錯誤訊息，不保存對方回應的內文。
- **機密加密**（`notify_secrets.py`）：SMTP 密碼、webhook 網址、簽章密鑰以 AES-256-GCM 加密存資料庫（`v1:<base64>`）。金鑰依序取 `NOTIFY_SECRET_KEY`（任意字串，SHA-256 衍生）或資料庫旁的 `notify.key`（不存在時自動產生 32 bytes，`data\notify.key`）。API 永遠不回傳機密，只回遮罩（`…pass`、`discord.com/…a1b2`）；修改時沒帶新值就沿用。稽核只記「更新了寄信設定」與主機 / 埠，不記密碼與網址。
  取捨：金鑰與資料庫在同一台機器上，擋得住「備份檔外流」，擋不住「整台 server 被入侵」。
- **內容外流**：通知會經過 Google、Discord 等校外服務；預設只有任務標題、誰做了什麼、狀態變化，不含描述與附件，留言內文要開全站開關。後台頁面有這段說明。
- **權限**：`integrations.manage` 預設 root、列入受保護項目（能設定「server 對外連到哪裡」等同能利用 server 發請求，不授予 manager）。

## 8. 資料（migration `0022_notifications.sql`）

| 表 / 欄位 | 說明 |
| --- | --- |
| `users.email` | 可空；寫入前去空白、轉小寫；不設唯一（允許共用信箱）。加進稽核快照欄位（改 email 有紀錄、可還原） |
| `notification_prefs` | `user_id`、`email_mode`（instant / digest / off）、`events`（JSON，只存與預設不同的鍵）、`digest_hour`、`last_digest_on`。沒有這一列 = 全部預設 |
| `notify_channels` | `kind`（email 全站一列，有唯一索引；discord / slack / teams / google_chat / webhook）、`name`、`config`（非機密 JSON；通用 webhook 的簽章密鑰也加密放這裡）、`secret_enc`、`secret_hint`、`enabled`、`fail_count`、`paused_until`、`last_ok_at`、`last_error(_at)`、`last_sent_at` |
| `notify_outbox` | `event`、`task_id`、`actor_id/name`、`user_id`（email）或 `channel_id`（頻道）、`payload`（title、line、subject、excerpt）、`group_key`、`not_before`、`status`（pending / sending / sent / failed / skipped / digest）、`attempts`、`next_attempt_at`、`last_error`、`sent_at`、`batch_id`（同一封信 / 訊息的列共用，計算封數用） |
| `notify_settings` | 全站鍵值設定（`includeCommentBody`） |

## 9. API

| 方法與路徑 | 權限 | 用途 |
| --- | --- | --- |
| `GET`、`PATCH /api/notifications/prefs` | 登入即可（只能改自己） | 讀寫 email 與偏好（`email`、`emailMode`、`events`、`digestHour`）；改成摘要 / 關閉時，尚未寄出的即時通知改併入摘要 / 略過 |
| `POST /api/notifications/test` | 登入即可 | 寄測試信給自己；每人 10 分鐘 3 次（429） |
| `GET /api/notifications/channels` | 登入即可 | 頻道名稱與種類（給規則編輯器；不含網址） |
| `GET /api/admin/integrations` | `integrations.manage` | 寄信設定、頻道、全站設定、今日用量、是否需要重新輸入機密 |
| `PUT /api/admin/integrations/email`、`POST …/email/test` | 同上 | SMTP 設定（`password` 不送 = 沿用、空字串 = 清除）與測試信（成功會解除暫停） |
| `PUT /api/admin/integrations/settings` | 同上 | `{ includeCommentBody }` |
| `POST`、`PATCH`、`DELETE /api/admin/integrations/channels[/{id}]`、`POST …/{id}/test` | 同上 | 頻道 CRUD 與測試（回 `{ ok, error }`，不回傳對方回應內文） |
| `GET /api/admin/integrations/outbox?status=`、`POST …/outbox/{id}/retry` | 同上 | 最近 200 筆、手動重送失敗的一筆 |
| 成員管理 `POST / PATCH /api/admin/users` | `members.manage` | 多一個 `email` 欄位 |

後台 router 掛在 `admin.router` 之前（`admin` 有 `/api/admin/*` 的 fallback）。管道設定頁只有 root 會看，mutation 後自行重抓，不新增 `changes` 的 entity type；成員 email 沿用既有的 `user` 流水。

## 10. 匯出、同步、備份、搬家

| 方式 | 帶什麼 |
| --- | --- |
| JSON 匯出 / 匯入 | **帶 `users[].email`**；匯入時只補到「新建立」或「尚未填 email」的成員，不覆寫中央已填的值。偏好、管道、佇列**不帶**（`data_transfer_specs.SPECS` 之外） |
| sync-push | 不同步 email、偏好、管道、佇列 |
| 完整 .db 備份、整站搬家包 | 資料庫整份帶走，含**加密後**的 SMTP 密碼與 webhook 網址；**金鑰檔 `notify.key` 不在裡面**（`backup.py` 只帶資料庫與附件），所以到另一台機器上解不開，後台顯示「需要重新輸入」、管道暫停，不會用錯的設定亂寄。兩台機器設同一個 `NOTIFY_SECRET_KEY` 時可直接沿用 |

機密從不以明文出現在任何匯出檔。還原到新機器後：超級管理員到「通知與串聯」重新輸入 SMTP 密碼與各頻道網址，按測試即可恢復。

## 11. 環境變數

| 變數 | 預設 | 用途 |
| --- | --- | --- |
| `NOTIFY_ENABLED` | `true` | 總開關。`false` 時不寫 outbox、不啟動背景迴圈 |
| `NOTIFY_DAILY_CAP` | `300` | 全站每天最多寄幾封 email；超過的併入隔天摘要 |
| `NOTIFY_COALESCE_SECONDS` | `120` | 同一任務多次變動的合併等待秒數（0 = 不等，E2E 用 1） |
| `NOTIFY_WEBHOOK_ALLOW_PRIVATE` | `false` | 允許 webhook 連內網與 http（與 `LINK_PREVIEW_ALLOW_PRIVATE` 分開） |
| `NOTIFY_SECRET_KEY` | 空 | 選用。設了就不用 `notify.key` |
| `PUBLIC_BASE_URL` | 空 | 通知裡連結的前綴；空時用 `APP_ORIGIN + BASE_PATH`；都沒有就不放連結 |

## 12. 程式地圖

| 檔案 | 內容 |
| --- | --- |
| `server/app/notify.py` | 偏好、收件人規則（純函式）、`enqueue_users` / `enqueue_channel`、全站設定 |
| `server/app/notify_events.py` | 內建事件（任務事件訂閱者、留言建立 / 編輯） |
| `server/app/notify_actions.py` | 自動化動作 `notify_users`、`post_to_channel`（只寫 outbox；`ctx.after_commit` 叫醒迴圈） |
| `server/app/notify_render.py` | 組 email（純文字＋HTML、每日摘要）與各平台 payload |
| `server/app/notify_send.py` | `send_email`（smtplib）、`Senders.post_json`（SSRF 檢查、釘 IP、不轉址）、簽章 |
| `server/app/notify_secrets.py` | AES-GCM 加解密與金鑰 |
| `server/app/notify_dispatch.py` | `Dispatcher`（tick、摘要、重試、暫停、修剪）、`background_job`（交給 `background.py` 的共用迴圈） |
| `server/app/features/notifications.py` | `/api/notifications`、`/api/admin/integrations` |
| `src/shared/notifications.ts` | 型別與名稱表 |
| `src/web/features/integrations/` | `IntegrationsPage.tsx`、`NotificationPrefsCard.tsx`（個人設定用）、`api.ts`、`model.ts`（+ test）、`integrations.css` |
| `src/web/features/automations/` | `actions.ts`、`ActionEditors.tsx`、`editorRegistry.ts`、`useLookups.ts`（頻道名稱） |

測試注入：假的發送器放 `app.state.notify_senders`（與 `app.state.link_fetcher` 同一做法）；`Senders(resolver=…, transport=…, smtp_factory=…)` 可不連網測 SSRF 與 SMTP 流程；`Dispatcher(db, now, senders, settings)` 以假時鐘呼叫 `tick()`。

## 13. 測試

- pytest `server/tests/test_notifications.py`（43 個）：收件人規則、email 正規化、偏好 API、內建事件（未設定寄信不寫、指派、完成、留言提及 / 回覆 / 編輯）、通知失敗不影響主操作、匯入不通知且只補 email、總開關；合併成一封、附上內文開關、重試排程與重送、認證失敗暫停與測試解除、429、連續失敗暫停、每人每小時上限、全站每日上限與隔天摘要、摘要模式與到期任務、關閉時略過、啟動回復、刪除任務略過、過時略過、修剪、子路徑連結、標題換行不會注入信件標頭、Slack 的 <!channel> 被逸出；加解密與金鑰檔、API 不回傳機密與「需要重新輸入」、權限、表單驗證；測試信與限流、通用 webhook 簽章；SSRF（各平台主機、本系統主機、十進位 IP、私有位址、釘 IP、不轉址、狀態碼對應）；假 SMTP 物件的 STARTTLS / 登入 / 錯誤對應；兩個自動化動作（含頻道停用時整條規則撤回）、頻道間隔。`test_permissions.py` 的 `PROBES` 加上新 capability。
- vitest `src/web/features/integrations/model.test.ts`：偏好差異、寄信表單預設值 / 預設按鈕 / 驗證 / 密碼沿用、頻道網址驗證、隨機簽章密鑰、兩個動作的描述與檢查。
- E2E `tests/e2e/notifications.spec.ts`：測試內開本機假 SMTP 伺服器（Node `net`，不加密不登入）→ 管理員在頁面設定 SMTP、寄測試信 → 成員在個人設定填 Email → 指派任務 → 背景迴圈真的用 smtplib 寄到假伺服器（比對主旨、References）→ 發送紀錄「已寄出」；開本機 webhook 接收端 → 新增通用 webhook 頻道、發測試訊息並驗證 HMAC 簽章 → 用對話框建立「任務完成時貼到頻道」全域規則 → 完成任務 → 接收端收到內容。E2E 伺服器設 `NOTIFY_WEBHOOK_ALLOW_PRIVATE=true`、`NOTIFY_COALESCE_SECONDS=1`、固定 `NOTIFY_SECRET_KEY`。設 `SHOTS_DIR` 可輸出 1440 / 768 截圖。

## 14. 與研究報告的差異、決定與已知限制

- **使用者尚未決定前的預設**（都可在後台改）：寄信用通用 SMTP（範例 Gmail 應用程式密碼）；頻道五種都做；不附留言內文；每人預設即時。
- 研究報告的 `notify_outbox.status` 沒有 `digest`；本實作用 `digest` 表示「等下一次摘要」，並多一個 `batch_id` 計算封數、`notify_channels.last_sent_at` 控制頻道間隔、`notify_settings` 存全站開關、`NOTIFY_COALESCE_SECONDS` 環境變數（E2E 需要縮短）。
- 「每人通知偏好」的逐項勾選不影響自動化規則的「通知成員」（`rule` 事件），只有「關閉」與停用 / 沒 email 會擋。
- 「討論區被提及的人」（`mentioned` 收件對象）＝這個任務所有未刪除留言裡被 @ 過的人；「討論區參與者」＝發過言的人。
- 同一則留言的 @ 如果被提及者自己關掉了「提及」，但他是負責人且開著「新留言」，會收到「新留言」那封（研究報告的規則 3 只排除「實際收到提及」的人）。
- 任何登入者能建立單一任務規則，所以能用「貼到頻道」動作往已設定的頻道送訊息（與能留言的人一致；受每頻道每秒 1 則限制）。頻道網址本身仍只有 root 能看到 / 設定。
- SMTP 主機不做 SSRF 限制（root 才能設定，本機轉信是合理用途）。
- 即時模式的人也會在摘要時間收到「今天到期 / 已逾期」那一封（`due` 預設開）；第一次部署當天若已過 9 點，會在服務啟動後一分鐘內寄出當天那一封。
- 發送紀錄只保留 30 天；測試信 / 測試訊息也會出現在發送紀錄（事件「測試」）。
- 子路徑：信裡連結以 `PUBLIC_BASE_URL` 或 `APP_ORIGIN + BASE_PATH` 組成（152 為 `https://140.112.180.152/easytasks/tasks/list?task=<id>`）；前端頁面只用既有的路由，沒有自己拼網址。

**第二期候選**：Telegram 個人推播（長輪詢，不需對內開放）、ntfy、關注者（`task_watchers`，收件人函式多併一個來源）、免登入退訂連結、到期前 N 天提醒、Gitea 事件進來。見研究報告第 6 節。
