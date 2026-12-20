/**
 * Golfers booking and paying for a club's tee times online (Milestone 31). Spots are held while
 * the golfer pays, like event entries; the booking only goes on the sheet once paid. Each step
 * only moves a booking from the state it expects, so a late webhook or a double click is safe.
 */
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import {
  CHECKOUT_MINUTES,
  checkFreeCancelHours,
  freeCancelUntil,
  perthToUtc,
  priceLinesTotal,
  type PriceLine,
} from "@bookon/core";
import { logChange, type Actor } from "./admin";
import type { Database } from "./client";
import { clubs, courses, teeBookings, teePayments, teeRefunds } from "./schema";
import { checkBookingDetails, lockAndCheck, type TeeBooking } from "./tee-sheet";

export type TeeRefund = typeof teeRefunds.$inferSelect;
type Club = typeof clubs.$inferSelect;

export async function clubBySlug(db: Database, slug: string): Promise<Club | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const [row] = await db.select().from(clubs).where(eq(clubs.slug, slug));
  return row ?? null;
}

/* The club's settings. */

export interface OnlineBookingSettings {
  onlineBooking: boolean;
  freeCancelHours: number;
  emailOnlineBookings: boolean;
}

/** Save the club's online booking settings. The caller checks payments are set up before turning it on. */
export async function saveOnlineBookingSettings(
  db: Database,
  clubId: string,
  input: OnlineBookingSettings,
  actor: Actor,
  now = new Date(),
): Promise<{ ok: true } | { problem: string }> {
  const hours = checkFreeCancelHours(input.freeCancelHours);
  if (hours === null) return { problem: "Free cancellation is 0 to 72 hours before the time." };
  await db
    .update(clubs)
    .set({
      onlineBooking: input.onlineBooking,
      freeCancelHours: hours,
      emailOnlineBookings: input.emailOnlineBookings,
      updatedAt: now,
    })
    .where(eq(clubs.id, clubId));
  await logChange(
    db,
    actor,
    { action: "club.online_booking", clubId, details: { ...input, freeCancelHours: hours } },
    now,
  );
  return { ok: true };
}

/* Holding spots and paying. */

export interface OnlineBookingInput {
  clubId: string;
  courseId: string;
  date: string;
  time: string;
  tee: number;
  holes: number;
  priceLines: PriceLine[];
  name: string;
  otherNames?: string | null;
  phone: string;
  email: string;
  userId?: string | null;
  provider: "stripe" | "practice";
  freeCancelHours: number;
  /** Milestone 32: when partners must pay by, if the booker isn't paying in full. */
  payBy?: Date | null;
  /** Partners to email the share link to. */
  partnerEmails?: string[];
}

/** Hold the spots for a golfer about to pay. Fails if the time filled up meanwhile. */
export async function holdTeeBooking(
  db: Database,
  input: OnlineBookingInput,
  now: Date,
): Promise<{ booking: TeeBooking } | { problem: string }> {
  const players = input.priceLines.reduce((n, l) => n + l.count, 0);
  const details = checkBookingDetails(input);
  if ("problem" in details) return details;
  if (!details.email) return { problem: "Add your email, so we can send your booking." };
  if (!details.phone) return { problem: "Add a mobile number, in case the club needs you." };
  type Result = { booking: TeeBooking } | { problem: string };
  return db.transaction(async (tx): Promise<Result> => {
    const [course] = await tx.select().from(courses).where(eq(courses.id, input.courseId));
    if (!course || course.clubId !== input.clubId) return { problem: "That course has gone." };
    const want = { ...input, players };
    const clash = await lockAndCheck(tx as unknown as Database, input.courseId, want, null, now);
    if (clash) return { problem: clash };
    const startTime = perthToUtc(input.date, input.time);
    const [booking] = await tx
      .insert(teeBookings)
      .values({
        clubId: input.clubId,
        courseId: input.courseId,
        playDate: input.date,
        time: input.time,
        startTime,
        tee: input.tee,
        holes: input.holes,
        players,
        ...details,
        source: "online",
        status: "held",
        createdBy: "golfer",
        createdAt: now,
        updatedAt: now,
        manageToken: randomBytes(24).toString("base64url"),
        userId: input.userId ?? null,
        holdExpiresAt: new Date(now.getTime() + CHECKOUT_MINUTES * 60_000),
        priceLines: input.priceLines.filter((l) => l.count > 0),
        provider: input.provider,
        freeCancelUntil: freeCancelUntil(startTime, input.freeCancelHours),
        payBy: input.payBy ?? null,
        shareToken: randomBytes(24).toString("base64url"),
        partnerEmails: input.partnerEmails ?? [],
      })
      .returning();
    return { booking: booking! };
  });
}

