# TasksSheets 串聯外部服務研究報告

> 研究報告全文（2026-12-01）。第一期依第 5 節實作，實際做法與預設值見 [design/notifications.md](../design/notifications.md)；與本報告不同之處列在該文件「與研究報告的差異」。

查閱日期：2026-12-01。對象：`C:\Users\629\Desktop\TasksSheets`（`main` @ `dbe55dc`）。
前提：不做每位使用者的 OAuth 登入授權；管理員設定一次（SMTP、金鑰或 webhook 網址）就能運作。

---

## 1. 給使用者的摘要

**可以做，而且第一期不需要任何人「登入 Google」。** 管理員在後台填一組寄信設定（SMTP），每位成員在個人設定填自己的 email，任務有變動時系統就寄信給相關的人。聊天室通知（Discord、Slack、Teams、Google Chat）則是管理員貼一條 webhook 網址，系統把訊息貼到那個頻道。

### 有哪些選項（各一句話）

| 選項 | 一句話結論 |
| --- | --- |
| **Gmail SMTP + 應用程式密碼** | 現在仍可用、免費、設定 10 分鐘；每天上限約 500 封，實驗室用量足夠。**推薦當第一期的寄信方式。** |
| 臺大 NTU Mail SMTP | 可用（`smtps.ntu.edu.tw:465` 或 `mail.ntu.edu.tw:587`），但要把某人的計中帳號密碼放在 server 上，且寄信上限沒有公開文件。當備案。 |
| Resend、Brevo、Mailgun、Amazon SES | 都要「自己擁有一個網域並能改 DNS」才能寄給任意收件人；實驗室沒有自己的網域時不實用。SendGrid 已沒有免費方案。 |
| **Discord / Slack / Google Chat webhook** | 管理員貼一條網址即可、免費、不需每人設定；適合「整個頻道都看得到」的通知。**推薦第一期一起做。** |
| Microsoft Teams | 舊的 connector 已在 2026 年 5 月停用，現在要用 Teams 的「Workflows」產生 webhook 網址；可做，格式與其他家略不同。 |
| Telegram bot | 免費、可推到個人手機，而且不需要對外開放 server；每個人要先對 bot 按一次「開始」。第二期候選。 |
| ntfy | 免費、最簡單的手機推播（訂閱一個主題名稱即可）；主題名稱等於密碼，公開服務每天 250 則。第二期候選。 |
| LINE | LINE Notify 已於 2025-03-31 終止。替代的 Messaging API 免費額度每月只有 200 則（以收件人數計），而且取得成員 ID 需要 LINE 能連進 server，152 做不到。**不建議。** |
| 通用 outgoing webhook | 系統把事件以 JSON 送到任意網址，可接 n8n（自架免費）、Make（有免費額度）、Zapier（要付費方案）。做起來和聊天 webhook 共用同一套程式。 |
| Incoming webhook（外部觸發本系統） | 152 只開放校內三個網段，外部服務連不進來；目前不值得做。唯一有意義的來源是同一台機器上的 Gitea。 |
| iCal 訂閱連結 | Google 日曆與 Outlook 網頁版是由它們的伺服器來抓，要求網址公開可連；152 是校內限定加自簽憑證，抓不到。**目前價值低。** |

### 推薦組合

1. **第一期**：Email（通用 SMTP，預設用一個專用 Gmail 帳號加應用程式密碼）＋ 頻道 webhook（Discord、Slack、Teams、Google Chat、通用 JSON 共用一套發送程式）＋ 每人通知偏好（即時、每日摘要、關閉）。
2. **第二期**：Telegram 個人推播、ntfy、關注者（watcher）、免登入退訂連結、到期提醒的更多選項。
3. **暫不做**：LINE、iCal 訂閱、對外的 incoming webhook。等 152 有公開網域與正式憑證再評估。

### 需要您決定的事

1. 寄信帳號：新開一個專用 Gmail（建議），或用臺大信箱。
2. 實驗室平常用哪個聊天工具（決定第一期先驗證哪一家的 webhook）。
3. 通知內容會經過 Google 或 Discord 等校外服務；信裡要不要帶留言內文，或只帶任務標題。
4. 預設是「即時寄」還是「每天早上一封摘要」。本報告建議預設即時，並把同一任務 2 分鐘內的多次變動合併成一封。

---

## 2. 專案現況（已對照程式碼）

| 項目 | 現況 | 出處 |
| --- | --- | --- |
| 使用者 email 欄位 | **沒有**。`users` 只有 `username`、`display_name`、`password_hash`、`role`、`is_active`、`must_change_password`、`in_overview`、時間戳 | `server/migrations/0000_init.sql`、`0019_users_in_overview.sql` |
| 關注者（watcher） | 沒有這個概念。任務上與人有關的欄位只有 `assignee_id`、`created_by`、`updated_by` | `0000_init.sql` 的 `tasks` |
| @提及 | 已有。`task_comments.mentions` 存被提及的 user id 陣列，由 `parse_mentions()` 解析 | `server/app/features/task_comments.py` |
| 通知系統 | 沒有。HANDOFF 第 11 節第 14 點明寫「沒有獨立通知系統，@提及只反映在未讀徽章」 | `docs/HANDOFF.md` |
| 背景排程 | 沒有。現有的兩個背景迴圈（SSE 輪詢、presence 清掃）只在有人連著 SSE 時才跑，app 也沒有 lifespan | `server/app/sync_hub.py`、`presence.py`、`app.py` |
| 對外 HTTP | 只用標準庫：`urllib`（GitHub）與 `http.client`（連結預覽，連到已驗證的 IP） | `server/app/github.py`、`link_preview.py` |
| SSRF 防護 | 連結預覽已有完整實作：只允許 http/https、解析後檢查每個 IP、連線釘在驗證過的 IP、每次轉址重驗、`LINK_PREVIEW_ALLOW_PRIVATE` 開關 | `server/app/link_preview.py` |
| 加密函式庫 | `cryptography` 已是相依套件（整站搬家包用 AES-256-GCM） | `server/requirements.txt`、`sitepack.py` |
| 金鑰放置慣例 | 目前全部放 `.env`（`GITHUB_TOKEN`、`WORKTREE_REPORT_TOKEN`） | `server/app/config.py` |
| 自動化規則 | 分支 `claude/automations` 的 worktree 還沒有任何 commit 或改動（2026-12-01 查看時與 `main` 相同），事件介面尚未定案 | `C:\Users\629\Desktop\TasksSheets-wt\automations` |
| 下一個 migration 編號 | `0021`，但自動化規則那條分支可能先用掉 | `server/migrations/` |

