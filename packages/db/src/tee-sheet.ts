/**
 * The BookOn tee sheet (Milestone 30): settings, blocks and staff bookings
 * for a club's own courses. Every change that takes a spot checks the sheet
 * inside a transaction that locks the course's tee sheet, so two people at
 * the counter can't book the last spot at the same time.
 */
import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import {
  addPerthDays,
  bookingProblem,
  checkTeeSheetSettings,
  daySlots,
  liveOnSheet,
  normaliseAuPhone,
  perthDate,
  perthToUtc,
  type BlockKind,
  type TeeSession,
  type TeeSheetSettings,
} from "@bookon/core";
import type { Actor } from "./admin";
import { logChange } from "./admin";
import type { Database } from "./client";
import { clubRates, clubs, courses, teeBlocks, teeBookings, teeSheets } from "./schema";

export type TeeSheet = typeof teeSheets.$inferSelect;
export type TeeBlock = typeof teeBlocks.$inferSelect;
export type TeeBooking = typeof teeBookings.$inferSelect;

/** Staff can book up to a year ahead, whatever golfers can see online. */
export const STAFF_DAYS_AHEAD = 365;

/** The club's golf courses, each with its tee sheet settings once set up. */
export async function teeSheetCourses(
  db: Database,
  clubId: string,
): Promise<{ id: string; name: string; slug: string; holes: number; sheet: TeeSheet | null }[]> {
  const list = await db
    .select({
      id: courses.id,
      name: courses.name,
      slug: courses.slug,
      holes: courses.holes,
      kind: courses.kind,
    })
    .from(courses)
    .where(eq(courses.clubId, clubId))
    .orderBy(asc(courses.name));
  const sheets = await db.select().from(teeSheets).where(eq(teeSheets.clubId, clubId));
  return list
    .filter((c) => c.kind === "course")
    .map(({ kind: _kind, ...c }) => ({
      ...c,
      sheet: sheets.find((s) => s.courseId === c.id) ?? null,
    }));
}

export async function saveTeeSheet(
  db: Database,
  input: { clubId: string; courseId: string; settings: Partial<TeeSheetSettings>; actor: Actor },
  now = new Date(),
): Promise<{ ok: true } | { problems: string[] }> {
  const checked = checkTeeSheetSettings(input.settings);
  if ("problems" in checked) return checked;
  const [course] = await db.select().from(courses).where(eq(courses.id, input.courseId));
  if (!course || course.clubId !== input.clubId) return { problems: ["That course isn't yours."] };
  await db
    .insert(teeSheets)
    .values({
      courseId: course.id,
      clubId: input.clubId,
      settings: checked.settings,
      updatedBy: input.actor.email,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: teeSheets.courseId,
      set: { settings: checked.settings, updatedBy: input.actor.email, updatedAt: now },
    });
  await logChange(
    db,
    input.actor,
    { action: "tee_sheet.settings", clubId: input.clubId, courseId: course.id },
    now,
  );
  return { ok: true };
}

/* Blocks. */

export async function teeBlocksBetween(
  db: Database,
  courseId: string,
  from: string,
  to: string,
): Promise<TeeBlock[]> {
  return db
    .select()
    .from(teeBlocks)
    .where(
      and(eq(teeBlocks.courseId, courseId), gte(teeBlocks.date, from), lte(teeBlocks.date, to)),
    )
    .orderBy(asc(teeBlocks.date), asc(teeBlocks.timeFrom));
}

const BLOCK_KINDS: BlockKind[] = ["competition", "maintenance", "members", "closed", "other"];
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TeeBlockInput {
  courseId: string;
  dateFrom: string;
  /** Defaults to dateFrom: one block a day in between, so each day reads on its own. */
  dateTo?: string | null;
  timeFrom?: string | null;
  timeTo?: string | null;
  tee?: number | null;
  kind: string;
  note?: string | null;
}

