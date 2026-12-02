-- 工程追蹤：worktree 紀錄所屬專案（docs/design/eng-tracking.md §16）。
-- project_set = 0：自動（依 repo 名稱 / GitHub 連動對應專案，project_id 不使用）；
-- project_set = 1：手動指定（project_id 為 NULL 表示「不屬於任何專案」）。
ALTER TABLE `worktree_records` ADD `project_id` integer REFERENCES `projects`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `worktree_records` ADD `project_set` integer DEFAULT 0 NOT NULL;