### 152 的網路條件決定了哪些功能做得了

- **對內（別人連進 152）**：nginx 只允許校內三個網段，網址是 IP（`https://140.112.180.152/easytasks/`），憑證是自簽。任何需要「外部服務主動連進來」的功能都不可行：LINE 與 Telegram 的 webhook 模式、Zapier 觸發本系統、Google 日曆抓 iCal。
- **對外（152 連出去）**：152 平常就會連 GitHub、nodejs.org、PyPI，所以 HTTPS 443 對外可用。我從這台實驗室電腦（位於 NAT 後面、可連到 152 的 443）測了 TCP 連線，`smtp.gmail.com` 的 25、465、587，`smtps.ntu.edu.tw:465`，`mail.ntu.edu.tw:587`，以及 Telegram、Discord、Slack、ntfy、LINE、Resend 的 443 都連得上。**這只代表這台電腦，152 本機還沒測**，上線前要在 152 跑一次（指令見第 5.9 節）。
- **信裡的連結**：會是 `https://140.112.180.152/easytasks/...?task=<id>`，只有在校內網路才打得開，而且會跳憑證警告。所以通知內容本身要寫清楚（誰、改了什麼），不能只丟連結。

---

## 3. 比較表

「需登入」指每位使用者是否要做 OAuth 授權。全部選項都不需要，差別在每個人要不要做一次性的小動作。

### 3.1 Email

| 方式 | 管理員設定成本 | 每位使用者要做的 | 費用與額度 | 在 152 的可行性 | 可靠度與限制 |
| --- | --- | --- | --- | --- | --- |
| **Gmail SMTP + 應用程式密碼** | 低：開一個 Google 帳號、開兩步驟驗證、產生 16 碼應用程式密碼 | 填 email | 免費；個人帳號約 500 封/天，Workspace 帳號 2,000 封/天 [G3][G4][G5] | 可行（對外 465/587） | Google 稱應用程式密碼「不建議使用」但仍提供；改 Google 密碼會讓它失效；學校或公司帳號可能被管理員關掉此選項 [G1] |
| 臺大 NTU Mail SMTP | 低：填主機與計中帳密 | 填 email | 免費；**寄信上限沒有公開文件** | 可行（校內） | 存在 server 上的是某人的計中帳號密碼（同時是校內其他系統的登入密碼），風險比可單獨撤銷的應用程式密碼高 [N1][N2] |
| Resend | 中：要驗證自己的網域（改 DNS） | 填 email | 免費 3,000 封/月、100 封/天 [R1][R2] | 可行（HTTPS 或 SMTP） | 沒驗證網域時只能寄給自己註冊的信箱 [R3] |
| Brevo | 中：寄件網域要驗證 | 填 email | 免費 300 封/天 [B1] | 可行 | 用 gmail.com 當寄件人會被改寫成 `@brevosend.com`，免費信箱網域無法驗證 [B2][B3] |
| Mailgun | 中：要自訂網域 | 填 email | 免費 100 封/天、1 個網域 [M1][M2] | 可行 | 同樣需要網域 |
| Amazon SES | 高：AWS 帳號、驗證身分、申請離開沙盒 | 填 email | 每 1,000 封 0.10 美元 [A1] | 可行 | 沙盒期間只能寄給已驗證的地址、每天 200 封 [A2] |
| SendGrid | — | — | 免費方案已於 2025-05-27 起退場 [S1][S2] | — | 不考慮 |

結論：實驗室沒有自己的網域時，交易型郵件服務都卡在「要驗證網域」。因為這幾家都提供 SMTP 介面（例如 Resend 是 `smtp.resend.com`，帳號 `resend`，密碼為 API key [R4]），**只要做一個通用的 SMTP 寄信功能，日後換哪一家都只是改設定**，不需要為每家寫 API 串接。

### 3.2 聊天與推播

| 方式 | 管理員設定成本 | 每位使用者要做的 | 費用 | 在 152 的可行性 | 可靠度與限制 |
| --- | --- | --- | --- | --- | --- |
| **Discord webhook** | 很低：頻道設定產生網址 | 無（在頻道裡即可） | 免費 | 可行（只需對外 HTTPS） | 訊息內文上限 2,000 字；官方要求依回應標頭處理限速，不要寫死數字 [D1][D2] |
| **Slack incoming webhook** | 低：建一個 Slack app、啟用 incoming webhook、選頻道 | 無 | 免費方案可用；免費工作區最多裝 10 個 app [SL3] | 可行 | 每頻道每秒 1 則，超過回 429 與 `Retry-After`；網址本身就是密鑰 [SL1][SL2] |
| **Google Chat webhook** | 低：聊天室加 webhook | 無 | 需要 Business 或 Enterprise 的 Workspace 帳號 | 可行 | 每個聊天室每秒 1 次；只能單向 [GC1] |
| Teams（Workflows webhook） | 中：在頻道用 Workflows 範本建立，取得網址 | 無 | 含在 Microsoft 365 | 可行 | 舊 connector 已於 2026-05-18 至 22 停用；訊息上限 28 KB、每秒超過 4 次會被限流；流程綁在建立者帳號上，那個人離開後要換擁有者 [T1][T2] |
| Telegram bot | 低：跟 BotFather 要 token | 每人對 bot 按一次「開始」（或把 bot 加進群組） | 免費 | 可行，且不需對內開放（用長輪詢 `getUpdates` 取得訊息） | 單一聊天每秒 1 則、群組每分鐘 20 則；bot 不能主動找沒按過開始的人 [TG1][TG2][TG3] |
| ntfy | 很低：選一個主題名稱 | 手機裝 app 並訂閱主題 | 公開服務免費；可自架（2.16 版起伺服器支援 Windows）[NT3][NT4] | 可行 | 主題名稱等於密碼；公開服務每天 250 則、單則 4,096 bytes [NT1] |
| LINE Messaging API | 高：官方帳號、channel token、取得每人的 userId | 每人加官方帳號好友 | 輕用量每月 200 則免費且不能加購；中用量自 2026-11-01 起月費 1,000 元含 3,000 則 [L3] | **卡住**：取得 userId 或群組 ID 要靠 LINE 打 webhook 進來，網址必須是受信任 CA 簽的 HTTPS，不接受自簽 [L4][L5] | 推播以收件人數計費，推到 15 人群組一次算 15 則 [L2]；200 則大約只夠 13 次群組通知 |

### 3.3 其他

