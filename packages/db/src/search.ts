import { and, arrayContains, between, eq, gt, gte, inArray, lte, ne, or } from "drizzle-orm";
import {
  addPerthDays,
  distanceKm,
  eachPerthDate,
  perthDate,
  perthToUtc,
  showsLiveTimes,
  type CourseSwitches,
  type Platform,
  type VenueKind,
} from "@bookon/core";
import type { Database } from "./client";
import { availabilityChecks, availabilitySnapshots, courses } from "./schema";

/** A day's results are only shown if checked successfully within this long. */
export const STALE_AFTER_MS = 90 * 60 * 1000;

export interface SearchParams {
  /** Perth dates, YYYY-MM-DD, inclusive. */
  dateFrom: string;
  dateTo: string;
  /** Perth wall-clock times, HH:mm, inclusive. */
  timeFrom: string;
  timeTo: string;
  players: number;
  holes: 9 | 18 | null;
  /** Course slugs to include, or null for every searchable course. */
  courseSlugs: string[] | null;
  /**
   * Only courses within `withinKm` of here (Milestone 28, for "near me"
   * alerts). The location is rounded to about a kilometre.
   */
  near?: { latitude: number; longitude: number; withinKm: number } | null;
  /**
   * Golf courses (the default, so saved alerts never pick up a simulator),
   * simulator and range bays, or both.
   */
  play?: Play;
  /** Bays only: a session this many minutes long must fit. */
  minutes?: number | null;
}

export type Play = "golf" | "bays" | "all";

/** Whether a course of this kind is part of a search for `play`. */
export function playsAt(play: Play | undefined, kind: VenueKind): boolean {
  if (play === "all") return true;
  return play === "bays" ? kind !== "course" : kind === "course";
}

export interface ResultTeeTime {
  startTime: Date;
  playDate: string;
  /** 0 for a simulator or range. */
  holes: number;
  layout: string | null;
  spotsAvailable: number;
  /** For a bay: the cheapest known price for an hour. */
  priceCents: number | null;
  bookingUrl: string;
  /** Simulators and ranges: the bays free from this time, e.g. ["1", "4"]. */
  bays?: string[];
}

/**
 * Why a day couldn't be checked, in terms a golfer can act on:
 * - blocked: the club's site has a security check or asks bots to stay away
 * - site-down: the club's site didn't answer, or answered with an error
 * - unreadable: the page wasn't what we expect (it may have changed)
 * - old: no problem reported, but the last check is too old to trust
 */
export type CheckProblem = "blocked" | "site-down" | "unreadable" | "old";

/** Sort a saved check error ("Name: message") into a CheckProblem. */
export function checkProblem(error: string | null): CheckProblem {
  if (!error) return "old";
  if (/robots\.txt could not be read/.test(error)) return "site-down";
  if (/^(CaptchaRequiredError|RobotsDisallowedError)\b/.test(error)) return "blocked";
  const status = /^HttpError: HTTP (\d{3})/.exec(error)?.[1];
  if (status) {
    if (status === "401" || status === "403") return "blocked";
    if (status === "404" || status === "410") return "unreadable";
    return "site-down";
  }
  if (
    /fetch failed|AbortError|TimeoutError|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket/i.test(error)
  )
    return "site-down";
  return "unreadable";
}

/** Why a course has no results for a date, when it is not simply "nothing matched". */
export type DayNotice =
  | { date: string; kind: "stale"; lastSuccessAt: Date | null; problem: CheckProblem }
  | { date: string; kind: "not-checked" }
  | { date: string; kind: "not-open"; opensOn: string };

export interface CourseResult {
  course: {
    id: string;
    slug: string;
    name: string;
    suburb: string;
    kind: VenueKind;
    bookingUrl: string;
    area: string | null;
    latitude: number | null;
    longitude: number | null;
    /** A private members' club: visitors contact the club (Milestone 32). */
    membersClub: boolean;
  };
  teeTimes: ResultTeeTime[];
  /** Oldest successful check among the fresh days searched, for the "last checked" label. */
  checkedAt: Date | null;
  /** Checked recently, and the club had no free public times at all on those days. */
  fullyBooked: boolean;
  notices: DayNotice[];
}

