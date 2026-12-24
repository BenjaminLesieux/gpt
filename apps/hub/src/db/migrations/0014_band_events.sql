CREATE TABLE `band_events` (
	`id` text PRIMARY KEY NOT NULL,
	`band_id` text NOT NULL,
	`song_id` text,
	`project_id` text,
	`account_id` text,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`band_id`) REFERENCES `bands`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`song_id`) REFERENCES `songs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `band_events_band_id_created_at_idx` ON `band_events` (`band_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `band_events_song_id_created_at_idx` ON `band_events` (`song_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `band_events_account_id_idx` ON `band_events` (`account_id`);