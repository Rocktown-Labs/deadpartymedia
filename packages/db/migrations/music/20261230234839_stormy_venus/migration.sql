CREATE TABLE `backfill_sync_locks` (
	`name` text PRIMARY KEY,
	`run_id` text NOT NULL,
	`lease_expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
