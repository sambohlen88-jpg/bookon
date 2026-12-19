import "server-only";
import {
  ONLINE_MAX_PLAYERS,
  onlineDates,
  openOnlineTimes,
  playerPrices,
  teeName,
  type PlayerType,
  type TeeSlot,
} from "@bookon/core";
import {
  clubBySlug,
  listClubRates,
  teeBlocksBetween,
  teeBookingsForDay,
  teeSheetCourses,
  waCalendar,
  type Club,
  type TeeSheet,
} from "@bookon/db";
import { clubTakesTeeBookings } from "@bookon/payments";
import { getDb } from "./db";
import { paymentContext } from "./payments";

/** Golfers booking a club's tee times online (Milestone 31): what the /book pages share. */

export interface BookingCourse {
  id: string;
  name: string;
  slug: string;
  sheet: TeeSheet;
}

export interface BookingClub {
  club: Club;
  /** Whether golfers can book and pay now. */
  taking: boolean;
  courses: BookingCourse[];
}

export async function bookingClub(slug: string): Promise<BookingClub | null> {
  const db = getDb();
  const club = await clubBySlug(db, slug);
  if (!club) return null;
  const ctx = await paymentContext();
  const courses = (await teeSheetCourses(db, club.id)).filter(
    (c): c is typeof c & { sheet: TeeSheet } => Boolean(c.sheet),
  );
  return {
    club,
    taking: Boolean(ctx && clubTakesTeeBookings(ctx, club) && courses.length > 0),
    courses,
  };
}

export interface BookingSearch {
  course: BookingCourse;
  date: string;
  players: number;
  holes: 9 | 18;
  dates: string[];
}

/** Read the page's choices, falling back to the first course, today, 2 players and 18 holes. */
export function readBookingSearch(
  courses: BookingCourse[],
  query: Record<string, string | string[] | undefined>,
  now: Date,
): BookingSearch | null {
  const one = (key: string) => {
    const v = query[key];
    return Array.isArray(v) ? v[0] : v;
  };
  const course = courses.find((c) => c.slug === one("course")) ?? courses[0];
  if (!course) return null;
  const dates = onlineDates(course.sheet.settings.openDaysAhead, now);
  const date = dates.includes(one("date") ?? "") ? one("date")! : dates[0]!;
  const asked = Number(one("players"));
  const players = Number.isInteger(asked) && asked >= 1 && asked <= ONLINE_MAX_PLAYERS ? asked : 2;
  const holes = one("holes") === "9" ? 9 : 18;
  return { course, date, players, holes, dates };
}

export interface OpenTime {
  slot: TeeSlot;
  free: number;
  /** Each kind of player's green fee, adults first; null means "Call the club to book". */
  prices: { player: PlayerType; cents: number }[] | null;
  tee: string;
}

/** The times this group can book, with their prices. */
export async function openTimes(club: Club, search: BookingSearch, now: Date): Promise<OpenTime[]> {
  const db = getDb();
  const { course, date, players, holes } = search;
  const bookings = await teeBookingsForDay(db, course.id, date, now);
  const blocks = await teeBlocksBetween(db, course.id, date, date);
  const rates = await listClubRates(db, club.id);
  const calendar = await waCalendar(db);
  const live = bookings.filter((b) => b.status !== "cancelled");
  return openOnlineTimes(course.sheet.settings, date, live, blocks, { players, holes }, now).map(
    ({ slot, free }) => ({
      slot,
      free,
      prices: playerPrices(
        rates,
        { date, time: slot.time, holes, courseName: course.name },
        calendar,
      ),
      tee: teeName(slot.tee),
    }),
  );
}

/** The link to a step of the booking pages, keeping the group's choices. */
export function bookHref(
  slug: string,
  search: { course: string; date: string; players: number; holes: number },
  extra: Record<string, string> = {},
  step = "",
): string {
  const q = new URLSearchParams({
    course: search.course,
    date: search.date,
    players: String(search.players),
    holes: String(search.holes),
    ...extra,
  });
  return `/book/${slug}${step}?${q}`;
}
