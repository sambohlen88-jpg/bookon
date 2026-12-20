ALTER TABLE "courses" ADD COLUMN "read_times" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "bookon_booking" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "members_club" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Courses BookOn reads today keep their times (owner's decision, 20 December 2026). MiClub stays paused in code.
UPDATE "courses" SET "read_times" = true WHERE "enabled" = true AND "platform" IN ('quick18', 'ygb');