/** Block times on one date or a run of dates (up to 31). Existing bookings stay put. */
export async function addTeeBlocks(
  db: Database,
  input: TeeBlockInput,
  actor: Actor,
  now = new Date(),
): Promise<{ added: number } | { problem: string }> {
  const kind = BLOCK_KINDS.find((k) => k === input.kind);
  if (!kind) return { problem: "Choose what the block is for." };
  const from = input.dateFrom;
  const to = input.dateTo || from;
  if (!DATE.test(from) || !DATE.test(to)) return { problem: "Choose a date." };
  if (to < from) return { problem: "The last date should be on or after the first." };
  if (from < perthDate(now)) return { problem: "Blocks can't start in the past." };
  const days: string[] = [];
  for (let d = from; d <= to; d = addPerthDays(d, 1)) days.push(d);
  if (days.length > 31) return { problem: "Block up to 31 days at a time." };
  const timeFrom = input.timeFrom || null;
  const timeTo = input.timeTo || null;
  if ((timeFrom && !CLOCK.test(timeFrom)) || (timeTo && !CLOCK.test(timeTo)))
    return { problem: "Times look like 06:00." };
  if (timeFrom && timeTo && timeFrom > timeTo)
    return { problem: "The first time should be before the last." };
  const tee = input.tee === 1 || input.tee === 10 ? input.tee : null;
  const note = input.note?.trim().slice(0, 120) || null;
  const [course] = await db.select().from(courses).where(eq(courses.id, input.courseId));
  if (!course) return { problem: "That course isn't on BookOn." };
  await db.insert(teeBlocks).values(
    days.map((date) => ({
      courseId: course.id,
      date,
      timeFrom,
      timeTo,
      tee,
      kind,
      note,
      createdBy: actor.email,
      createdAt: now,
    })),
  );
  await logChange(
    db,
    actor,
    {
      action: "tee_sheet.block",
      clubId: course.clubId,
      courseId: course.id,
      details: { from, to, timeFrom, timeTo, tee, kind, note },
    },
    now,
  );
  return { added: days.length };
}

export async function removeTeeBlock(
  db: Database,
  courseId: string,
  blockId: string,
  actor: Actor,
  now = new Date(),
): Promise<boolean> {
  const [gone] = await db
    .delete(teeBlocks)
    .where(and(eq(teeBlocks.id, blockId), eq(teeBlocks.courseId, courseId)))
    .returning();
  if (!gone) return false;
  const [course] = await db.select().from(courses).where(eq(courses.id, courseId));
  await logChange(
    db,
    actor,
    {
      action: "tee_sheet.unblock",
      clubId: course?.clubId,
      courseId,
      details: { date: gone.date, timeFrom: gone.timeFrom, timeTo: gone.timeTo, kind: gone.kind },
    },
    now,
  );
  return true;
}

/* Bookings. */

/**
 * A day's bookings for the sheet: booked and cancelled groups, and golfers paying online right
 * now (Milestone 31). Abandoned checkouts and holds that ran out are left off.
 */
export async function teeBookingsForDay(
  db: Database,
  courseId: string,
  date: string,
  now = new Date(),
): Promise<TeeBooking[]> {
  const rows = await db
    .select()
    .from(teeBookings)
    .where(and(eq(teeBookings.courseId, courseId), eq(teeBookings.playDate, date)))
    .orderBy(asc(teeBookings.startTime), asc(teeBookings.createdAt));
  return rows.filter((b) => b.status === "cancelled" || liveOnSheet(b, now));
}

export async function teeBookingById(db: Database, id: string): Promise<TeeBooking | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(teeBookings).where(eq(teeBookings.id, id));
  return row ?? null;
}

export interface TeeBookingInput {
  date: string;
  time: string;
  tee: number;
  holes: number;
  players: number;
  name: string;
  otherNames?: string | null;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
}

/** Check the person's details. Returns cleaned details or what to fix. */
export function checkBookingDetails(
  input: Pick<TeeBookingInput, "name" | "otherNames" | "phone" | "email" | "notes">,
):
  | {
      name: string;
      otherNames: string | null;
      phone: string | null;
      email: string | null;
      notes: string | null;
    }
  | { problem: string } {
  const name = input.name.trim().slice(0, 80);
  if (!name) return { problem: "Add a name for the booking." };
  const phoneText = input.phone?.trim() ?? "";
  const phone = phoneText ? normaliseAuPhone(phoneText) : null;
  if (phoneText && !phone) return { problem: "That phone number doesn't look right." };
  const email = input.email?.trim().toLowerCase().slice(0, 200) || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { problem: "That email address doesn't look right." };
  return {
    name,
    otherNames: input.otherNames?.trim().slice(0, 300) || null,
    phone,
    email,
    notes: input.notes?.trim().slice(0, 500) || null,
  };
}

