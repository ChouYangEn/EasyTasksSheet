# 設計規格 — 通知（站內通知中心 + Email + 頻道 webhook）

> **2026-12-02 更新（介面大更新第 5 期）**：側欄「我的 › 通知」是同一份通知清單的整頁版 `/inbox`，側欄顯示未讀數；鈴鐺照舊。見 [ui-b-p5.md](ui-b-p5.md) §1.2。
>
> **2026-12-02 更新：加上「站內通知中心」（§15）**——右上角鈴鐺＋未讀數，完全不需要任何外部帳號，是預設的通知方式。
> 使用者不想申請 Gmail 等帳號；實驗室用 Microsoft Teams，但 Teams 的 Workflows webhook 不好用（§16）。
> 站內通知與 Email 是同一套事件與收件人規則下並列的兩種「投遞管道」（`notify.deliver()` 分流），Email / webhook 保留，日後有帳號時可再啟用。
>
> 第一期目的：成員被指派任務、被 @ 提及、自己相關的任務有新留言時**收到 Email**；管理員可以另外把通知**貼到聊天頻道**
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
| 頂欄鈴鐺（§15） | 未讀數、通知清單（全部 / 未讀、全部標為已讀、載入更多）；點一則開啟任務抽屜並標為已讀 |
| 個人設定 `/settings`「通知方式」卡片 | 「事件 × 管道」表：每類事件分別勾「站內 / Email」（Email 不可用時整欄停用並寫出原因）、每日提醒時間、桌面通知（本瀏覽器）、Email 地址與寄送方式（即時 / 每日摘要 / 關閉）、「寄測試信給我」（每人 10 分鐘 3 次） |
| 成員管理（新增 / 編輯成員） | 「Email」欄，管理者可代填；全員可見的成員清單（`/api/users`）**不含** email |
| 通知與串聯 `/admin/integrations`（側欄「通知與串聯」，需 `integrations.manage`，預設只有超級管理員） | 今日用量、寄信設定（預設值按鈕：Gmail / 臺大 NTU Mail / 自訂；寄測試信）、通知內容（附上留言內文開關）、聊天頻道（新增、發測試訊息、停用、編輯、刪除）、發送紀錄（篩選、重送失敗的） |
| 自動化規則的動作 | 「通知成員」：通知誰（負責人、建立者、討論區參與者、討論區被提及的人、某角色、指定成員）＋通知方式（站內通知 / Email，預設站內；沒設定寄信時 Email 不能勾）＋選填訊息；「貼到頻道」：選頻道＋選填訊息 |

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

共用的過濾規則（純函式 `notify.filter_recipients(..., channel=)`，站內與 Email 兩個管道同一套）：

1. 排除動作者本人（自己改的不通知自己）。自動化的「通知成員」**不**套用這條（規則就是要通知這些人）。
2. 排除停用帳號、在**這個管道**把該事件關掉的人；Email 另外排除沒有 email、`email_mode = off` 的人。
3. 同一則留言已收到「提及」的人不再收「新留言」。
4. **批次來源不通知**：JSON 匯入、sync-push、稽核還原、整站搬家包還原、CLI。通知只掛在任務 API 的建立 / 修改（經自動化引擎的事件匯流）與留言 API 的建立 / 編輯，批次路徑本來就不經過那裡。
5. 任務已軟刪除時不寄（寫入與發送時都檢查）。
6. 寄信尚未設定或已停用時**不寫 Email 佇列**（不會在設定好之後一次湧出舊通知）；站內通知照常。
7. 規則 3 依管道計算：站內收到「提及」的人，站內不再收同一則留言的「新留言」；Email 亦同。

**投遞入口**：內建事件與自動化「通知成員」都只呼叫 `notify.deliver(event, task_id, candidates, actor, line, subject, exclude, channels)`，依每個人的偏好算出「站內」與「Email」兩份收件人，分別寫進 `inbox_notifications`（§15）與 `notify_outbox`（§6），回傳 `Delivered(inbox, email)`。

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
| `inbox_notifications`（0025） | 站內通知：`user_id`、`event`、`task_id`、`actor_id/name`、`title`（寫入時的任務標題快照）、`line`、`excerpt`、`count`（合併則數）、`created_at`、`read_at`（§15） |
| `notification_prefs.inbox_events`、`inbox_due_on`（0025） | 站內的逐項開關（只存與預設不同的鍵）、當天是否已產生到期提醒 |

