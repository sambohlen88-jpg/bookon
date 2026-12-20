CREATE TABLE "tee_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"role" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"user_id" uuid,
	"status" text DEFAULT 'checkout' NOT NULL,
	"amount_cents" integer NOT NULL,
	"applied_cents" integer DEFAULT 0 NOT NULL,
	"refund_cents" integer DEFAULT 0 NOT NULL,
	"provider" text NOT NULL,
	"checkout_id" text,
	"payment_id" text,
	"expires_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tee_payments_checkout_id_unique" UNIQUE("checkout_id"),
	CONSTRAINT "tee_payments_amount_check" CHECK ("tee_payments"."amount_cents" > 0),
	CONSTRAINT "tee_payments_refund_check" CHECK ("tee_payments"."refund_cents" between 0 and "tee_payments"."amount_cents" and "tee_payments"."applied_cents" between 0 and "tee_payments"."amount_cents")
);
--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "pay_by" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "applied_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "share_token" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "partner_emails" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "card_customer_id" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "card_id" text;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "card_declined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tee_refunds" ADD COLUMN "payment_row_id" uuid;--> statement-breakpoint
ALTER TABLE "tee_payments" ADD CONSTRAINT "tee_payments_booking_id_tee_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."tee_bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_payments" ADD CONSTRAINT "tee_payments_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tee_payments" ADD CONSTRAINT "tee_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tee_payments_booking_idx" ON "tee_payments" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "tee_payments_club_paid_idx" ON "tee_payments" USING btree ("club_id","paid_at");--> statement-breakpoint
ALTER TABLE "tee_refunds" ADD CONSTRAINT "tee_refunds_payment_row_id_tee_payments_id_fk" FOREIGN KEY ("payment_row_id") REFERENCES "public"."tee_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tee_bookings_pay_by_idx" ON "tee_bookings" USING btree ("pay_by");--> statement-breakpoint
ALTER TABLE "tee_bookings" ADD CONSTRAINT "tee_bookings_share_token_unique" UNIQUE("share_token");--> statement-breakpoint
-- Milestone 32: every online tee payment so far becomes a payment row of its own.
UPDATE "tee_bookings" SET "applied_cents" = "paid_cents" WHERE "payment_id" IS NOT NULL AND "status" <> 'abandoned';--> statement-breakpoint
INSERT INTO "tee_payments" ("booking_id", "club_id", "role", "name", "email", "user_id", "status", "amount_cents", "applied_cents", "refund_cents", "provider", "checkout_id", "payment_id", "paid_at", "created_at")
SELECT "id", "club_id", 'booker', "name", "email", "user_id", 'paid', "paid_cents", CASE WHEN "status" = 'abandoned' THEN 0 ELSE "paid_cents" END, "refund_cents", "provider", "checkout_id", "payment_id", "paid_at", "created_at"
FROM "tee_bookings" WHERE "payment_id" IS NOT NULL AND "paid_cents" > 0 AND "provider" IS NOT NULL;--> statement-breakpoint
-- Checkouts still open (or let go) when this ran, so a late payment still finds its booking.
INSERT INTO "tee_payments" ("booking_id", "club_id", "role", "name", "email", "user_id", "status", "amount_cents", "provider", "checkout_id", "expires_at", "created_at")
SELECT "id", "club_id", 'booker', "name", "email", "user_id", CASE WHEN "status" = 'held' THEN 'checkout' ELSE 'abandoned' END,
  (SELECT coalesce(sum((l->>'count')::int * (l->>'unitCents')::int), 0) FROM jsonb_array_elements(coalesce("price_lines", '[]'::jsonb)) l),
  "provider", "checkout_id", "hold_expires_at", "created_at"
FROM "tee_bookings" WHERE "status" IN ('held', 'abandoned') AND "paid_cents" = 0 AND "checkout_id" IS NOT NULL AND "provider" IS NOT NULL
  AND (SELECT coalesce(sum((l->>'count')::int * (l->>'unitCents')::int), 0) FROM jsonb_array_elements(coalesce("price_lines", '[]'::jsonb)) l) > 0;--> statement-breakpoint
UPDATE "tee_refunds" SET "payment_row_id" = p."id" FROM "tee_payments" p WHERE p."booking_id" = "tee_refunds"."booking_id" AND p."status" = 'paid';