export interface SearchResult {
  /** Courses whose times BookOn reads. */
  courses: CourseResult[];
  totalTeeTimes: number;
  /**
   * Courses that match but whose platform is paused or unread (MiClub, from
   * Milestone 29): golfers check times on the club's own booking page.
   */
  bookWithClub: CourseResult["course"][];
}

export interface SearchableCourse {
  id: string;
  slug: string;
  name: string;
  suburb: string;
  kind: VenueKind;
  /** An AreaId, or null if not given one yet. */
  area: string | null;
  latitude: number | null;
  longitude: number | null;
  platform: Platform;
  /** BookOn shows live times for this course (its platform isn't paused or unread). */
  live: boolean;
}

/**
 * The courses within `near.withinKm` of a place (Milestone 28). Courses
 * without a known location can't be measured, so they're left out.
 */
export function withinReach<T extends { latitude: number | null; longitude: number | null }>(
  list: T[],
  near: NonNullable<SearchParams["near"]>,
): T[] {
  return list.filter(
    (c) =>
      c.latitude !== null &&
      c.longitude !== null &&
      distanceKm(near, { latitude: c.latitude, longitude: c.longitude }) <= near.withinKm,
  );
}

/** Adds `live` and drops the switches it was worked out from (Milestone 32). */
const withLive = <T extends CourseSwitches>({ readTimes, bookonBooking, ...row }: T) => ({
  ...row,
  live: showsLiveTimes({ platform: row.platform, readTimes, bookonBooking }),
});

/** Courses that can appear in search, for the course filter. */
export async function listSearchableCourses(db: Database): Promise<SearchableCourse[]> {
  const rows = await db
    .select({
      id: courses.id,
      slug: courses.slug,
      name: courses.name,
      suburb: courses.suburb,
      kind: courses.kind,
      area: courses.area,
      latitude: courses.latitude,
      longitude: courses.longitude,
      platform: courses.platform,
      readTimes: courses.readTimes,
      bookonBooking: courses.bookonBooking,
    })
    .from(courses)
    .where(eq(courses.enabled, true))
    .orderBy(courses.name);
  return rows.map(withLive);
}

export interface CourseDetails extends SearchableCourse {
  holes: number;
  membersClub: boolean;
  bookingWindowDays: number;
  websiteUrl: string;
  bookingUrl: string;
}

const detailColumns = {
  id: courses.id,
  slug: courses.slug,
  name: courses.name,
  suburb: courses.suburb,
  kind: courses.kind,
  area: courses.area,
  latitude: courses.latitude,
  longitude: courses.longitude,
  platform: courses.platform,
  readTimes: courses.readTimes,
  bookonBooking: courses.bookonBooking,
  holes: courses.holes,
  membersClub: courses.membersClub,
  bookingWindowDays: courses.bookingWindowDays,
  websiteUrl: courses.websiteUrl,
  bookingUrl: courses.bookingUrl,
};

/** Every searchable course with the details its public page shows. */
export async function listCourseDetails(db: Database): Promise<CourseDetails[]> {
  const rows = await db
    .select(detailColumns)
    .from(courses)
    .where(eq(courses.enabled, true))
    .orderBy(courses.name);
  return rows.map(withLive);
}

/** One searchable course, or null when there's none by that name (or it's switched off). */
export async function courseDetails(db: Database, slug: string): Promise<CourseDetails | null> {
  const [course] = await db
    .select(detailColumns)
    .from(courses)
    .where(and(eq(courses.enabled, true), eq(courses.slug, slug)));
  return course ? withLive(course) : null;
}