## 9. API

| 方法與路徑 | 權限 | 用途 |
| --- | --- | --- |
| `GET /api/inbox`、`GET /api/inbox/summary`、`POST /api/inbox/read` | 登入即可（只讀寫自己的） | 站內通知中心（§15.3） |
| `GET`、`PATCH /api/notifications/prefs` | 登入即可（只能改自己） | 讀寫 email 與偏好（`email`、`emailMode`、`events`（Email）、`inboxEvents`（站內）、`digestHour`）；改成摘要 / 關閉時，尚未寄出的即時通知改併入摘要 / 略過 |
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
| JSON 匯出 / 匯入 | **帶 `users[].email`**；匯入時只補到「新建立」或「尚未填 email」的成員，不覆寫中央已填的值。偏好、管道、佇列、**站內通知**都**不帶**（`data_transfer_specs.SPECS` 之外） |
| sync-push | 不同步 email、偏好、管道、佇列、站內通知 |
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
| `server/app/notify.py` | 偏好、收件人規則（純函式）、投遞入口 `deliver()`（站內 / Email 分流）、`enqueue_users` / `enqueue_channel`、全站設定 |
| `server/app/notify_inbox.py` | 站內通知：寫入與合併、清單 / 未讀數 / 標為已讀、保留期限 `prune`、每日到期提醒 `generate_due` |
| `server/app/features/inbox.py` | `/api/inbox` |
| `server/app/notify_events.py` | 內建事件（任務事件訂閱者、留言建立 / 編輯） |
| `server/app/notify_actions.py` | 自動化動作 `notify_users`、`post_to_channel`（只寫 outbox；`ctx.after_commit` 叫醒迴圈） |
| `server/app/notify_render.py` | 組 email（純文字＋HTML、每日摘要）與各平台 payload |
| `server/app/notify_send.py` | `send_email`（smtplib）、`Senders.post_json`（SSRF 檢查、釘 IP、不轉址）、簽章 |
| `server/app/notify_secrets.py` | AES-GCM 加解密與金鑰 |
| `server/app/notify_dispatch.py` | `Dispatcher`（tick、摘要、重試、暫停、修剪）、`background_job`（交給 `background.py` 的共用迴圈） |
| `server/app/features/notifications.py` | `/api/notifications`、`/api/admin/integrations` |
| `src/shared/notifications.ts` | 型別與名稱表 |
| `src/web/features/inbox/` | `InboxBell.tsx`（頂欄鈴鐺與面板）、`api.ts`、`desktop.ts`（桌面通知）、`model.ts`（+ test）、`inbox.css` |
| `src/web/features/integrations/` | `IntegrationsPage.tsx`、`NotificationPrefsCard.tsx`（個人設定的「通知方式」卡片）、`api.ts`、`model.ts`（+ test）、`integrations.css` |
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

## 15. 站內通知中心（2026-12-02）

### 15.1 為什麼

使用者不想為了通知去申請 Gmail 等帳號；實驗室都用 Microsoft Teams，但 Teams 的 webhook 不好用（§16）。
所以加一個**完全不需要任何外部帳號**的投遞管道：通知存在 EasyTasks 自己的資料庫，右上角鈴鐺顯示。它是預設的通知方式；Email / 頻道 webhook 保留，有帳號時再啟用。

### 15.2 事件、收件人、偏好

- **沿用 §4 同一套事件與收件人規則**（被指派、被 @、相關任務新留言、任務完成（預設關）、今天到期 / 已逾期；排除動作者本人；匯入 / 同步 / 還原 / CLI 不發）。
  `notify.deliver()` 是唯一入口，依每個人的偏好分流到「站內」與「Email」，沒有第二套事件定義。