| 方式 | 結論 | 依據 |
| --- | --- | --- |
| 通用 outgoing webhook | 值得做，和聊天 webhook 共用發送程式。建議照 Standard Webhooks 的做法簽章（`webhook-id`、`webhook-timestamp`、`webhook-signature`，HMAC-SHA256）[SW]。可接的自動化平台：n8n 自架版免費；Make 免費方案每月 1,000 credits 且含 webhook [MK1][MK2]；Zapier 的 webhook 免費方案沒有，要 Professional 以上（年繳每月 19.99 美元起）[Z1][Z2]；IFTTT 的 Webhooks 服務限 Pro 方案 [I1][I2] | 見來源 |
| Incoming webhook | 對外不可行（152 校內限定）。校內可行的用途是同機的 Gitea 推送事件。專案已有「免登入、以 token 驗證」的先例（`/api/eng/worktrees/report`、`/api/sync/push`），日後要做可照抄 | `server/app/app.py` 的 `PUBLIC_PATHS` |
| iCal 訂閱 | Google 日曆明寫「只有公開的日曆才能用連結加入」[C1]；Outlook 網頁版約每 3 到 6 小時更新、可能超過 24 小時 [C2]；Google 的更新間隔沒有官方數字，第三方觀察為 12 到 24 小時 [C3]。152 的網址外部抓不到，所以目前只有在校內用桌面版行事曆程式的人用得到，而且還要先信任自簽憑證（這一點是推論，未逐一實測）。價值低，列為第三期 | 見來源 |

---

## 4. 關鍵結論的交叉查證

| 結論 | 來源 |
| --- | --- |
| Gmail 的「低安全性應用程式」已全面關閉（2025-03-14），帳號密碼直接登入 SMTP 不再可用，但應用程式密碼是例外、仍可用於 SMTP | [G2] 官方轉換說明（「with the exception of app passwords」）、[G3] 官方設定說明（smtp.gmail.com 用 app password）、[G7] 第三方 2026 年實測 |
| 應用程式密碼需要兩步驟驗證；學校或公司帳號、進階保護、只用安全金鑰的帳號可能看不到這個選項；改密碼會撤銷 | [G1] 官方、[G7] 第三方 |
| Gmail 寄信上限：個人帳號每天 500 封，Workspace 每天 2,000 封 | [G4] 官方（個人）、[G5][G3] 官方（Workspace）、[G7] 第三方 |
| NTU Mail 的 SMTP 設定 | [N1] 計中服務頁（`mail.ntu.edu.tw:587 STARTTLS`、`smtps.ntu.edu.tw:465 SSL`）、[N2][N3] 計中設定教學 PDF。**寄信上限查無公開文件**，要問計中（cchelp@ntu.edu.tw） |
| SendGrid 免費方案退場 | [S1][S2] Twilio 官方 changelog 兩則 |
| Resend 沒驗證網域只能寄給自己 | [R3] 官方知識庫、[R1][R2] 官方額度與價格 |
| Teams 舊 connector 已停用，改用 Workflows | [T1] Microsoft Learn（2026-10 更新，寫明 2026 年 5 月停用）、[T2] Microsoft 365 開發者部落格 2026-04-14 更新、[T3] 訊息中心 MC1181996 |
| LINE Notify 終止與替代方案 | [L1] 官方終止公告、[L6] 數位時代報導 |
| LINE 台灣價格（2026-11-01 調整） | [L3] LINE 台灣官方公告、[L7] 第三方整理（調整前為 800 元與 1,200 元） |
| LINE 取得 userId 需要 webhook 或驗證過的帳號 | [L4] 官方（追蹤者清單 API 只開放給 verified / premium 帳號）、[L5] 官方（webhook 不接受自簽憑證） |
| Telegram 不需要對內開放 | [TG2] 官方 API（`getUpdates` 與 webhook 二選一）、[TG1] 官方 FAQ |
| SSRF 防護做法 | [O1] OWASP（封鎖私有位址、連線綁在驗證過的 IP、關閉轉址、只允許 http/https）、[SW] Standard Webhooks（webhook 發送端特別容易被利用），與 repo 內 `link_preview.py` 的做法一致 |

**沒有查到官方數字、報告中未採用的說法**：Discord webhook「每 2 秒 5 則」是社群流傳的數字，官方只說依回應標頭處理 [D2]。Slack 的 webhook app 是否占用免費方案的 10 個 app 名額，官方頁面沒有明講，推測會占一個。Amazon SES 的免費額度官方頁面現在寫的是新帳號的 AWS 抵用金，舊的「每月 3,000 則」說法來源互相矛盾，請以官方價格頁為準 [A1]。

---

## 5. 推薦的第一期實作範圍

目標：成員被指派任務、被 @提及、自己相關的任務有新留言時收到 email；管理員可另外設定把通知貼到聊天頻道；自動化規則可以把「通知」當成動作使用。

### 5.1 範圍

做：
- 通用 SMTP 寄信（一組全站設定，後台填寫，可寄測試信）。
- 頻道 webhook：Discord、Slack、Teams、Google Chat、通用 JSON（簽章）。
- `users.email` 與每人通知偏好（即時、每日摘要、關閉；可逐項關閉事件）。
- 發送佇列（outbox）、背景發送迴圈、重試、合併、防洪、發送紀錄頁。
- 提供給自動化規則的兩個動作類型。

不做（留給第二期）：Telegram、ntfy、LINE、關注者、免登入退訂連結、iCal、incoming webhook、各家郵件服務的專屬 API。

### 5.2 資料表（一個 migration）

檔名取下一個可用編號（`0021_notifications.sql`；若自動化規則分支先用掉 0021 就順延，見 `worktree-protocol.md` 第 3 節）。

```sql
-- 成員 email（可空；寫入前一律轉小寫、去空白；不設唯一，允許共用信箱）
ALTER TABLE `users` ADD `email` text;
--> statement-breakpoint
-- 每人通知偏好。沒有這一列 = 全部採預設
CREATE TABLE `notification_prefs` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`email_mode` text DEFAULT 'instant' NOT NULL,   -- instant | digest | off
	`events` text DEFAULT '{}' NOT NULL,            -- JSON，缺鍵 = 預設值，例：{"commented":false}
	`digest_hour` integer DEFAULT 9 NOT NULL,       -- 每日摘要幾點寄（伺服器時區 Asia/Taipei）
	`last_digest_on` text,                          -- YYYY-MM-DD，避免同一天重寄
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- 發送管道。kind = 'email' 全站只有一列（寄信設定）；其餘是頻道 webhook
CREATE TABLE `notify_channels` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,                 -- email | discord | slack | teams | google_chat | webhook
	`name` text NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,  -- 非機密設定 JSON（email：host、port、security、username、fromName、fromAddress）
	`secret_enc` text,                    -- 機密的密文：SMTP 密碼、webhook 網址、通用 webhook 的簽章密鑰
	`secret_hint` text,                   -- 顯示用的遮罩（例：…a1b2）
	`enabled` integer DEFAULT 1 NOT NULL,
	`fail_count` integer DEFAULT 0 NOT NULL,
	`paused_until` integer,
	`last_ok_at` integer,
	`last_error` text,
	`last_error_at` integer,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notify_channels_email_uq` ON `notify_channels` (`kind`) WHERE `kind` = 'email';
