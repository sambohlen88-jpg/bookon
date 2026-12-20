/**
 * Card payments towards online tee bookings (Milestone 32). A booking can be paid by several
 * people: the booker first (in full, their share or an amount they choose), then playing
 * partners by the share link, then whatever is left on the booker's saved card at the deadline.
 * A booking that isn't fully paid is "reserved": on the sheet, with `payBy` set. Each step only
 * moves a payment or booking from the state it expects, so a late webhook or double click is safe.
 */
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Database } from "./client";
import { teeBookings, teePayments, teeRefunds } from "./schema";
import { lockAndCheck, type TeeBooking } from "./tee-sheet";
import { teeBookingTotal } from "./tee-online";

export type TeePayment = typeof teePayments.$inferSelect;

/** What's still to pay on a booking. Nothing once the club ticks "Paid at the counter". */
export function teeOwingCents(
  booking: Pick<TeeBooking, "priceLines" | "appliedCents" | "counterPaidAt">,
): number {
  if (booking.counterPaidAt) return 0;
  return Math.max(0, teeBookingTotal(booking) - booking.appliedCents);
}

/** On the sheet but not fully paid yet. */
export function isReserved(booking: Pick<TeeBooking, "status" | "payBy">): boolean {
  return booking.status === "booked" && booking.payBy !== null;
}

export async function openTeePayment(
  db: Database,
  input: {
    booking: Pick<TeeBooking, "id" | "clubId">;
    role: TeePayment["role"];
    name: string;
    email: string | null;
    userId?: string | null;
    amountCents: number;
    provider: TeePayment["provider"];
    expiresAt: Date | null;
  },
  now: Date,
): Promise<TeePayment> {
  const [row] = await db
    .insert(teePayments)
    .values({
      bookingId: input.booking.id,
      clubId: input.booking.clubId,
      role: input.role,
      name: input.name.trim().slice(0, 80),
      email: input.email?.trim().toLowerCase() || null,
      userId: input.userId ?? null,
      amountCents: input.amountCents,
      provider: input.provider,
      expiresAt: input.expiresAt,
      createdAt: now,
    })
    .returning();
  return row!;
}

export async function setTeePaymentCheckout(
  db: Database,
  id: string,
  checkoutId: string,
): Promise<void> {
  await db
    .update(teePayments)
    .set({ checkoutId })
    .where(and(eq(teePayments.id, id), eq(teePayments.status, "checkout")));
}

export async function teePaymentById(db: Database, id: string): Promise<TeePayment | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(teePayments).where(eq(teePayments.id, id));
  return row ?? null;
}

export async function teePaymentByCheckout(
  db: Database,
  checkoutId: string,
): Promise<TeePayment | null> {
  const [row] = await db.select().from(teePayments).where(eq(teePayments.checkoutId, checkoutId));
  return row ?? null;
}

/** Every payment on a booking, oldest first. */
export async function teePaymentsFor(db: Database, bookingId: string): Promise<TeePayment[]> {
  return db
    .select()
    .from(teePayments)
    .where(eq(teePayments.bookingId, bookingId))
    .orderBy(asc(teePayments.createdAt));
}

export async function markTeePaymentAbandoned(db: Database, id: string): Promise<boolean> {
  const rows = await db
    .update(teePayments)
    .set({ status: "abandoned" })
    .where(and(eq(teePayments.id, id), eq(teePayments.status, "checkout")))
    .returning({ id: teePayments.id });
  return rows.length > 0;
}

/** Partner checkouts that ran out unpaid, for the worker to close. */
export async function staleTeePayments(db: Database, now: Date): Promise<TeePayment[]> {
  return db
    .select()
    .from(teePayments)
    .where(
      and(
        eq(teePayments.status, "checkout"),
        eq(teePayments.role, "partner"),
        lte(teePayments.expiresAt, now),
      ),
    );
}

async function lockedBooking(tx: Database, id: string): Promise<TeeBooking | null> {
  const [row] = await tx.select().from(teeBookings).where(eq(teeBookings.id, id)).for("update");
  return row ?? null;
}

