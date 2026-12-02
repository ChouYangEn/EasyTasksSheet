-- 回報箱（docs/design/report-box.md）：回報可「轉成任務」，記住轉成的任務與轉換者 / 時間。
-- 任務被硬刪除（目前只有軟刪除）時關聯設為 NULL。不刪任何欄位：舊的排程日（scheduled_date）原封保留。
ALTER TABLE `feedback_items` ADD `task_id` integer REFERENCES `tasks`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE `feedback_items` ADD `converted_at` integer;
--> statement-breakpoint
ALTER TABLE `feedback_items` ADD `converted_by` integer REFERENCES `users`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX `feedback_task_idx` ON `feedback_items` (`task_id`);
--> statement-breakpoint
-- 狀態改為「待處理 / 已轉任務 / 已解決」：舊的「已排程」改回「待處理」（排程日仍在 scheduled_date，畫面顯示「原排程」）。
-- 不更動 updated_at，多台電腦同步不會因此判定為新的修改。
UPDATE `feedback_items` SET `status` = 'open' WHERE `status` = 'scheduled';