--> statement-breakpoint
-- 發送佇列：與造成通知的寫入在同一個 transaction 內寫入
CREATE TABLE `notify_outbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer NOT NULL,
	`event` text NOT NULL,                -- assigned | mentioned | commented | completed | due | rule | test
	`task_id` integer,
	`actor_id` integer,
	`actor_name` text,
	`user_id` integer,                    -- 收件成員（寄 email）；頻道訊息為 NULL
	`channel_id` integer,                 -- 頻道訊息的目標；個人 email 為 NULL
	`payload` text NOT NULL,              -- JSON：title、lines[]、excerpt、url
	`group_key` text NOT NULL,            -- 合併用：u<user>:t<task> 或 c<channel>:t<task>
	`not_before` integer NOT NULL,        -- 合併等待期結束時間
	`status` text DEFAULT 'pending' NOT NULL,  -- pending | sending | sent | failed | skipped
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`sent_at` integer
);
--> statement-breakpoint
CREATE INDEX `notify_outbox_due_idx` ON `notify_outbox` (`status`, `next_attempt_at`);
--> statement-breakpoint
CREATE INDEX `notify_outbox_group_idx` ON `notify_outbox` (`group_key`, `status`);
```

注意：
- 這三張新表**不要**加進 JSON 匯出入與 sync-push 的範圍（`data_transfer_specs.SPECS`），機密不該跟著匯出檔走。`users.email` 是否隨 JSON 匯出，建議帶（`data_transfer.py` 第 369 行附近的 users 查詢），匯入時只補空值。
- `users.email` 要加進稽核快照欄位（`audit.py` 的 `ENTITY_FIELDS["user"]`），否則改 email 不會留紀錄。

### 5.3 設定方式

**原則：管道與機密都在後台網頁設定，存資料庫並加密；`.env` 只放開關與上限。**

理由：152 改 `.env` 要遠端桌面加重啟服務，而寄信設定需要反覆試（填錯密碼、換帳號），在網頁上填並按「寄測試信」才實際。機密加密後，資料庫備份、整站搬家包、root 下載的 `.db` 即使外流也讀不出 SMTP 密碼。

- 加密：AES-256-GCM（`cryptography` 已安裝）。金鑰來源依序為環境變數 `NOTIFY_SECRET_KEY`、檔案 `data/notify.key`（不存在時自動產生 32 bytes 隨機值）。金鑰檔不在備份與搬家包的範圍內（`backup.py` 只帶 `app.db` 與附件），所以還原到新機器後密文解不開，後台要顯示「需要重新輸入」而不是出錯。
- 取捨說明：金鑰和資料庫在同一台機器上，擋的是「備份檔外流」，擋不了「整台 server 被入侵」。後者沒有任何存放方式擋得住。
- API 永遠不回傳機密，只回 `secretHint`；修改時沒帶新值就沿用舊值。
- 權限：新增 capability `integrations.manage`，預設 root，並列入 `PROTECTED_CAPABILITIES`（能設定「server 對外連到哪裡」等同於能利用 server 發請求，不該授予 manager）。

新增環境變數（要同時寫進 `config.py`、`.env.example`、`deploy/windows/env.152.example`、README 的環境變數表）：

| 變數 | 預設 | 用途 |
| --- | --- | --- |
| `NOTIFY_ENABLED` | `true` | 總開關。`false` 時不寫 outbox、不啟動背景迴圈 |
| `NOTIFY_DAILY_CAP` | `300` | 全站每天最多寄幾封 email（Gmail 個人帳號上限約 500）。超過的改併入隔天摘要 |
| `NOTIFY_WEBHOOK_ALLOW_PRIVATE` | `false` | 是否允許 webhook 連到內網位址（自架 n8n、測試用）。與 `LINK_PREVIEW_ALLOW_PRIVATE` 分開 |
| `NOTIFY_SECRET_KEY` | 空 | 選用。設了就不使用 `data/notify.key` |
| `PUBLIC_BASE_URL` | 空 | 通知裡連結的前綴。空時用 `APP_ORIGIN + BASE_PATH`；兩者都沒有就不放連結 |

### 5.4 事件與收件人規則

第一期的內建事件（不需要設定規則就會發生）：

| 事件 | 觸發條件 | 收件人 | 預設 |
| --- | --- | --- | --- |
| `assigned` | 建立任務時已有負責人，或 `assignee_id` 改成另一個人 | 新的負責人 | 開 |
| `mentioned` | 新留言含 @某人；編輯留言時**新增**的 @ | 被提及的人 | 開 |
| `commented` | 任務有新留言 | 負責人、建立者、同一討論串發過言的人 | 開 |
| `completed` | 狀態從非完成變成完成類 | 建立者、負責人 | 關 |
| `due` | 每日摘要時間，任務今天到期或已逾期且未完成 | 負責人 | 開（只出現在每日那一封） |

所有事件共用的過濾規則，寫成一個純函式方便測試：
1. 排除動作者本人（自己改的不通知自己）。
2. 排除停用帳號（`is_active = 0`）、沒有填 email 的人、`email_mode = 'off'` 的人、把該事件關掉的人。
3. 同一則留言同時符合 `mentioned` 與 `commented` 的人只收 `mentioned`。
4. **批次來源不通知**：JSON 匯入、sync-push、稽核還原、整站搬家包還原、CLI。做法是只在下面列的四個 API 寫入點掛通知，這些批次路徑本來就不經過那裡。
5. 任務已軟刪除時不寄。

即時與摘要：
- `instant`：寫入 outbox 時 `not_before = 現在 + 120 秒`。發送時把同一個 `group_key`（同一人、同一任務）所有到期的列合併成一封。看板拖曳、連續編輯因此只會產生一封信。
- `digest`：即時類事件不馬上寄，等每天 `digest_hour` 連同 `due` 一起寄一封。當天沒有任何內容就不寄。
- 防洪：同一收件人一小時超過 20 封時，其餘自動轉入下一次摘要；全站當天超過 `NOTIFY_DAILY_CAP` 也轉入摘要，並在後台顯示警告。