export async function searchTeeTimes(
  db: Database,
  params: SearchParams,
  now: Date,
  staleAfterMs = STALE_AFTER_MS,
): Promise<SearchResult> {
  const play = params.play ?? "golf";
  const matched = await db
    .select()
    .from(courses)
    .where(
      and(
        eq(courses.enabled, true),
        params.courseSlugs ? inArray(courses.slug, params.courseSlugs) : undefined,
        play === "golf"
          ? eq(courses.kind, "course")
          : play === "bays"
            ? ne(courses.kind, "course")
            : undefined,
      ),
    )
    .orderBy(courses.name)
    .then((rows) => (params.near ? withinReach(rows, params.near) : rows));
  const bookWithClub = matched.filter((c) => !showsLiveTimes(c)).map(resultCourse);
  const courseRows = matched.filter((c) => showsLiveTimes(c));
  if (courseRows.length === 0) return { courses: [], totalTeeTimes: 0, bookWithClub };

  const courseIds = courseRows.map((c) => c.id);
  const dates = eachPerthDate(params.dateFrom, params.dateTo);
  const today = perthDate(now);

  // Sequential on purpose: the local PGlite server mixes up overlapping queries on one connection.
  const checks = await db
    .select()
    .from(availabilityChecks)
    .where(
      and(
        inArray(availabilityChecks.courseId, courseIds),
        between(availabilityChecks.playDate, params.dateFrom, params.dateTo),
      ),
    );
  const snapshots = await db
    .select()
    .from(availabilitySnapshots)
    .where(
      and(
        inArray(availabilitySnapshots.courseId, courseIds),
        between(availabilitySnapshots.playDate, params.dateFrom, params.dateTo),
        gt(availabilitySnapshots.startTime, now),
        gte(availabilitySnapshots.spotsAvailable, params.players),
        lte(availabilitySnapshots.minPlayers, params.players),
        params.holes && play === "golf" ? eq(availabilitySnapshots.holes, params.holes) : undefined,
        params.minutes && play !== "golf"
          ? arrayContains(availabilitySnapshots.durations, [params.minutes])
          : undefined,
        // The golfer's time window on each day, so rows outside it never leave the database.
        or(
          ...dates.map((date) =>
            between(
              availabilitySnapshots.startTime,
              perthToUtc(date, params.timeFrom),
              perthToUtc(date, params.timeTo),
            ),
          ),
        ),
      ),
    )
    .orderBy(availabilitySnapshots.startTime);

  // Grouped once, rather than scanning every row for every course.
  const checkFor = new Map(checks.map((c) => [`${c.courseId}|${c.playDate}`, c]));
  const snapshotsFor = new Map<string, typeof snapshots>();
  for (const s of snapshots) {
    const list = snapshotsFor.get(s.courseId);
    if (list) list.push(s);
    else snapshotsFor.set(s.courseId, [s]);
  }

  const results: CourseResult[] = courseRows.map((course) => {
    const lastOpenDate = addPerthDays(today, course.bookingWindowDays - 1);
    const notices: DayNotice[] = [];
    const freshDates = new Set<string>();
    let checkedAt: Date | null = null;
    let freeThatDay = 0;

    for (const date of dates) {
      if (date > lastOpenDate) {
        notices.push({
          date,
          kind: "not-open",
          opensOn: addPerthDays(date, -(course.bookingWindowDays - 1)),
        });
        continue;
      }
      const check = checkFor.get(`${course.id}|${date}`);
      if (!check) {
        notices.push({ date, kind: "not-checked" });
      } else if (
        check.lastSuccessAt &&
        now.getTime() - check.lastSuccessAt.getTime() <= staleAfterMs
      ) {
        freshDates.add(date);
        freeThatDay += check.teeTimeCount;
        if (!checkedAt || check.lastSuccessAt < checkedAt) checkedAt = check.lastSuccessAt;
      } else {
        notices.push({
          date,
          kind: "stale",
          lastSuccessAt: check.lastSuccessAt,
          // An error from an earlier attempt doesn't explain a check that later succeeded.
          problem: check.status === "error" ? checkProblem(check.error) : "old",
        });
      }
    }

    const rows = (snapshotsFor.get(course.id) ?? []).filter((s) => freshDates.has(s.playDate));
    const teeTimes =
      course.kind === "course"
        ? rows.map((s) => ({
            startTime: s.startTime,
            playDate: s.playDate,
            holes: s.holes,
            layout: s.layout,
            spotsAvailable: s.spotsAvailable,
            priceCents: s.priceCents,
            bookingUrl: s.bookingUrl ?? course.bookingUrl,
          }))
        : byStartTime(rows, course.bookingUrl);

    return {
      course: resultCourse(course),
      teeTimes,
      checkedAt,
      fullyBooked: freshDates.size > 0 && freeThatDay === 0,
      notices,
    };
  });

  // Courses with times first, earliest first; the rest keep alphabetical order.
  results.sort((a, b) => {
    const first = (r: CourseResult) =>
      r.teeTimes[0]?.startTime.getTime() ?? Number.MAX_SAFE_INTEGER;
    return first(a) - first(b);
  });

  return {
    courses: results,
    totalTeeTimes: results.reduce((n, r) => n + r.teeTimes.length, 0),
    bookWithClub,
  };
}

