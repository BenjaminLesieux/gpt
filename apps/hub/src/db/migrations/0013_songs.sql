CREATE TABLE `songs` (
	`id` text PRIMARY KEY NOT NULL,
	`band_id` text NOT NULL,
	`name` text NOT NULL,
	`stage` text DEFAULT 'idea' NOT NULL,
	`shelved_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`band_id`) REFERENCES `bands`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `songs_band_id_idx` ON `songs` (`band_id`);--> statement-breakpoint
-- Nothing is deployed (ADR 0012): a score has no song to belong to, so it goes,
-- and the cascades take its tokens and claims with it.
DELETE FROM `scores`;--> statement-breakpoint
-- Rebuilt rather than altered: ADD COLUMN as generated loses the cascade.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_scores` (
	`id` text PRIMARY KEY NOT NULL,
	`band_id` text NOT NULL,
	`song_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`band_id`) REFERENCES `bands`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`song_id`) REFERENCES `songs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP TABLE `scores`;--> statement-breakpoint
ALTER TABLE `__new_scores` RENAME TO `scores`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `scores_song_id_unique` ON `scores` (`song_id`);--> statement-breakpoint
CREATE INDEX `scores_band_id_idx` ON `scores` (`band_id`);