「關注者」第一期不做，由「負責人、建立者、討論串參與者、@提及」涵蓋。第二期加 `task_watchers(task_id, user_id)` 與詳情抽屜的「關注」按鈕時，只要在收件人函式多併一個來源。

### 5.5 動作類型（給自動化規則用）

提供兩個動作，自動化引擎在自己的 transaction 內呼叫同一個入口 `notify.enqueue(conn, ...)`：

```jsonc
// 1. 通知成員：依每個人的偏好送達（第一期 = email）
{ "type": "notify_users",
  "to": ["assignee", "creator", "participants", "mentioned", "user:12", "role:manager"],
  "message": "選填，自訂一句話；可用 {{task.title}}、{{actor.name}}" }

// 2. 貼到頻道：discord / slack / teams / google_chat / webhook 都是這一個
{ "type": "post_to_channel",
  "channelId": 3,
  "message": "選填" }
```

- 規則觸發的通知 `event = 'rule'`，同樣套用 5.4 的過濾規則第 2、5 點與合併、防洪。規則和內建事件同時命中同一人同一任務時，會因 `group_key` 相同而合併成一封，不會重複。
- 通知動作只寫 outbox，不會改任務，所以不會和規則形成迴圈。
- **實作前先看 `claude/automations` 合併後的事件介面。**若它已經在寫入點發出事件，內建通知就註冊成訂閱者，不要另外加第二套掛點；若還沒有，就照 5.6 的四個呼叫點做，並把呼叫點留給自動化引擎共用。

### 5.6 後端：新增與要改的檔案

新增（命名比照既有的 `audit.py`、`audit_events.py`、`audit_revert.py`）：

| 檔案 | 內容 |
| --- | --- |
| `server/app/notify.py` | 對外入口 `enqueue()`、收件人規則（純函式）、偏好讀取與預設值 |
| `server/app/notify_events.py` | 給寫入點呼叫的 `task_created()`、`task_updated()`、`comment_created()`、`comment_edited()`：比對前後資料列、決定事件、寫 outbox。必須在呼叫端的 transaction 內執行；失敗時比照 `record_audit()` 用 SAVEPOINT 包住，只記警告，不讓主操作失敗 |
| `server/app/notify_render.py` | 把合併後的一組 outbox 列組成 email（純文字與簡單 HTML 兩份）及各平台 JSON |
| `server/app/notify_send.py` | `SmtpSender`（標準庫 `smtplib`，465 用 `SMTP_SSL`、587 用 `starttls()`，逾時 15 秒）[P1]；`WebhookSender`（各平台 payload）；`safe_post_json()` |
| `server/app/notify_secrets.py` | 加解密與金鑰載入 |
| `server/app/notify_dispatch.py` | 背景迴圈（見 5.7） |
| `server/app/features/notifications.py` | 兩個 router：個人（`/api/notifications`）與後台（`/api/admin/integrations`） |
| `server/tests/test_notify_*.py` | 見 5.10 |

修改：

| 檔案 | 改動 |
| --- | --- |
| `server/app/features/tasks.py` | `create_task`（約第 212 行 `record_change` 之後）與 `update_task`（第 277 行 `audit_events.task_updated(...)` 之後）各加一行呼叫 `notify_events` |
| `server/app/features/task_comments.py` | `create_comment`（第 300 行 `audit_events.comment_created` 之後）與 `update_comment` 各加一行 |
| `server/app/app.py` | 掛兩個 router。**後台 router 要排在 `admin.router` 之前**（`admin` 有 `/api/admin/*` 的 fallback，檔內已有同樣的註解）。`create_app()` 加參數 `background: bool = False`，為真時以 lifespan 啟動發送迴圈 [F1] |
| `server/app/main.py` | 呼叫 `create_app(..., background=True)`。測試建立的 app 維持預設不啟動 |
| `server/app/config.py` | 5.3 的五個變數（`NOTIFY_ENABLED`、`NOTIFY_WEBHOOK_ALLOW_PRIVATE` 加進 `_BOOL`，`NOTIFY_DAILY_CAP` 加進 `_INT` 與 `_POSITIVE_INT`） |
| `server/app/permissions.py` | `CAPABILITIES`、`CAPABILITY_INFO`（分組 `system`）、`PROTECTED_CAPABILITIES` 加 `integrations.manage` |
| `server/app/features/admin.py` | `AdminUserCreateInput`、`AdminUserUpdateInput`、`to_admin_user` 加 `email` |
| `server/app/features/profile.py` | `ProfileUpdateInput` 與 `_profile` 加 `email`（改自己的 email 不需要輸入密碼） |
| `server/app/features/users.py` | `to_public_user` **不要**加 email（這支 API 所有成員都看得到） |
| `server/app/audit.py` | `ENTITY_FIELDS["user"]` 加 `email` |
| `server/app/link_preview.py` | 不改行為。`check_url`、`_PinnedHTTP`、`_PinnedHTTPS` 直接被 `notify_send.py` 匯入使用 |

API 一覽：

| 方法與路徑 | 權限 | 用途 |
| --- | --- | --- |
| `GET`、`PATCH /api/notifications/prefs` | 登入即可（只能改自己） | 讀寫偏好與自己的 email |
| `POST /api/notifications/test` | 登入即可 | 寄一封測試信給自己；每人 10 分鐘 3 次 |
| `GET /api/admin/integrations` | `integrations.manage` | 寄信設定、頻道清單、今日用量、是否需要重新輸入機密 |
| `PUT /api/admin/integrations/email` | 同上 | 設定 SMTP |
| `POST`、`PATCH`、`DELETE /api/admin/integrations/channels[/{id}]` | 同上 | 頻道 CRUD |
| `POST /api/admin/integrations/channels/{id}/test` | 同上 | 送測試訊息，回傳成功或錯誤訊息（不回傳對方的回應內文） |
| `GET /api/admin/integrations/outbox?status=` | 同上 | 最近 200 筆發送紀錄 |
| `POST /api/admin/integrations/outbox/{id}/retry` | 同上 | 手動重送失敗的一筆 |

