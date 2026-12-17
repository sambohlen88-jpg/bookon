DROP TABLE "coach_busy" CASCADE;--> statement-breakpoint
DROP TABLE "coach_contacts" CASCADE;--> statement-breakpoint
DROP TABLE "coach_photos" CASCADE;--> statement-breakpoint
DROP TABLE "coaches" CASCADE;--> statement-breakpoint
DROP TABLE "group_bookings" CASCADE;--> statement-breakpoint
DROP TABLE "group_sessions" CASCADE;--> statement-breakpoint
DROP TABLE "lesson_bookings" CASCADE;--> statement-breakpoint
DROP TYPE "public"."coach_status";--> statement-breakpoint
DROP TYPE "public"."group_booking_status";--> statement-breakpoint
DROP TYPE "public"."lesson_status";
--> statement-breakpoint
DELETE FROM "app_settings" WHERE "key" = 'lesson_payments';