function dateProblem(date: string, now: Date): string | null {
  if (!DATE.test(date)) return "Choose a date.";
  const today = perthDate(now);
  if (date < today) return "That day has passed.";
  if (date > addPerthDays(today, STAFF_DAYS_AHEAD)) return "Book up to a year ahead.";
  return null;
}

/**
 * Lock the course's tee sheet and check a group fits, against the day's
 * other bookings and blocks. Must run inside a transaction.
 */
export async function lockAndCheck(
  tx: Database,
  courseId: string,
  want: { date: string; time: string; tee: number; holes: number; players: number },
  ignoreId: string | null,
  now: Date,
): Promise<string | null> {
  const [sheet] = await tx
    .select()
    .from(teeSheets)
    .where(eq(teeSheets.courseId, courseId))
    .for("update");
  if (!sheet) return "Set up this course's tee sheet first.";
  const bookings = await tx
    .select()
    .from(teeBookings)
    .where(and(eq(teeBookings.courseId, courseId), eq(teeBookings.playDate, want.date)));
  const blocks = await tx
    .select()
    .from(teeBlocks)
    .where(and(eq(teeBlocks.courseId, courseId), eq(teeBlocks.date, want.date)));
  const live = bookings.filter((b) => liveOnSheet(b, now));
  return bookingProblem(sheet.settings, want.date, want, live, blocks, ignoreId);
}