Email 內容的細節：
- 一封信只有一個收件人（不用 Cc/Bcc 群發），成員的 email 不會互相曝光，也符合 Gmail 以收件人數計量的方式。
- 主旨例：`[EasyTasks] 王小明把「整理實驗數據」指派給你`。合併多筆時：`[EasyTasks]「整理實驗數據」有 3 項更新`。
- 標頭加 `Auto-Submitted: auto-generated` 與 `X-Auto-Response-Suppress: All`（避免對方的自動回覆又寄回來），並用 `References: <task-<id>@easytasks>` 讓同一任務的信在收件匣裡成串。
- 頁尾固定一行：這是系統通知、請勿直接回覆、到「個人設定 → 通知」可以改成每日摘要或關閉。
- 用 Gmail 寄時，寄件人地址會是那個 Gmail 帳號本身；顯示名稱可設為「EasyTasks 通知」。

各平台 webhook 的 payload：

| kind | 送出的 JSON | 網址限制 |
| --- | --- | --- |
| `discord` | `{"content": "..."}`（截到 2,000 字）[D1] | 主機必須是 `discord.com` 或 `discordapp.com`，路徑以 `/api/webhooks/` 開頭 |
| `slack` | `{"text": "..."}` [SL1] | 主機必須是 `hooks.slack.com` |
| `google_chat` | `{"text": "..."}` [GC1] | 主機必須是 `chat.googleapis.com` |
| `teams` | Adaptive Card 外層：`{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","content":{...}}]}` [T1] | 不寫死主機（Microsoft 換過網址），走通用檢查 |
| `webhook` | `{"type":"task.assigned","timestamp":"...","data":{"task":{...},"actor":{...},"changes":[...]}}`，加 `webhook-id`、`webhook-timestamp`、`webhook-signature: v1,<base64 HMAC-SHA256>` 三個標頭 [SW] | 走通用檢查 |

### 5.7 佇列、重試與單一 worker

HANDOFF 第 7 節規定只能有一個 uvicorn worker。這對通知反而是好事：背景迴圈只會有一個，不需要跨行程的鎖。要注意的是下面四點。

1. **先寫 outbox，再送。** 通知列和任務變更在同一個 transaction 內寫入，API 立刻回應；真正的寄信由背景迴圈做。不可以在 API 請求裡直接連 SMTP：資料庫是單一連線加 `RLock`，在鎖內做網路 I/O 會讓全站卡住，寄信失敗也會變成使用者看到的錯誤。
2. **背景迴圈要常駐。** 不能沿用 `sync_hub` 那種「有人訂閱才啟動」的方式，因為早上的每日摘要要在沒人上線時也寄得出去。用 FastAPI 的 lifespan 在啟動時建立一個 asyncio task，關閉時取消 [F1]。
3. **迴圈每 5 秒做一輪：**
   - 取出 `status = 'pending'`、`not_before` 與 `next_attempt_at` 都已到期的列（一次最多 20 組），標成 `sending`。
   - 依 `group_key` 合併、組訊息，然後**在執行緒池裡**送出（`run_in_threadpool`，專案的密碼雜湊已是這個做法）。送出期間不持有資料庫鎖。
   - 成功標 `sent`；失敗依下表處理。
   - 每分鐘檢查一次是否到了某人的每日摘要時間；每天修剪一次 30 天前的 `sent`、`failed`、`skipped` 列（比照 `changes.maybe_prune`）。
4. **啟動時**把殘留的 `sending` 改回 `pending`。服務在送出途中被重啟時，那一筆可能重寄一次（至少一次送達）。這個取捨可接受，要在設計文件寫明。

重試規則：

| 情況 | 處理 |
| --- | --- |
| 連線逾時、SMTP 4xx、HTTP 5xx、HTTP 408 | 依序等 1 分、5 分、30 分、2 小時、6 小時後重試，第 5 次仍失敗標 `failed` |
| HTTP 429 | 依 `Retry-After` 等待（Slack、Discord、Teams 都會給）[SL2][D2][T1] |
| SMTP 認證失敗、HTTP 401/403/404 | 不重試，標 `failed`，並把該管道暫停（`paused_until`）到管理員重新測試成功為止。避免對 Gmail 連續送錯密碼，也避免 Discord 把來源 IP 列入封鎖（官方：10 分鐘內 10,000 次無效請求會被封）[D2] |
| 同一管道連續失敗 5 次 | 暫停 1 小時，後台顯示警告 |

發送間隔：同一頻道兩則訊息至少隔 1 秒（Slack、Google Chat 的官方上限就是每秒 1 則）。

### 5.8 安全

- **SSRF**：webhook 網址只能由 `integrations.manage`（root）設定，這是第一道限制。第二道沿用連結預覽的做法：只允許 `https`，`check_url()` 解析後每個 IP 都要是公開位址，連線釘在驗證過的 IP，**完全不跟隨轉址**（POST 不需要轉址；OWASP 建議直接關閉 [O1]）。`NOTIFY_WEBHOOK_ALLOW_PRIVATE=true` 才放行內網與 `http`。
- **要另外擋的一個洞**：152 自己的位址 `140.112.180.152` 是公開 IP，現有的私有位址清單擋不到它，同機的 Gitea 與 pyDMS 都掛在那個位址的 nginx 後面。webhook 的目標主機若等於 `APP_ORIGIN` 的主機要拒絕。連結預覽目前也有同樣的情況，可另開一個小修正處理，不在本期範圍。
- **不外洩回應內容**：測試與發送紀錄只存狀態碼與本系統自己的錯誤訊息，不存對方回應的內文。
- **機密**：見 5.3。log 與稽核紀錄不得出現 SMTP 密碼與 webhook 網址（稽核只記「更新了寄信設定」）。
- **內容外流**：通知會經過 Google、Discord 等校外服務。第一期的內容包含任務標題、變更摘要、留言前 200 字；不含描述全文與附件。這一點在後台設定頁要有一行說明。
- **寄件帳號**：建議新開專用的 Gmail 帳號，不要用個人帳號。個人帳號改密碼時應用程式密碼會全部失效 [G1]，而且寄件人會顯示成那個人。

### 5.9 前端與部署

前端（比照 HANDOFF 第 13 節的慣例）：

| 位置 | 改動 |
| --- | --- |
| `src/shared/notifications.ts` | zod schema：偏好、管道、發送紀錄 |
| `src/shared/permissions.ts` | 加 `integrations.manage`（pytest 會比對前後端一致） |
| `src/shared/users.ts`、`src/shared/admin.ts` | 後台使用者與個人資料加 `email`；`publicUser` 不加 |
| `src/web/features/settings/SettingsPage.tsx` | 新區塊「通知」：email、「寄測試信給我」、模式三選一、事件勾選 |
| `src/web/features/admin/AdminUsersPage.tsx`、`AdminDialogs.tsx` | 成員的 email 欄位（管理者可代填） |
| `src/web/features/integrations/`（新） | `IntegrationsPage.tsx`、`api.ts`、`model.ts`、`model.test.ts`、css。三個區塊：寄信設定（預設值按鈕：Gmail、臺大 NTU Mail、自訂）、頻道清單（新增、測試、狀態與最後錯誤）、發送紀錄 |
| `src/web/routes.tsx` | `admin/integrations` |
| `src/web/shell/nav.ts` | `{ key: 'admin-integrations', label: '通知與串聯', to: '/admin/integrations', capability: 'integrations.manage' }` |

