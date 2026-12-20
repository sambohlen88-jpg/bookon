import { eq } from "drizzle-orm";
import {
  eachPerthDate,
  greenFeeCents,
  onlineDates,
  openOnlineTimes,
  perthToUtc,
  type DateRange,
  type DayAvailability,
  type TeeTime,
} from "@bookon/core";
import type { Database } from "./client";
import { listClubRates } from "./admin";
import { clubs, courses, teeSheets } from "./schema";
import { waCalendar } from "./settings";
import { teeBlocksBetween, teeBookingsForDay } from "./tee-sheet";

/** Where a BookOn course's times come from, for the check log. */
export const BOOKON_SOURCE = "bookon:tee-sheet";

/**
 * Milestone 32: the free times on a BookOn club's own tee sheet, in the same shape the other
 * platforms' readers give, so search, course pages and alerts work the same. One spot or more,
 * with the adult green fee; times with no price ("Call the club to book") are left out.
 * Throws when the club isn't taking online bookings, so it shows as a problem, never as "no times".
 */
export async function bookonTeeTimes(
  db: Database,
  courseId: string,
  range: DateRange,
  now: Date,
  site: string,
): Promise<DayAvailability[]> {
  const [row] = await db
    .select({ course: courses, club: clubs })
    .from(courses)
    .innerJoin(clubs, eq(clubs.id, courses.clubId))
    .where(eq(courses.id, courseId));
  if (!row) throw new Error("No such course");
  const { course, club } = row;
  if (!club.onlineBooking) throw new Error("The club has turned online booking off");
  const [sheet] = await db.select().from(teeSheets).where(eq(teeSheets.courseId, course.id));
  if (!sheet) throw new Error("The course has no tee sheet set up");

  const open = new Set(onlineDates(sheet.settings.openDaysAhead, now));
  const rates = await listClubRates(db, club.id);
  const calendar = await waCalendar(db);
  const days: DayAvailability[] = [];
  // Only the days golfers can book: a later day isn't "fully booked", it isn't open yet.
  for (const date of eachPerthDate(range.from, range.to).filter((d) => open.has(d))) {
    const teeTimes: TeeTime[] = [];
    const bookings = (await teeBookingsForDay(db, course.id, date, now)).filter(
      (b) => b.status !== "cancelled",
    );
    const blocks = await teeBlocksBetween(db, course.id, date, date);
    for (const holes of [18, 9] as const) {
      const times = openOnlineTimes(
        sheet.settings,
        date,
        bookings,
        blocks,
        { players: 1, holes },
        now,
      );
      for (const { slot, free } of times) {
        const at = { date, time: slot.time, holes, courseName: course.name };
        const price = greenFeeCents(rates, at, calendar, "adult");
        if (price === null) continue;
        const q = new URLSearchParams({ course: course.slug, date, holes: String(holes) });
        teeTimes.push({
          courseId: course.id,
          startTime: perthToUtc(date, slot.time),
          holes,
          layout: slot.tee === 10 ? "10th tee" : null,
          spotsAvailable: free,
          minPlayers: 1,
          priceCents: price,
          sourceUrl: BOOKON_SOURCE,
          bookingUrl: `${site}/book/${club.slug}?${q}`,
        });
      }
    }
    teeTimes.sort((a, b) => a.startTime.getTime() - b.startTime.getTime() || b.holes - a.holes);
    days.push({ date, teeTimes });
  }
  return days;
}
