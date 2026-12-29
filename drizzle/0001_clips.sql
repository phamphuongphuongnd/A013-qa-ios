CREATE TABLE `app_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `clips` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`source_id` integer,
	`name` text NOT NULL,
	`origin` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`sample_rate` integer,
	`file_path` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`settings_json` text,
	`settings_hash` text,
	`video_path` text,
	`video_style_json` text,
	`video_bytes` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `clips`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `clips_created_idx` ON `clips` (`created_at`);--> statement-breakpoint
CREATE INDEX `clips_source_idx` ON `clips` (`source_id`);--> statement-breakpoint
CREATE INDEX `clips_hash_idx` ON `clips` (`source_id`,`settings_hash`) WHERE "clips"."settings_hash" is not null;--> statement-breakpoint
CREATE TABLE `favorites` (
	`effect_id` text PRIMARY KEY NOT NULL,
	`pinned_at` integer NOT NULL
);
