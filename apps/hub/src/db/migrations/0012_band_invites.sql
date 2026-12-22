CREATE TABLE `band_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`band_id` text NOT NULL,
	`invited_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	FOREIGN KEY (`band_id`) REFERENCES `bands`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `band_invites_code_hash_unique` ON `band_invites` (`code_hash`);--> statement-breakpoint
CREATE INDEX `band_invites_band_id_idx` ON `band_invites` (`band_id`);--> statement-breakpoint
CREATE INDEX `band_invites_invited_by_idx` ON `band_invites` (`invited_by`);--> statement-breakpoint
CREATE INDEX `band_invites_expires_at_idx` ON `band_invites` (`expires_at`);--> statement-breakpoint
-- Nothing is deployed (ADR 0012): an open score invite has no band to move to.
DROP TABLE `score_invites`;