- **偏好**：個人設定「通知方式」卡片是一張「事件 × 管道」表，每類事件分別勾「站內 / Email」。
  站內預設全開、「完成」預設關（同 `EVENT_DEFAULTS`）。Email 欄在「伺服器關閉通知 / 管理員尚未設定寄信 / 自己把 Email 設為關閉 / 沒填 Email」時整欄停用並寫出原因；站內不受影響。
  Email 的「即時 / 每日摘要 / 關閉」只影響 Email。
- **自動化「通知成員」**：多一個 `channels`（`["inbox"]`、`["email"]` 或兩者），新規則預設 `["inbox"]`；沒設定寄信時編輯器的 Email 不能勾，
  已勾 Email 但寄信未設定時執行紀錄寫「Email：尚未設定寄信，未寄出」。第一期建立、沒有 `channels` 欄位的舊規則視為兩者都要（原本就是要通知這些人）。
  規則通知不受逐項開關影響（站內一律送；Email 的「關閉」仍有效）。Email 的防洪（每人每小時 20 封、全站每天上限）照舊適用；
  站內另有防洪：同一人一小時內最多收到 50 則自動化規則的站內通知（`notify_inbox.RULE_HOURLY_CAP`，超過的略過、執行紀錄註明），因為全域規則全員都能建（[automations.md](automations.md) §10）。內建事件不受這個上限影響。
- **到期提醒**（`due`）：每天在個人的「每日提醒時間」（`digest_hour`，預設 9 點，與 Email 每日摘要同一個設定），為每個「由自己負責、今天到期或已逾期、未完成」的任務各產生一則
  （「今天到期」/「已逾期 3 天（到期日 2026-11-29）」），同一任務尚未讀的舊提醒被新的取代（不會每天疊一則），每人每天最多 50 則。
  由背景工作每分鐘檢查（`Dispatcher.inbox_due`），**不需要寄信設定**；`inbox_due_on` 記錄當天已產生過。
- **合併**：同一人、同一任務、尚未讀的「新留言」通知 24 小時內合併成一則（`count` 累加、移到最上面，顯示「共 3 則新留言」）。其他事件不合併。

### 15.3 介面與 API

- 頂欄鈴鐺（在線成員雲朵右邊）：未讀數（紅底、超過 99 顯示 99+）。點開是面板：
  - 每則：圖示（依事件）、一句話（誰做了什麼，例「王小明 把這個任務指派給你」）、任務標題（目前的標題）、留言摘錄、相對時間（滑過看完整時間）、未讀圓點。
  - 「全部 / 未讀」切換、「全部標為已讀」、底部「載入更多」（每頁 20 則）、「通知設定」連到個人設定。
  - 點一則：**同一任務所有未讀**一起標為已讀（看了任務就等於看過這些更新）→ 關閉面板 → 開啟任務抽屜（`openTask`，子路徑安全）。
  - 手機寬度（< 768px）面板對齊整個頂欄右緣；頂欄隱藏頁面標題與使用者選單的箭頭，騰出鈴鐺的位置。
- API（`server/app/features/inbox.py`，登入即可，**一律只讀寫自己的**，沒有讀別人通知的路徑；管理員也一樣）：
  - `GET /api/inbox?before=<id>&after=<id>&unread=1&limit=20` → `{ items, hasMore, unread, latestId }`（新到舊；`before` 載入更多、`after` 給桌面通知取新的）。
  - `GET /api/inbox/summary` → `{ unread, latestId }`（鈴鐺）。
  - `POST /api/inbox/read` `{ ids: [...] }` | `{ taskId }` | `{ all: true }` → `{ updated, unread, latestId }`。不在權限設定的寫入守門內：收回協作權限的成員也能清自己的未讀。
- **即時更新走現有 SSE**：每次寫入 / 標為已讀記一筆 `changes` 流水 `entity_type = notification`、`entity_id = 收件人 id`；
  `/api/events` 與 `/api/changes` 只把這種流水送給**收件人本人**（`sync_hub.visible_to`；其他人的 `latestId` 照常前進），
  前端收到後 invalidate `['inbox']`。SSE 中斷時鈴鐺退回 30 秒輪詢。
