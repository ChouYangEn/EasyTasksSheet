-- 站內通知中心（docs/design/notifications.md §15）：不需要任何外部帳號的通知投遞管道。
-- 與 email 共用同一套事件與收件人規則（notify.deliver）；這張表不在 JSON 匯出入與 sync-push 的範圍內。
-- task_id 不設外鍵：任務是軟刪除，已刪除任務的通知在清單與未讀數中隱藏，還原任務後重新出現。
CREATE TABLE `inbox_notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`event` text NOT NULL,
	`task_id` integer,
	`actor_id` integer,
	`actor_name` text,
	`title` text NOT NULL,
	`line` text NOT NULL,
	`excerpt` text,
	`count` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`read_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `inbox_user_idx` ON `inbox_notifications` (`user_id`, `id`);
--> statement-breakpoint
CREATE INDEX `inbox_unread_idx` ON `inbox_notifications` (`user_id`, `read_at`);
--> statement-breakpoint
-- 每人「站內」逐項開關（只存與預設不同的鍵，同 events 欄位）與當天是否已產生到期提醒
ALTER TABLE `notification_prefs` ADD `inbox_events` text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE `notification_prefs` ADD `inbox_due_on` text;
