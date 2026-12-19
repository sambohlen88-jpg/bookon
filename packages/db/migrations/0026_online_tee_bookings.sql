ALTER TYPE "public"."tee_booking_status" ADD VALUE 'held';--> statement-breakpoint
ALTER TYPE "public"."tee_booking_status" ADD VALUE 'abandoned';--> statement-breakpoint
CREATE TABLE "tee_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"reason" text NOT NULL,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tee_refunds_amount_check" CHECK ("tee_refunds"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "clubs" ADD COLUMN "online_booking" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clubs" ADD COLUMN "free_cancel_hours" smallint DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "clubs" ADD COLUMN "email_online_bookings" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "manage_token" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "hold_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "price_lines" jsonb;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "checkout_id" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "payment_id" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "paid_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "refund_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "free_cancel_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "counter_paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "counter_paid_by" text;--> statement-breakpoint
ALTER TABLE "tee_refunds" ADD CONSTRAINT "tee_refunds_booking_id_tee_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."tee_bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_refunds" ADD CONSTRAINT "tee_refunds_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tee_refunds_club_created_idx" ON "tee_refunds" USING btree ("club_id","created_at");--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tee_bookings_club_paid_idx" ON "tee_bookings" USING btree ("club_id","paid_at");--> statement-breakpoint
CREATE INDEX "tee_bookings_user_idx" ON "tee_bookings" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_manage_token_unique" UNIQUE("manage_token");--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_checkout_id_unique" UNIQUE("checkout_id");--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_refund_check" CHECK ("tee_bookings"."refund_cents" between 0 and "tee_bookings"."paid_cents");