- 已刪除的任務：通知保留但不列出、不計入未讀；任務還原後重新出現。

### 15.4 保留期限與成員 / 任務異動

| 情況 | 處理 |
| --- | --- |
| 已讀 | 讀了 **90 天**後刪除（`READ_RETENTION_DAYS`） |
| 未讀 | 建立 **365 天**後刪除（`UNREAD_RETENTION_DAYS`；長期不登入的人不會無限累積） |
| 修剪時機 | 背景工作每天一次（與 outbox 修剪同一處，`Dispatcher.prune`），服務啟動後第一輪也會跑 |
| 成員停用 | 不再收到新通知（收件人規則排除）；舊通知保留，重新啟用後看得到。帳號不會被硬刪（`ON DELETE CASCADE` 只是保險） |
| 任務軟刪除 / 還原 | 刪除時隱藏（清單與未讀數都不算）、還原後重新出現；到期提醒不會為已刪除任務產生 |
| 任務改名 | 清單顯示任務**目前**的標題（`title` 欄只是寫入時的快照，任務不存在時才用） |

### 15.5 桌面通知（瀏覽器 Notification API）

**可行，已實作；不做 Web Push。** 2026-12-02 在開發機實測（Chrome 158、Edge 158；自簽憑證的 `https://<區網 IP>`，在憑證警告頁選擇繼續前往後的頁面）：

| 項目 | 結果 |
| --- | --- |
| `window.isSecureContext` | `true`（安全環境只看網址是不是 https，不看憑證是否受信任） |
| `Notification` 是否存在、`Notification.permission` | 存在，初始 `default` |
| 授予權限後 `new Notification(...)` | 成功跳出（`show` 事件觸發） |
| `navigator.serviceWorker.register()` | **失敗**（「An unknown error occurred when fetching the script」）——憑證無效時 Service Worker 不能用，所以 **Web Push 不可行** |

限制與做法：

- 只在**有開著 EasyTasks 分頁**時有效（沒有 Service Worker，關掉分頁就沒有）。分頁在前景時不跳（鈴鐺已看得到）；多個分頁同時開時以 `tag` 去重。
- 使用者在個人設定按「開啟桌面通知」才會向瀏覽器要權限；是否開啟記在該瀏覽器的 localStorage（每台電腦各自設定）。
  被封鎖時卡片說明怎麼從網址列左側的網站設定改回「允許」。瀏覽器不支援或不是安全連線（http）時整段隱藏。
- **沒有驗證到的一點**：瀏覽器的「是否允許通知」詢問框能不能在憑證錯誤的頁面上跳出。自動化測試用的瀏覽器一律自動拒絕權限詢問（連正常的 localhost 也一樣），所以無法用測試判斷；
  上面的結論來自「授予權限後能跳出通知」與「isSecureContext = true」兩項實測。若在 152 上按了沒有出現詢問框，請從網址列的網站設定直接把通知改成「允許」。
- Chrome 對「已略過憑證警告」的記憶有期限（重開瀏覽器可能又要按一次「繼續前往」），但通知權限記在網站上，不受影響。
- 點系統通知：切回分頁、標為已讀、開啟該任務。

### 15.6 匯出 / 搬家

- JSON 匯出 / 匯入、sync-push：**不帶**站內通知（通知是暫時性的，id 在別台機器上對不起來）；匯入的資料也不會產生通知。
- 完整 .db 備份與整站搬家包：資料庫整份帶走，所以站內通知也在裡面（id 不變、連結仍正確，使用者搬家後看得到原本的未讀）。
  不特別去掉：清掉只會讓人漏看未讀，沒有好處；保留期限會自然清理。

### 15.7 測試

- pytest `server/tests/test_inbox.py`：不設定寄信也會進站內、動作者本人不收、改名後顯示新標題；提及 / 新留言依管道排除、「新留言」合併與讀後另起；
  完成預設關、自動化動作預設站內與 `channels` 驗證、Email 未設定時的執行紀錄、舊規則兩者都送；偏好分流（只站內 / 只 Email / Email 關閉不影響站內）；
  `filter_recipients(channel="inbox")`；停用成員、匯入、總開關；寫入失敗不影響主操作；已讀（id / 任務 / 全部）與分頁；**只能讀寫自己的**（含管理員、未登入 401）；
  `notification` 流水只給收件人；刪除任務隱藏、還原重現；保留期限（90 / 365 天）；到期提醒（提醒時間前不產生、一天一次、隔天取代舊的、可關閉、背景工作也會產生）。