/** What the golfer pays: the green fees on the booking. No BookOn fee on a club's own bookings. */
export function teeBookingTotal(booking: Pick<TeeBooking, "priceLines">): number {
  return priceLinesTotal(booking.priceLines ?? []);
}

async function moveBooking(
  db: Database,
  id: string,
  from: TeeBooking["status"][],
  set: Partial<typeof teeBookings.$inferInsert>,
): Promise<TeeBooking | null> {
  const [row] = await db
    .update(teeBookings)
    .set(set)
    .where(and(eq(teeBookings.id, id), inArray(teeBookings.status, from)))
    .returning();
  return row ?? null;
}

export async function setTeeCheckout(db: Database, id: string, checkoutId: string): Promise<void> {
  await db
    .update(teeBookings)
    .set({ checkoutId })
    .where(and(eq(teeBookings.id, id), eq(teeBookings.status, "held")));
}

export function markTeeBookingAbandoned(db: Database, id: string, now: Date) {
  return moveBooking(db, id, ["held"], { status: "abandoned", updatedAt: now });
}

export async function teeBookingByCheckout(
  db: Database,
  checkoutId: string,
): Promise<TeeBooking | null> {
  const [row] = await db.select().from(teeBookings).where(eq(teeBookings.checkoutId, checkoutId));
  return row ?? null;
}

export async function teeBookingByToken(db: Database, token: string): Promise<TeeBooking | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await db.select().from(teeBookings).where(eq(teeBookings.manageToken, token));
  return row ?? null;
}

/** Holds that ran out, for the worker to let go. */
export async function staleTeeHolds(db: Database, now: Date): Promise<TeeBooking[]> {
  return db
    .select()
    .from(teeBookings)
    .where(and(eq(teeBookings.status, "held"), lte(teeBookings.holdExpiresAt, now)));
}

/* Cancelling and refunds. */

/** Money not yet given back. */
export function refundableCents(booking: Pick<TeeBooking, "paidCents" | "refundCents">): number {
  return Math.max(0, booking.paidCents - booking.refundCents);
}

export async function teeRefundsFor(db: Database, bookingId: string): Promise<TeeRefund[]> {
  return db
    .select()
    .from(teeRefunds)
    .where(eq(teeRefunds.bookingId, bookingId))
    .orderBy(asc(teeRefunds.createdAt));
}

/** Staff tick "Paid at the counter" on a phone booking or walk-in, or untick it. */
export async function setCounterPaid(
  db: Database,
  id: string,
  paid: boolean,
  actor: Actor,
  now: Date,
): Promise<TeeBooking | null> {
  const [row] = await db
    .update(teeBookings)
    .set(
      paid
        ? { counterPaidAt: now, counterPaidBy: actor.email, updatedAt: now }
        : { counterPaidAt: null, counterPaidBy: null, updatedAt: now },
    )
    .where(and(eq(teeBookings.id, id), eq(teeBookings.status, "booked")))
    .returning();
  return row ?? null;
}

/* The golfer's bookings and the club's takings. */

/** Online bookings made by this golfer (signed in, or with their email), newest play date first. */
export async function teeBookingsForGolfer(
  db: Database,
  userId: string,
  email: string,
): Promise<(TeeBooking & { courseName: string; clubName: string; clubSlug: string })[]> {
  const rows = await db
    .select({
      booking: teeBookings,
      courseName: courses.name,
      clubName: clubs.name,
      clubSlug: clubs.slug,
    })
    .from(teeBookings)
    .innerJoin(courses, eq(courses.id, teeBookings.courseId))
    .innerJoin(clubs, eq(clubs.id, teeBookings.clubId))
    .where(
      and(
        eq(teeBookings.source, "online"),
        inArray(teeBookings.status, ["booked", "cancelled"]),
        or(eq(teeBookings.userId, userId), eq(teeBookings.email, email.toLowerCase())),
      ),
    )
    .orderBy(desc(teeBookings.startTime))
    .limit(100);
  return rows.map((r) => ({
    ...r.booking,
    courseName: r.courseName,
    clubName: r.clubName,
    clubSlug: r.clubSlug,
  }));
}

export interface TakingsDay {
  /** Perth date. */
  date: string;
  bookings: number;
  players: number;
  paidCents: number;
  refundCents: number;
}

