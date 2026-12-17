import type { Database } from "@bookon/db";
import type { Mailer } from "@bookon/email";
import type { PaymentProvider } from "./provider";

/**
 * What every paid booking step needs (club events and match play, and the
 * booking system to come). Money moves first, then the booking: if Stripe
 * says no, the booking stays as it was and the person sees why.
 */
export interface PaymentContext {
  db: Database;
  payments: PaymentProvider;
  mailer: Mailer;
  /** The site's address, for links in emails. */
  site: string;
  now: Date;
}

/** Why a booking couldn't start; the message is for the golfer. */
export class BookingProblem extends Error {}