即時同步：管道設定頁只有 root 會看，mutation 後自行重抓即可，不需要新增 `changes` 的 entity type。成員 email 變更沿用既有的 `user` 流水。

文件：新增 `docs/design/notifications.md`；更新 `docs/HANDOFF.md`（功能表、程式地圖、環境變數、已知限制第 14 點）、`docs/permissions.md`、`docs/DEPLOY-152.md`、README 環境變數表、`PROGRESS.md`。

**152 上線步驟（放進 DEPLOY-152.md）：**

1. 先在 152 確認對外連線（PowerShell）：`Test-NetConnection smtp.gmail.com -Port 465`，要看到 `TcpTestSucceeded : True`。失敗就改測 587，再不行要請網管放行或改用 `smtps.ntu.edu.tw`。
2. 跑 `C:\EasyTasksSheet\deploy\windows\update_easytasks.bat`，要跑到 `[OK] Update done`。migration 會自動套用；這一期沒有新的 Python 套件，也沒有必填的 `.env` 變數。
3. 用校內電腦確認線上的 js 檔名已更換（DEPLOY-152.md「確認線上是哪一版」）。
4. root 登入 → 通知與串聯 → 填寄信設定 → 寄測試信。
5. 請成員到個人設定填 email（或由管理者在成員管理代填）。

### 5.10 測試

- pytest：收件人規則（純函式，逐條過濾規則各一個案例）；outbox 與主操作同一個 transaction（主操作失敗時不留通知、通知寫入失敗時主操作照常）；發送迴圈以假的 sender 與注入時鐘測合併、重試間隔、429、暫停、每日上限、啟動時回復 `sending`；SSRF（私有位址、迴圈位址、非標準 IP 寫法、轉址、`APP_ORIGIN` 主機都要被拒）；機密加解密與「API 不回傳機密」；`test_permissions.py` 的 `PROBES` 補上新 capability。
- 假的 sender 以 `app.state.notify_senders` 注入，與現有的 `app.state.github_client`、`app.state.link_fetcher` 同一個做法。
- vitest：`model.test.ts`（偏好預設值合併、表單驗證）。
- E2E：`tests/e2e/notifications.spec.ts`。以 `NOTIFY_WEBHOOK_ALLOW_PRIVATE=true` 把通用 webhook 指到測試自己開的本機接收端，驗證「指派任務 → 收到一則 payload」與「個人設定關閉後不再收到」。
- 子路徑：通知裡的連結要用 `BASE_PATH=/easytasks` 實際點過一次（HANDOFF 第 11 節 4a）。

---

## 6. 第二期以後的候選

| 項目 | 說明 | 規模 |
| --- | --- | --- |
| Telegram 個人推播 | 管理員設 bot token；成員在個人設定按「連結 Telegram」，開啟 `t.me/<bot>?start=<一次性代碼>`，背景迴圈用 `getUpdates` 收到後綁定 chat id。不需要對內開放 [TG2][TG4] | 中 |
| ntfy | 管道 kind 加一個；公開服務或自架皆可。自架時 iOS 即時推播要設 `upstream-base-url` [NT2] | 小 |
| 關注者 | `task_watchers` 表、詳情抽屜的「關注」按鈕、留言後自動關注 | 中 |
| 免登入退訂連結 | 信尾放簽章過的連結，點了直接把 `email_mode` 改成 `off` | 小 |
| 到期提醒進階 | 到期前 N 天、依賴任務延後時通知下游負責人（接 `dependency_calc.py`） | 中 |
| Gitea 事件進來 | 同機 Gitea 的 push 或 issue 事件寫成任務留言；照 `/api/eng/worktrees/report` 的 token 驗證做 | 中 |
| iCal 訂閱 | 每人一條含隨機 token 的 `.ics` 網址。等 152 有公開網域與正式憑證後才有實際價值；在那之前可先做「下載 .ics 檔」的一次性匯出 | 小到中 |
| LINE | 維持不建議。若日後一定要，只適合「每週一則摘要推到群組」這種低頻用途，而且要另外找一個公開的 HTTPS 端點來接 LINE 的 webhook | 大 |

---

## 7. 參考來源（查閱日期皆為 2026-12-01）

**Gmail 與 Google**
- [G1] Google 帳戶說明：Sign in with app passwords — https://support.google.com/accounts/answer/185833
- [G2] Google Workspace 管理員說明：Transition from less secure apps to OAuth — https://knowledge.workspace.google.com/admin/sync/transition-from-less-secure-apps-to-oauth
- [G3] Google Workspace 管理員說明：Send email from a printer, scanner, or app — https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app
- [G4] Gmail 說明：寄信達到上限（每天 500 封、單封 500 位收件人）— https://support.google.com/mail/answer/22839
- [G5] Gmail sending limits in Google Workspace — https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace
- [G6] Email sender guidelines — https://support.google.com/a/answer/81126
- [G7] 第三方佐證：Nylas — https://developer.nylas.com/docs/cookbook/email/gmail-smtp-settings/ ；SMTP 限制整理 — https://serversmtp.com/limits-of-gmail-smtp-server/
- [GC1] Google Chat：Build a Google Chat app as a webhook — https://developers.google.com/workspace/chat/quickstart/webhooks

**臺大**
- [N1] NTU Mail 電子郵件服務 — https://ntumail.cc.ntu.edu.tw/ntumailfaq
- [N2] 計中 Outlook 2019 設定教學 — https://ntumail.cc.ntu.edu.tw/ntumailfaq/pdf/WMWO2019TP-20200807.pdf
- [N3] 計中 macOS 設定教學 — https://ntumail.cc.ntu.edu.tw/ntumailfaq/pdf/MacOS_POP-20230620.pdf

