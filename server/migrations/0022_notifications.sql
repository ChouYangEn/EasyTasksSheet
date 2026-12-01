-- 通知串聯第一期（docs/design/notifications.md）：成員 email、每人通知偏好、發送管道（SMTP / 頻道 webhook）、發送佇列。
-- 這幾張表不在 JSON 匯出入與 sync-push 的範圍內（機密不跟著匯出檔走）。
-- 成員 email（可空；寫入前一律轉小寫、去空白；不設唯一，允許共用信箱）
ALTER TABLE `users` ADD `email` text;
--> statement-breakpoint
-- 每人通知偏好。沒有這一列 = 全部採預設
CREATE TABLE `notification_prefs` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`email_mode` text DEFAULT 'instant' NOT NULL,
	`events` text DEFAULT '{}' NOT NULL,
	`digest_hour` integer DEFAULT 9 NOT NULL,
	`last_digest_on` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- 發送管道。kind = 'email' 全站只有一列（寄信設定）；其餘是頻道 webhook
CREATE TABLE `notify_channels` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,
	`secret_enc` text,
	`secret_hint` text,
	`enabled` integer DEFAULT 1 NOT NULL,
	`fail_count` integer DEFAULT 0 NOT NULL,
	`paused_until` integer,
	`last_ok_at` integer,
	`last_error` text,
	`last_error_at` integer,
	`last_sent_at` integer,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notify_channels_email_uq` ON `notify_channels` (`kind`) WHERE `kind` = 'email';
--> statement-breakpoint
-- 發送佇列：與造成通知的寫入在同一個 transaction 內寫入。
-- status：pending（等待合併 / 發送）| sending | sent | failed | skipped | digest（併入下一次每日摘要）
CREATE TABLE `notify_outbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer NOT NULL,
	`event` text NOT NULL,
	`task_id` integer,
	`actor_id` integer,
	`actor_name` text,
	`user_id` integer,
	`channel_id` integer,
	`payload` text NOT NULL,
	`group_key` text NOT NULL,
	`not_before` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`sent_at` integer,
	`batch_id` text
);
--> statement-breakpoint
CREATE INDEX `notify_outbox_due_idx` ON `notify_outbox` (`status`, `next_attempt_at`);
--> statement-breakpoint
CREATE INDEX `notify_outbox_group_idx` ON `notify_outbox` (`group_key`, `status`);
--> statement-breakpoint
CREATE INDEX `notify_outbox_user_idx` ON `notify_outbox` (`user_id`, `status`, `sent_at`);
--> statement-breakpoint
-- 全站通知設定（鍵值）：例如 includeCommentBody（信與頻道訊息是否附上留言內文，預設關閉）
CREATE TABLE `notify_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
