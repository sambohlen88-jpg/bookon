CREATE TYPE "public"."tee_block_kind" AS ENUM('competition', 'maintenance', 'members', 'closed', 'other');--> statement-breakpoint
CREATE TYPE "public"."tee_booking_source" AS ENUM('staff', 'online');--> statement-breakpoint
CREATE TYPE "public"."tee_booking_status" AS ENUM('booked', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."rate_days" ADD VALUE 'school_holiday';--> statement-breakpoint
CREATE TABLE "tee_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"date" date NOT NULL,
	"time_from" text,
	"time_to" text,
	"tee" smallint,
	"kind" "tee_block_kind" NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tee_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"play_date" date NOT NULL,
	"time" text NOT NULL,
	"start_time" timestamp with time zone NOT NULL,
	"tee" smallint DEFAULT 1 NOT NULL,
	"holes" smallint NOT NULL,
	"players" smallint NOT NULL,
	"name" text NOT NULL,
	"other_names" text,
	"phone" text,
	"email" text,
	"notes" text,
	"source" "tee_booking_source" DEFAULT 'staff' NOT NULL,
	"status" "tee_booking_status" DEFAULT 'booked' NOT NULL,
	"checked_in_at" timestamp with time zone,
	"checked_in_by" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tee_bookings_players_check" CHECK ("tee_bookings"."players" between 1 and 5),
	CONSTRAINT "tee_bookings_holes_check" CHECK ("tee_bookings"."holes" in (9, 18))
);
--> statement-breakpoint
CREATE TABLE "tee_sheets" (
	"course_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"settings" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tee_blocks" ADD CONSTRAINT "tee_blocks_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_sheets" ADD CONSTRAINT "tee_sheets_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_sheets" ADD CONSTRAINT "tee_sheets_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tee_blocks_course_date_idx" ON "tee_blocks" USING btree ("course_id","date");--> statement-breakpoint
CREATE INDEX "tee_bookings_course_date_idx" ON "tee_bookings" USING btree ("course_id","play_date");