function resultCourse(course: typeof courses.$inferSelect): CourseResult["course"] {
  return {
    id: course.id,
    slug: course.slug,
    name: course.name,
    suburb: course.suburb,
    kind: course.kind,
    bookingUrl: course.bookingUrl,
    area: course.area,
    latitude: course.latitude,
    longitude: course.longitude,
    membersClub: course.membersClub,
  };
}

/**
 * A simulator or range lists every free bay at every start. Golfers pick a
 * time, then any bay, so each start becomes one row listing its free bays,
 * with the cheapest hourly price among them.
 */
function byStartTime(
  rows: (typeof availabilitySnapshots.$inferSelect)[],
  bookingUrl: string,
): ResultTeeTime[] {
  const starts = new Map<number, ResultTeeTime>();
  for (const s of rows) {
    const key = s.startTime.getTime();
    const start = starts.get(key);
    if (!start) {
      starts.set(key, {
        startTime: s.startTime,
        playDate: s.playDate,
        holes: 0,
        layout: null,
        spotsAvailable: s.spotsAvailable,
        priceCents: s.priceCents,
        bookingUrl: s.bookingUrl ?? bookingUrl,
        bays: s.bay ? [s.bay] : [],
      });
      continue;
    }
    if (s.bay) start.bays!.push(s.bay);
    start.spotsAvailable = Math.max(start.spotsAvailable, s.spotsAvailable);
    if (s.priceCents !== null && (start.priceCents === null || s.priceCents < start.priceCents))
      start.priceCents = s.priceCents;
  }
  return [...starts.values()];
}

/**
 * Free times from now on, today and tomorrow (or `days` days), for "Free
 * soon", My courses and course pages. Times starting in the next 15 minutes
 * are left out: there's no time to get there.
 */
export async function nextTeeTimes(
  db: Database,
  now: Date,
  options: { players?: number; courseSlugs?: string[] | null; days?: number; play?: Play } = {},
): Promise<CourseResult[]> {
  const today = perthDate(now);
  const result = await searchTeeTimes(
    db,
    {
      dateFrom: today,
      dateTo: addPerthDays(today, (options.days ?? 2) - 1),
      timeFrom: "00:00",
      timeTo: "23:59",
      players: options.players ?? 1,
      holes: null,
      courseSlugs: options.courseSlugs ?? null,
      play: options.play,
    },
    now,
  );
  const soonest = now.getTime() + 15 * 60 * 1000;
  return result.courses.map((c) => ({
    ...c,
    teeTimes: c.teeTimes.filter((t) => t.startTime.getTime() >= soonest),
  }));
}
