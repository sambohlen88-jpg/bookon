import "server-only";
import { LOCAL_DATABASE_URL, isLocalDatabaseUrl } from "@bookon/db";
import { createMailer } from "@bookon/email";
import { paymentProvider, type PaymentContext, type PaymentProvider } from "@bookon/payments";
import { getDb } from "@/lib/db";
import { siteOrigin } from "@/lib/site";

/**
 * Payments for club events and match play: Stripe when STRIPE_SECRET_KEY is
 * set, practice payments on a local database, otherwise off.
 */
export async function bookingPayments(): Promise<PaymentProvider | null> {
  return paymentProvider(process.env, {
    site: await siteOrigin(),
    localDatabase: isLocalDatabaseUrl(process.env.DATABASE_URL || LOCAL_DATABASE_URL),
  });
}

/** Everything the booking steps need, or null when payments are off. */
export async function paymentContext(): Promise<PaymentContext | null> {
  const payments = await bookingPayments();
  if (!payments) return null;
  const db = getDb();
  return { db, payments, mailer: createMailer(db), site: await siteOrigin(), now: new Date() };
}
