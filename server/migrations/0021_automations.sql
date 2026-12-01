-- 自動化規則（docs/design/automations.md）：「某件事發生時，自動做另一件事」。
-- scope = 'global'：任何任務發生事件都檢查（task_id 為 NULL）；scope = 'task'：綁在某個任務上（task_id = 規則所屬任務），
-- 監看的任務記在 trigger_config.taskId。trigger_config / conditions / actions 為 JSON（格式見設計文件）。
-- 規則所屬任務被「永久刪除」時規則一併刪除；軟刪除時規則保留但不執行（還原任務後恢復）。
CREATE TABLE `automation_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text,
	`name` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`scope` text NOT NULL CHECK (`scope` IN ('global', 'task')),
	`task_id` integer REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	`trigger_type` text NOT NULL,
	`trigger_config` text DEFAULT '{}' NOT NULL,
	`conditions` text DEFAULT '{}' NOT NULL,
	`actions` text DEFAULT '[]' NOT NULL,
	`created_by` integer REFERENCES `users`(`id`) ON DELETE SET NULL,
	`updated_by` integer REFERENCES `users`(`id`) ON DELETE SET NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_run_at` integer,
	`last_run_status` text,
	CHECK ((`scope` = 'task') = (`task_id` IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `automation_rules_trigger_idx` ON `automation_rules` (`trigger_type`, `enabled`);
--> statement-breakpoint
CREATE INDEX `automation_rules_task_idx` ON `automation_rules` (`task_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_rules_uid_uq` ON `automation_rules` (`uid`);
--> statement-breakpoint
CREATE TRIGGER `automation_rules_uid_ai` AFTER INSERT ON `automation_rules` WHEN NEW.`uid` IS NULL
BEGIN UPDATE `automation_rules` SET `uid` = lower(hex(randomblob(16))) WHERE `id` = NEW.`id`; END;
--> statement-breakpoint
-- 執行紀錄：每條規則只保留最近 RUNS_KEEP_PER_RULE 筆（server/app/automations.py）。
-- status：success（動作全部完成）/ failed（任一動作失敗，該規則的改動全部不套用）/ skipped（循環保護略過）。
CREATE TABLE `automation_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rule_id` integer NOT NULL REFERENCES `automation_rules`(`id`) ON DELETE CASCADE,
	`ts` integer NOT NULL,
	`status` text NOT NULL CHECK (`status` IN ('success', 'failed', 'skipped')),
	`task_id` integer,
	`task_title` text,
	`event` text NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`depth` integer DEFAULT 0 NOT NULL,
	`actor_id` integer
);
--> statement-breakpoint
CREATE INDEX `automation_runs_rule_idx` ON `automation_runs` (`rule_id`, `id`);
--> statement-breakpoint
CREATE INDEX `automation_runs_ts_idx` ON `automation_runs` (`ts`);
--> statement-breakpoint
-- 任務最後一次由自動化修改的標記：auto_at 與 updated_at 相同時，代表最後一次更新是自動化做的（畫面顯示「自動化」）。
ALTER TABLE `tasks` ADD `auto_rule_id` integer;
--> statement-breakpoint
ALTER TABLE `tasks` ADD `auto_rule_name` text;
--> statement-breakpoint
ALTER TABLE `tasks` ADD `auto_at` integer;
--> statement-breakpoint
-- 討論區的系統訊息（自動化留言）：author_id 為 NULL，顯示名稱用 system_label（例如「自動化「審查完成」」）。
ALTER TABLE `task_comments` ADD `system_label` text;