- vitest `src/web/features/inbox/model.test.ts`（鈴鐺數字、圖示、合併說明、分頁去重、點開時要標的 id、桌面通知文字與可用性、SSE 流水 → 重抓鍵）、
  `integrations/model.test.ts`（站內 / Email 分別送出、Email 欄何時不能勾、「通知成員」的管道描述與舊規則）。
- E2E `tests/e2e/inbox.spec.ts`：A（管理者）建立任務指派給 B（成員）→ B 不重新整理、鈴鐺即時出現 1 → 點開跳到任務抽屜、未讀歸零；
  A 在留言 @B → 同上（含「未讀」篩選）；「全部標為已讀」；動作者本人沒有通知；個人設定的事件 × 管道表；375px 寬不橫向捲動、鈴鐺與使用者選單在畫面內、面板不超出畫面。設 `SHOTS_DIR` 輸出截圖。

## 16. 為什麼不用 Teams webhook，以及日後可選的方案

**Teams 的 webhook 不好用**（使用者回饋＋查證）：

- 舊的「Incoming Webhook」connector 已停用，只能改用 Power Automate 的 Workflows（「Post to a channel when a webhook request is received」）。
- Workflows 綁在建立者的 Microsoft 帳號上：那個人離開或帳號停用，流程就停，要換擁有者；學校租用戶也可能限制 Power Automate。
- 訊息格式是 Adaptive Card，設定步驟多，出錯時很難從 EasyTasks 這端看出原因。

**日後可選：寄信到 Teams 頻道的電子郵件地址**（不需要 webhook，也不需要 Power Automate）。查證結果（Microsoft 說明文件
[Send an email to a channel in Microsoft Teams](https://support.microsoft.com/en-us/office/send-an-email-to-a-channel-in-microsoft-teams-d91db004-d9d7-4a47-82e6-fb1b16dfd51e)、
[Manage team settings and permissions](https://support.microsoft.com/topic/ce053b04-1b8e-4796-baa8-90dc427b3acc)，以及 Microsoft Tech Community 討論串）：

- 每個標準頻道都有電子郵件地址：頻道名稱旁「⋯」→「取得電子郵件地址」（只能在桌面版或網頁版取得，手機 App 不行）。寄到這個地址的信會變成頻道裡的一則貼文。
- 同一個視窗的「進階設定」可以限制誰能寄：任何人 / 只有這個團隊的成員 / 只有指定網域。社群回報新頻道常預設「只有團隊成員」，外部寄件者（例如 EasyTasks 的寄信帳號）的信會被退回，要改成「任何人」或加上寄信帳號的網域。
- 必須由學校 IT 管理員在 Teams 全組織設定開啟「電子郵件整合」，沒開時看不到這個選項；Office 365 Government 方案不支援。
- 私人頻道：社群回報非成員寄不進去（同私人群組的規則），建議用標準頻道。
- 限制：單一附件超過 10 MB、超過 20 個附件或 50 張內嵌圖片會失敗；不能經由通訊群組轉寄（要直接寄到頻道地址）；沒有公開 API 能改這些設定，要在 Teams 介面手動設定。

做法（不需要改程式，**但仍需要一組能寄信的 SMTP 帳號**；臺大計中帳號 `mail.ntu.edu.tw` 就可以，不必另外申請 Gmail，缺點見 §3.1）：
超級管理員設定寄信 → 在 Teams 取得頻道地址、把「誰能寄」改成允許寄件網域 → 在 EasyTasks 新增一個成員（例如「Teams 頻道」），Email 填頻道地址 →
自動化「通知成員」勾 Email、對象選這個成員。若之後常用，可再做一個「寄到固定信箱」的頻道種類，省掉假成員。