/** Staff add a group to the sheet (a phone booking or a walk-in). No money is taken. */
export async function addTeeBooking(
  db: Database,
  input: TeeBookingInput & { clubId: string; courseId: string },
  actor: Actor,
  now = new Date(),
): Promise<{ booking: TeeBooking } | { problem: string }> {
  const problem = dateProblem(input.date, now);
  if (problem) return { problem };
  const details = checkBookingDetails(input);
  if ("problem" in details) return details;
  type Result = { booking: TeeBooking } | { problem: string };
  const result = await db.transaction(async (tx): Promise<Result> => {
    const [course] = await tx.select().from(courses).where(eq(courses.id, input.courseId));
    if (!course || course.clubId !== input.clubId) return { problem: "That course isn't yours." };
    const clash = await lockAndCheck(tx as unknown as Database, input.courseId, input, null, now);
    if (clash) return { problem: clash };
    const [booking] = await tx
      .insert(teeBookings)
      .values({
        clubId: input.clubId,
        courseId: input.courseId,
        playDate: input.date,
        time: input.time,
        startTime: perthToUtc(input.date, input.time),
        tee: input.tee,
        holes: input.holes,
        players: input.players,
        ...details,
        source: "staff",
        createdBy: actor.email,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return { booking: booking! };
  });
  if ("booking" in result)
    await logChange(
      db,
      actor,
      {
        action: "tee_booking.add",
        clubId: input.clubId,
        courseId: input.courseId,
        details: { id: result.booking.id, date: input.date, time: input.time, tee: input.tee },
      },
      now,
    );
  return result;
}

/**
 * Change a booking: who it's under, or move it (another time, day, tee,
 * holes or group size). A move only goes ahead if the new place has room.
 */
export async function editTeeBooking(
  db: Database,
  bookingId: string,
  input: TeeBookingInput,
  actor: Actor,
  now = new Date(),
): Promise<{ booking: TeeBooking } | { problem: string }> {
  const details = checkBookingDetails(input);
  if ("problem" in details) return details;
  type Result =
    | { booking: TeeBooking; from: { date: string; time: string; tee: number } }
    | { problem: string };
  const result = await db.transaction(async (tx): Promise<Result> => {
    const [current] = await tx.select().from(teeBookings).where(eq(teeBookings.id, bookingId));
    if (!current) return { problem: "That booking has gone." };
    if (current.status !== "booked") return { problem: "That booking was cancelled." };
    const moved =
      current.playDate !== input.date ||
      current.time !== input.time ||
      current.tee !== input.tee ||
      current.holes !== input.holes ||
      current.players !== input.players;
    if (moved) {
      const problem = dateProblem(input.date, now);
      if (problem) return { problem };
      const clash = await lockAndCheck(
        tx as unknown as Database,
        current.courseId,
        input,
        current.id,
        now,
      );
      if (clash) return { problem: clash };
    }
    const [booking] = await tx
      .update(teeBookings)
      .set({
        ...details,
        playDate: input.date,
        time: input.time,
        startTime: perthToUtc(input.date, input.time),
        tee: input.tee,
        holes: input.holes,
        players: input.players,
        // A group moved to another day hasn't checked in for it.
        ...(current.playDate !== input.date ? { checkedInAt: null, checkedInBy: null } : {}),
        updatedAt: now,
      })
      .where(and(eq(teeBookings.id, bookingId), eq(teeBookings.status, "booked")))
      .returning();
    return booking
      ? { booking, from: { date: current.playDate, time: current.time, tee: current.tee } }
      : { problem: "That booking was cancelled." };
  });
  if ("booking" in result) {
    await logChange(
      db,
      actor,
      {
        action: "tee_booking.edit",
        clubId: result.booking.clubId,
        courseId: result.booking.courseId,
        details: {
          id: bookingId,
          from: result.from,
          to: { date: input.date, time: input.time, tee: input.tee },
        },
      },
      now,
    );
    return { booking: result.booking };
  }
  return result;
}

/**
 * Cancel a booking nobody paid for online. Only a booked group can be cancelled; the spots free
 * up at once. Paid online bookings go through the refund steps in @bookon/payments instead.
 */
export async function cancelTeeBooking(
  db: Database,
  bookingId: string,
  actor: Actor,
  now = new Date(),
): Promise<TeeBooking | null> {
  const [booking] = await db
    .update(teeBookings)
    .set({ status: "cancelled", cancelledAt: now, cancelledBy: actor.email, updatedAt: now })
    .where(
      and(
        eq(teeBookings.id, bookingId),
        eq(teeBookings.status, "booked"),
        isNull(teeBookings.paymentId),
      ),
    )
    .returning();
  if (booking)
    await logChange(
      db,
      actor,
      {
        action: "tee_booking.cancel",
        clubId: booking.clubId,
        courseId: booking.courseId,
        details: { id: booking.id, date: booking.playDate, time: booking.time },
      },
      now,
    );
  return booking ?? null;
}

/** Mark a group as here (or undo it). Only for booked groups. */
export async function setTeeBookingCheckedIn(
  db: Database,
  bookingId: string,
  checkedIn: boolean,
  actor: Actor,
  now = new Date(),
): Promise<TeeBooking | null> {
  const [booking] = await db
    .update(teeBookings)
    .set(
      checkedIn
        ? { checkedInAt: now, checkedInBy: actor.email, updatedAt: now }
        : { checkedInAt: null, checkedInBy: null, updatedAt: now },
    )
    .where(and(eq(teeBookings.id, bookingId), eq(teeBookings.status, "booked")))
    .returning();
  return booking ?? null;
}

/* A made-up club for trying the tee sheet on a local database. Never on a hosted one. */

export const SAMPLE_TEE_CLUB_SLUG = "sample-park";

const SAMPLE_ACTOR: Actor = { email: "sample@bookon.test", role: "admin" };

/**
 * Sample Park Golf Club: one 18-hole course, switched off in the directory,
 * with a tee sheet (two tees at weekends), prices, a block and a few
 * bookings over the next days. Returns false if it's already there.
 */
export async function seedSampleTeeSheet(db: Database, now: Date): Promise<boolean> {
  const [existing] = await db.select().from(clubs).where(eq(clubs.slug, SAMPLE_TEE_CLUB_SLUG));
  if (existing) return false;
  const [club] = await db
    .insert(clubs)
    .values({
      name: "Sample Park Golf Club",
      slug: SAMPLE_TEE_CLUB_SLUG,
      notes: "Made up, for trying the BookOn tee sheet locally.",
    })
    .returning();
  const [course] = await db
    .insert(courses)
    .values({
      clubId: club!.id,
      name: "Sample Park Golf Course",
      slug: "sample-park",
      suburb: "Sampleton",
      holes: 18,
      platform: "manual",
      websiteUrl: "https://example.com/sample-park",
      bookingUrl: "https://example.com/sample-park/book",
      enabled: false,
    })
    .returning();
  const weekday: TeeSession[] = [{ tee: 1, from: "06:00", to: "16:30", holes: "either" }];
  const weekend: TeeSession[] = [
    { tee: 1, from: "06:00", to: "16:00", holes: "either" },
    { tee: 10, from: "06:00", to: "08:30", holes: "18" },
  ];
  await saveTeeSheet(
    db,
    {
      clubId: club!.id,
      courseId: course!.id,
      settings: {
        intervalMinutes: 8,
        playersPerTime: 4,
        openDaysAhead: 14,
        crossoverMinutes: 128,
        week: {
          "1": weekday,
          "2": weekday,
          "3": weekday,
          "4": weekday,
          "5": weekday,
          "6": weekend,
          "7": weekend,
        },
      },
      actor: SAMPLE_ACTOR,
    },
    now,
  );
  const rate = (r: Partial<typeof clubRates.$inferInsert>, sort: number) => ({
    clubId: club!.id,
    sort,
    category: "green_fee" as const,
    name: "",
    holes: 18,
    player: "adult" as const,
    priceCents: 4000,
    ...r,
  });
  await db.insert(clubRates).values([
    rate({ name: "18 holes midweek", days: "weekday", priceCents: 3900 }, 0),
    rate({ name: "18 holes weekend", days: "weekend", priceCents: 4600 }, 1),
    rate({ name: "18 holes public holiday", days: "public_holiday", priceCents: 5200 }, 2),
    rate({ name: "Twilight midweek", days: "weekday", timeFrom: "14:30", priceCents: 2600 }, 3),
    rate({ name: "9 holes", holes: 9, days: "any", priceCents: 2500 }, 4),
    // Concessions, for booking online (Milestone 31).
    rate({ name: "Seniors midweek", days: "weekday", player: "senior", priceCents: 3200 }, 5),
    rate({ name: "Juniors", days: "any", player: "junior", priceCents: 1800 }, 6),
  ]);
  const today = perthDate(now);
  const tomorrow = addPerthDays(today, 1);
  await addTeeBlocks(
    db,
    {
      courseId: course!.id,
      dateFrom: tomorrow,
      timeFrom: "11:00",
      timeTo: "12:30",
      kind: "maintenance",
      note: "Greens coring on the back nine",
    },
    SAMPLE_ACTOR,
    now,
  );
  const groups = [
    { name: "Alex Murray", players: 4, holes: 18, phone: "0412 345 678" },
    { name: "Sam Nguyen", players: 2, holes: 9, phone: null },
    { name: "Jo Taylor", players: 3, holes: 18, phone: "0498 765 432" },
    { name: "Priya Shah", players: 1, holes: 18, phone: null },
  ];
  for (const date of [today, tomorrow]) {
    const sheet = (await db.select().from(teeSheets).where(eq(teeSheets.courseId, course!.id)))[0]!;
    // Times later in the day, so today's are still to come whenever this runs.
    const slots = daySlots(sheet.settings, date).filter((s) => s.tee === 1 && s.time >= "13:00");
    for (const [i, g] of groups.entries()) {
      const slot = slots[i * 3];
      if (!slot) break;
      await addTeeBooking(
        db,
        {
          clubId: club!.id,
          courseId: course!.id,
          date,
          time: slot.time,
          tee: 1,
          holes: g.holes,
          players: g.players,
          name: g.name,
          phone: g.phone,
          notes: i === 0 ? "Hiring two carts" : null,
        },
        SAMPLE_ACTOR,
        now,
      );
    }
  }
  return true;
}