**交易型郵件**
- [R1] Resend：Account quotas and limits — https://resend.com/docs/knowledge-base/account-quotas-and-limits
- [R2] Resend 價格 — https://resend.com/pricing
- [R3] Resend：403 error using resend.dev domain — https://resend.com/docs/knowledge-base/403-error-resend-dev-domain
- [R4] Resend：Send with SMTP — https://resend.com/docs/send-with-smtp
- [S1] Twilio changelog：SendGrid free plan（2025-05-27）— https://www.twilio.com/en-us/changelog/sendgrid-free-plan
- [S2] Twilio changelog：Changes coming to SendGrid's free plans — https://www.twilio.com/en-us/changelog/changes-coming-to-sendgrid-s-free-plans
- [M1] Mailgun 價格 — https://www.mailgun.com/pricing/
- [M2] G2 的 Mailgun 價格整理 — https://www.g2.com/products/mailgun/pricing
- [B1] Brevo free SMTP server — https://www.brevo.com/free-smtp-server/
- [B2] Brevo：Comply with Gmail, Yahoo, and Microsoft's requirements for email senders — https://help.brevo.com/hc/en-us/articles/14925263522578
- [B3] Brevo：Why you need to replace your free email address with a professional one — https://help.brevo.com/hc/en-us/articles/4410613910418 （本次直接開啟被拒，內容取自搜尋結果摘要）
- [A1] Amazon SES 價格 — https://aws.amazon.com/ses/pricing/
- [A2] Amazon SES：Request production access — https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html

**聊天與推播**
- [SL1] Slack：Sending messages using incoming webhooks — https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
- [SL2] Slack：Rate limits — https://docs.slack.dev/apis/web-api/rate-limits
- [SL3] Slack：Usage limits for free workspaces — https://slack.com/help/articles/115002422943
- [D1] Discord：Webhook resource — https://docs.discord.com/developers/resources/webhook
- [D2] Discord：Rate limits — https://docs.discord.com/developers/topics/rate-limits
- [T1] Microsoft Learn：Create an Incoming Webhook（2026-10-26 版）— https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook
- [T2] Microsoft 365 開發者部落格：Retirement of Office 365 connectors within Microsoft Teams — https://devblogs.microsoft.com/microsoft365dev/retirement-of-office-365-connectors-within-microsoft-teams/
- [T3] 訊息中心 MC1181996（第三方鏡像）— https://mc.merill.net/message/MC1181996
- [TG1] Telegram Bots FAQ — https://core.telegram.org/bots/faq
- [TG2] Telegram Bot API — https://core.telegram.org/bots/api
- [TG3] Telegram：Bots, an introduction for developers — https://core.telegram.org/bots
- [TG4] Telegram Bot Features（deep linking）— https://core.telegram.org/bots/features
- [NT1] ntfy：Publishing — https://docs.ntfy.sh/publish/
- [NT2] ntfy：Configuration — https://docs.ntfy.sh/config/
- [NT3] ntfy：Release notes — https://docs.ntfy.sh/releases/
- [NT4] Linuxiac：Ntfy 2.16 Released — https://linuxiac.com/?p=205988

**LINE**
- [L1] LINE Notify 終止服務公告 — https://notify-bot.line.me/closing-announce
- [L2] LINE Developers：Messaging API pricing — https://developers.line.biz/en/docs/messaging-api/pricing/
- [L3] LINE 台灣：官方帳號價格方案 2026-11-01 調整 — https://tw.linebiz.com/column/LINEOA-2026-Price-Plan/
- [L4] LINE Developers：Get user IDs — https://developers.line.biz/en/docs/messaging-api/getting-user-ids/
- [L5] LINE Developers：Build a bot（webhook 網址要求）— https://developers.line.biz/en/docs/messaging-api/building-bot/
- [L6] 數位時代：LINE Notify 3 月底結束服務 — https://www.bnext.com.tw/article/88845/
- [L7] Omnichat：LINE 官方帳號費用 2026 — https://blog.omnichat.ai/tw/line-2-0-official-account-pricing/

**自動化平台與 webhook 規範**
- [Z1] Zapier 價格 — https://zapier.com/pricing
- [Z2] Zapier 社群：Free vs paid plans — https://community.zapier.com/code-webhooks-52/free-vs-paid-plans-33647
- [I1] IFTTT：What is the Webhooks service?（本次直接開啟被拒，內容取自搜尋結果摘要）— https://help.ifttt.com/hc/en-us/articles/115010230347
- [I2] IFTTT 方案 — https://ifttt.com/plans
- [MK1] Make 價格 — https://www.make.com/en/pricing
- [MK2] Make 社群：Does the free plan include the use of Webhooks? — https://community.make.com/t/does-the-free-plan-include-the-use-of-webhooks/103223
- [N8] n8n 價格（自架社群版免費；webhook 節點文件本次未直接核對）— https://n8n.io/pricing/
- [SW] Standard Webhooks 規範 — https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md

**行事曆、安全、實作**
- [C1] Google 日曆說明：Subscribe to someone's Google Calendar — https://support.google.com/calendar/answer/37100
- [C2] Microsoft 支援：Import or subscribe to a calendar in Outlook.com or Outlook on the web — https://support.microsoft.com/en-us/office/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web-cff1429c-5af6-41ec-a5b4-74f2c278e98c
- [C3] 第三方對 Google 日曆更新間隔的觀察 — https://usecarly.com/blog/google-calendar-ics-refresh-rate/ ；https://help.cheqroom.com/en/articles/1000547-how-often-does-google-update-its-calendar-feeds
- [O1] OWASP：Server-Side Request Forgery Prevention Cheat Sheet — https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
- [P1] Python 標準庫 smtplib — https://docs.python.org/3/library/smtplib.html
- [F1] FastAPI：Lifespan Events — https://fastapi.tiangolo.com/advanced/events/
- [X1] Microsoft Exchange 團隊：Exchange Online SMTP AUTH 基本驗證停用時程更新（若日後考慮用 Microsoft 365 信箱寄信：2026 年 12 月底起預設停用，最終移除日期 2027 下半年公布）— https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835

**repo 內對照的檔案**
`docs/HANDOFF.md`、`docs/DEPLOY-152.md`、`server/migrations/0000_init.sql`、`0016_task_comments.sql`、`0018_audit_log.sql`、`0019_users_in_overview.sql`、`server/app/app.py`、`main.py`、`config.py`、`db.py`、`link_preview.py`、`github.py`、`sync_hub.py`、`presence.py`、`audit.py`、`audit_events.py`、`permissions.py`、`features/tasks.py`、`features/task_comments.py`、`features/profile.py`、`features/users.py`、`features/admin.py`、`features/eng_attach.py`、`data_transfer.py`、`deploy/windows/env.152.example`、`deploy/windows/nginx-easytasks.conf`、`src/web/shell/nav.ts`、`src/web/routes.tsx`、`src/web/lib/sync.ts`、`src/web/lib/openTask.ts`、`src/shared/users.ts`。