/**
 * Online takings by Perth day: bookings paid that day and refunds given that day. Between two
 * Perth dates, inclusive.
 */
export async function onlineTakings(
  db: Database,
  clubId: string | null,
  from: string,
  to: string,
): Promise<TakingsDay[]> {
  const start = perthToUtc(from, "00:00");
  const end = perthToUtc(to, "00:00");
  const endExclusive = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  // New bookings count on the day of their first payment.
  const paidDay = sql<string>`to_char(${teeBookings.paidAt} at time zone 'Australia/Perth', 'YYYY-MM-DD')`;
  const booked = await db
    .select({
      date: paidDay,
      bookings: sql<number>`count(*)::int`,
      players: sql<number>`sum(${teeBookings.players})::int`,
    })
    .from(teeBookings)
    .where(
      and(
        clubId ? eq(teeBookings.clubId, clubId) : undefined,
        gte(teeBookings.paidAt, start),
        lt(teeBookings.paidAt, endExclusive),
      ),
    )
    .groupBy(paidDay);
  // Milestone 32: each payment (booker, partner or saved card) counts on the day it was paid.
  const paymentDay = sql<string>`to_char(${teePayments.paidAt} at time zone 'Australia/Perth', 'YYYY-MM-DD')`;
  const paid = await db
    .select({ date: paymentDay, paidCents: sql<number>`sum(${teePayments.amountCents})::int` })
    .from(teePayments)
    .where(
      and(
        clubId ? eq(teePayments.clubId, clubId) : undefined,
        eq(teePayments.status, "paid"),
        gte(teePayments.paidAt, start),
        lt(teePayments.paidAt, endExclusive),
      ),
    )
    .groupBy(paymentDay);
  const refundDay = sql<string>`to_char(${teeRefunds.createdAt} at time zone 'Australia/Perth', 'YYYY-MM-DD')`;
  const refunds = await db
    .select({ date: refundDay, refundCents: sql<number>`sum(${teeRefunds.amountCents})::int` })
    .from(teeRefunds)
    .where(
      and(
        clubId ? eq(teeRefunds.clubId, clubId) : undefined,
        gte(teeRefunds.createdAt, start),
        lt(teeRefunds.createdAt, endExclusive),
      ),
    )
    .groupBy(refundDay);
  const days = new Map<string, TakingsDay>();
  const day = (date: string) => {
    if (!days.has(date))
      days.set(date, { date, bookings: 0, players: 0, paidCents: 0, refundCents: 0 });
    return days.get(date)!;
  };
  for (const b of booked) Object.assign(day(b.date), { bookings: b.bookings, players: b.players });
  for (const p of paid) day(p.date).paidCents = p.paidCents;
  for (const r of refunds) day(r.date).refundCents = r.refundCents;
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Online bookings paid between two Perth dates, for the club's download. */
export async function onlineBookingsPaid(
  db: Database,
  clubId: string,
  from: string,
  to: string,
): Promise<(TeeBooking & { courseName: string })[]> {
  const start = perthToUtc(from, "00:00");
  const endExclusive = new Date(perthToUtc(to, "00:00").getTime() + 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ booking: teeBookings, courseName: courses.name })
    .from(teeBookings)
    .innerJoin(courses, eq(courses.id, teeBookings.courseId))
    .where(
      and(
        eq(teeBookings.clubId, clubId),
        gte(teeBookings.paidAt, start),
        lt(teeBookings.paidAt, endExclusive),
      ),
    )
    .orderBy(asc(teeBookings.paidAt));
  return rows.map((r) => ({ ...r.booking, courseName: r.courseName }));
}

/** For the admin: each club taking online bookings, with its takings between two Perth dates. */
export async function onlineBookingClubs(
  db: Database,
  from: string,
  to: string,
): Promise<{ club: Club; bookings: number; paidCents: number; refundCents: number }[]> {
  const list = await db
    .select()
    .from(clubs)
    .where(
      or(
        eq(clubs.onlineBooking, true),
        sql`exists (select 1 from ${teeBookings} where ${teeBookings.clubId} = ${clubs.id} and ${teeBookings.source} = 'online')`,
      ),
    )
    .orderBy(asc(clubs.name));
  const result = [];
  for (const club of list) {
    const days = await onlineTakings(db, club.id, from, to);
    result.push({
      club,
      bookings: days.reduce((n, d) => n + d.bookings, 0),
      paidCents: days.reduce((n, d) => n + d.paidCents, 0),
      refundCents: days.reduce((n, d) => n + d.refundCents, 0),
    });
  }
  return result;
}