async function lockedPayment(tx: Database, id: string): Promise<TeePayment | null> {
  const [row] = await tx.select().from(teePayments).where(eq(teePayments.id, id)).for("update");
  return row ?? null;
}

export type BookerPaid =
  | { kind: "booked"; booking: TeeBooking; payment: TeePayment }
  /** The hold had been let go and the time has filled: the caller gives the money back. */
  | { kind: "no-room"; booking: TeeBooking; payment: TeePayment }
  /** Already recorded, or not a payment we were waiting on. */
  | { kind: "done" };

/**
 * The booker's first payment came through. The booking goes on the sheet: confirmed if it's
 * paid in full, reserved (with the card kept) if not. If the hold had been let go, it goes back
 * on if there's room.
 */
export async function bookerPaymentReceived(
  db: Database,
  input: {
    paymentRowId: string;
    paymentId: string;
    card: { customerId: string; cardId: string } | null;
  },
  now: Date,
): Promise<BookerPaid> {
  return db.transaction(async (raw): Promise<BookerPaid> => {
    const tx = raw as unknown as Database;
    const payment = await lockedPayment(tx, input.paymentRowId);
    if (!payment || payment.role !== "booker" || payment.status === "paid") return { kind: "done" };
    const current = await lockedBooking(tx, payment.bookingId);
    if (!current || !["held", "abandoned"].includes(current.status)) return { kind: "done" };
    const room =
      current.status === "held" ||
      !(await lockAndCheck(
        tx,
        current.courseId,
        {
          date: current.playDate,
          time: current.time,
          tee: current.tee,
          holes: current.holes,
          players: current.players,
        },
        current.id,
        now,
      ));
    const total = teeBookingTotal(current);
    const applied = room ? Math.min(payment.amountCents, total) : 0;
    const [paid] = await tx
      .update(teePayments)
      .set({ status: "paid", paymentId: input.paymentId, appliedCents: applied, paidAt: now })
      .where(eq(teePayments.id, payment.id))
      .returning();
    if (!room) {
      const [kept] = await tx
        .update(teeBookings)
        .set({
          paymentId: input.paymentId,
          paidCents: sql`${teeBookings.paidCents} + ${payment.amountCents}`,
          paidAt: now,
          updatedAt: now,
        })
        .where(eq(teeBookings.id, current.id))
        .returning();
      return { kind: "no-room", booking: kept!, payment: paid! };
    }
    const fully = applied >= total;
    const [booking] = await tx
      .update(teeBookings)
      .set({
        status: "booked",
        paymentId: input.paymentId,
        paidCents: sql`${teeBookings.paidCents} + ${payment.amountCents}`,
        appliedCents: applied,
        paidAt: now,
        updatedAt: now,
        ...(fully
          ? { payBy: null, confirmedAt: now, cardCustomerId: null, cardId: null }
          : {
              cardCustomerId: input.card?.customerId ?? null,
              cardId: input.card?.cardId ?? null,
            }),
      })
      .where(eq(teeBookings.id, current.id))
      .returning();
    return { kind: "booked", booking: booking!, payment: paid! };
  });
}

export interface PaymentApplied {
  payment: TeePayment;
  booking: TeeBooking;
  /** Paid over what was owing (two partners paying at once, or a cancelled booking): give it back. */
  excessCents: number;
  /** This payment finished paying the booking. */
  confirmed: boolean;
  /** The booker's saved card, now no longer needed, to remove from Stripe. */
  releasedCard: string | null;
}

/**
 * A partner's payment, or the charge to the booker's card, came through. Counts what was owing;
 * anything over is for the caller to give straight back. Null if it was already recorded.
 */
