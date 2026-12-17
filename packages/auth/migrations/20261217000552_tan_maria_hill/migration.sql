CREATE TABLE `auth_apikey` (
	`id` text PRIMARY KEY,
	`config_id` text DEFAULT 'default' NOT NULL,
	`name` text,
	`start` text,
	`reference_id` text NOT NULL,
	`prefix` text,
	`key` text NOT NULL,
	`refill_interval` integer,
	`refill_amount` integer,
	`last_refill_at` integer,
	`enabled` integer DEFAULT true,
	`rate_limit_enabled` integer DEFAULT true,
	`rate_limit_time_window` integer,
	`rate_limit_max` integer,
	`request_count` integer DEFAULT 0,
	`remaining` integer,
	`last_request` integer,
	`expires_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`permissions` text,
	`metadata` text,
	CONSTRAINT `fk_auth_apikey_reference_id_auth_user_id_fk` FOREIGN KEY (`reference_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `auth_apikey_key_idx` ON `auth_apikey` (`key`);--> statement-breakpoint
CREATE INDEX `auth_apikey_reference_idx` ON `auth_apikey` (`reference_id`);--> statement-breakpoint
CREATE INDEX `auth_apikey_config_idx` ON `auth_apikey` (`config_id`);