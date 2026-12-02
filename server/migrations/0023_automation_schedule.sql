-- 自動化規則的日期觸發（docs/design/automations.md §13）：到期前 N 天、已逾期、開始日到了。
-- 每天固定時間由背景排程掃描一次（服務啟動時補跑錯過的）。
--
-- 去重：同一條規則 × 同一個任務只記一列，fired_for = 觸發時依據的日期（到期日或開始日）。
-- 任務目前的日期與 fired_for 相同就不再觸發；日期被改了，下一次掃描符合時可以再觸發一次（並更新 fired_for）。
-- 規則或任務刪除時一併刪除。
CREATE TABLE `automation_schedule_fired` (
	`rule_id` integer NOT NULL REFERENCES `automation_rules`(`id`) ON DELETE CASCADE,
	`task_id` integer NOT NULL REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	`fired_for` text NOT NULL,
	`fired_at` integer NOT NULL,
	PRIMARY KEY (`rule_id`, `task_id`)
);
--> statement-breakpoint
CREATE INDEX `automation_schedule_fired_task_idx` ON `automation_schedule_fired` (`task_id`);
--> statement-breakpoint
-- 排程狀態（鍵值）：lastScanDay（最後一次排定掃描所屬的日期，站台時區）、lastScanAt（unix ms）、lastScanSummary（JSON）
CREATE TABLE `automation_schedule_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