export async function teePaymentReceived(
  db: Database,
  input: { paymentRowId: string; paymentId: string },
  now: Date,
): Promise<PaymentApplied | null> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const payment = await lockedPayment(tx, input.paymentRowId);
    if (!payment || payment.role === "booker" || payment.status === "paid") return null;
    const current = await lockedBooking(tx, payment.bookingId);
    if (!current) return null;
    const owing = current.status === "booked" ? teeOwingCents(current) : 0;
    const applied = Math.min(payment.amountCents, owing);
    const [paid] = await tx
      .update(teePayments)
      .set({ status: "paid", paymentId: input.paymentId, appliedCents: applied, paidAt: now })
      .where(eq(teePayments.id, payment.id))
      .returning();
    const confirmed = current.payBy !== null && applied > 0 && applied >= owing;
    const [booking] = await tx
      .update(teeBookings)
      .set({
        paidCents: sql`${teeBookings.paidCents} + ${payment.amountCents}`,
        appliedCents: sql`${teeBookings.appliedCents} + ${applied}`,
        updatedAt: now,
        ...(confirmed ? { payBy: null, confirmedAt: now, cardCustomerId: null, cardId: null } : {}),
      })
      .where(eq(teeBookings.id, current.id))
      .returning();
    return {
      payment: paid!,
      booking: booking!,
      excessCents: payment.amountCents - applied,
      confirmed,
      releasedCard: confirmed ? current.cardId : null,
    };
  });
}

/**
 * Record money Stripe has given back off one payment. Only goes ahead if nobody else refunded
 * that payment meanwhile (`expectRefunded`).
 */
export async function recordTeePaymentRefund(
  db: Database,
  input: {
    payment: TeePayment;
    amountCents: number;
    reason: string;
    by: string;
    expectRefunded: number;
  },
  now: Date,
): Promise<boolean> {
  if (input.amountCents <= 0) return false;
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(teePayments)
      .set({ refundCents: sql`${teePayments.refundCents} + ${input.amountCents}` })
      .where(
        and(
          eq(teePayments.id, input.payment.id),
          eq(teePayments.refundCents, input.expectRefunded),
        ),
      )
      .returning({ id: teePayments.id });
    if (rows.length === 0) return false;
    await tx
      .update(teeBookings)
      .set({
        refundCents: sql`${teeBookings.refundCents} + ${input.amountCents}`,
        updatedAt: now,
      })
      .where(eq(teeBookings.id, input.payment.bookingId));
    await tx.insert(teeRefunds).values({
      bookingId: input.payment.bookingId,
      clubId: input.payment.clubId,
      amountCents: input.amountCents,
      reason: input.reason.trim().slice(0, 300),
      by: input.by,
      paymentRowId: input.payment.id,
      createdAt: now,
    });
    return true;
  });
}

/** Payments with money still to give back, newest first (refunds come off the latest first). */
export async function refundableTeePayments(
  db: Database,
  bookingId: string,
): Promise<TeePayment[]> {
  return db
    .select()
    .from(teePayments)
    .where(
      and(
        eq(teePayments.bookingId, bookingId),
        eq(teePayments.status, "paid"),
        sql`${teePayments.amountCents} > ${teePayments.refundCents}`,
      ),
    )
    .orderBy(desc(teePayments.paidAt));
}

/**
 * A reserved booking is fully paid another way (the club ticked "Paid at the counter"): confirm
 * it and let go of the card. Returns the card to remove from Stripe, or null.
 */
export async function confirmReservedTeeBooking(
  db: Database,
  id: string,
  now: Date,
): Promise<{ booking: TeeBooking; releasedCard: string | null } | null> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const current = await lockedBooking(tx, id);
    if (!current || !isReserved(current)) return null;
    const [booking] = await tx
      .update(teeBookings)
      .set({ payBy: null, confirmedAt: now, cardCustomerId: null, cardId: null, updatedAt: now })
      .where(eq(teeBookings.id, id))
      .returning();
    return { booking: booking!, releasedCard: current.cardId };
  });
}

/** Cancel a live online booking (booked, reserved or not), letting go of any saved card. */
export async function cancelOnlineTeeBooking(
  db: Database,
  id: string,
  by: string,
  now: Date,
): Promise<{ booking: TeeBooking; releasedCard: string | null } | null> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const current = await lockedBooking(tx, id);
    if (!current || current.status !== "booked") return null;
    const [booking] = await tx
      .update(teeBookings)
      .set({
        status: "cancelled",
        cancelledAt: now,
        cancelledBy: by,
        payBy: null,
        cardCustomerId: null,
        cardId: null,
        updatedAt: now,
      })
      .where(eq(teeBookings.id, id))
      .returning();
    return { booking: booking!, releasedCard: current.cardId };
  });
}

/* The deadline, for the worker. */

/** Reserved bookings whose deadline is within a day, not yet reminded. */
export async function splitRemindersDue(
  db: Database,
  now: Date,
  hoursBefore: number,
): Promise<TeeBooking[]> {
  return db
    .select()
    .from(teeBookings)
    .where(
      and(
        eq(teeBookings.status, "booked"),
        isNotNull(teeBookings.payBy),
        isNull(teeBookings.remindedAt),
        isNull(teeBookings.cardDeclinedAt),
        lte(teeBookings.payBy, new Date(now.getTime() + hoursBefore * 3_600_000)),
        gt(teeBookings.payBy, now),
      ),
    );
}

export async function markSplitReminded(db: Database, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(teeBookings)
    .set({ remindedAt: now })
    .where(and(eq(teeBookings.id, id), isNull(teeBookings.remindedAt)))
    .returning({ id: teeBookings.id });
  return rows.length > 0;
}

/** Reserved bookings at their deadline: charge the rest to the card, or (after a decline) cancel. */
export async function splitDeadlinesDue(
  db: Database,
  now: Date,
): Promise<{ toCharge: TeeBooking[]; toCancel: TeeBooking[] }> {
  const due = await db
    .select()
    .from(teeBookings)
    .where(
      and(
        eq(teeBookings.status, "booked"),
        isNotNull(teeBookings.payBy),
        lte(teeBookings.payBy, now),
      ),
    )
    .orderBy(asc(teeBookings.payBy));
  return {
    toCharge: due.filter((b) => !b.cardDeclinedAt),
    toCancel: due.filter((b) => b.cardDeclinedAt),
  };
}

/** The card was declined: the booker has until `until` to pay the rest. */
export async function markCardDeclined(
  db: Database,
  id: string,
  until: Date,
  now: Date,
): Promise<TeeBooking | null> {
  const [row] = await db
    .update(teeBookings)
    .set({ cardDeclinedAt: now, payBy: until, updatedAt: now })
    .where(
      and(
        eq(teeBookings.id, id),
        eq(teeBookings.status, "booked"),
        isNotNull(teeBookings.payBy),
        isNull(teeBookings.cardDeclinedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function teeBookingByShareToken(
  db: Database,
  token: string,
): Promise<TeeBooking | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await db.select().from(teeBookings).where(eq(teeBookings.shareToken, token));
  return row ?? null;
}

/** Reserved bookings a golfer was asked to pay towards (their email is on the booking). */
export async function teeBookingsToPayToward(db: Database, email: string): Promise<TeeBooking[]> {
  const rows = await db
    .select()
    .from(teeBookings)
    .where(
      and(
        eq(teeBookings.status, "booked"),
        isNotNull(teeBookings.payBy),
        sql`${teeBookings.partnerEmails} @> ${JSON.stringify([email.trim().toLowerCase()])}::jsonb`,
      ),
    )
    .orderBy(asc(teeBookings.startTime));
  return rows;
}

/** Bookings with a payment of each status, for tests and the club's booking page. */
export async function paidTeePaymentsFor(db: Database, bookingIds: string[]) {
  if (bookingIds.length === 0) return [];
  return db
    .select()
    .from(teePayments)
    .where(and(inArray(teePayments.bookingId, bookingIds), eq(teePayments.status, "paid")))
    .orderBy(asc(teePayments.paidAt));
}
