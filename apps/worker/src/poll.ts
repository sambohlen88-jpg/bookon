import {
  addPerthDays,
  eachPerthDate,
  PAUSED_PLATFORMS,
  perthDate,
  type CourseAdapter,
  type DateRange,
  type HttpClient,
  type Platform,
} from "@bookon/core";
import { adapterFor } from "@bookon/adapters";
import {
  bookonTeeTimes,
  finishFetchRun,
  pruneExpiredShares,
  pruneOldSnapshots,
  recordDayFailures,
  saveDayAvailability,
  startFetchRun,
  type Database,
  type PollableCourse,
} from "@bookon/db";

export interface PollResult {
  course: string;
  status: "ok" | "error" | "skipped";
  teeTimes: number;
  error?: string;
}

/** Counts the pages one course requests, as courses share one HTTP client and poll in parallel. */
function countingClient(http: HttpClient): HttpClient & { count: number } {
  const counted = {
    count: 0,
    getText(url: string) {
      counted.count++;
      return http.getText(url);
    },
  };
  return counted;
}

/** From today in Perth up to the club's booking window, or `days` when given (for testing a course). */
export function pollRange(course: PollableCourse, now: Date, days?: number): DateRange {
  const today = perthDate(now);
  const count = Math.max(1, days ?? course.bookingWindowDays);
  return { from: today, to: addPerthDays(today, count - 1) };
}

/**
 * Runs database work one piece at a time. Fetching from club sites stays
 * parallel, but 26 courses writing at once hung the local PGlite server,
 * and one writer at a time is plenty for Postgres too.
 */
let dbQueue: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = dbQueue.then(work, work);
  dbQueue = next.catch(() => undefined);
  return next;
}

/**
 * Read one course and store the result. Never throws: a failing course is
 * recorded and must not stop the others (SPEC section 10).
 */
export async function pollCourse(
  db: Database,
  course: PollableCourse,
  http: HttpClient,
  options: { now?: () => Date; days?: number; adapter?: CourseAdapter } = {},
): Promise<PollResult> {
  const now = options.now ?? (() => new Date());
  const adapter = options.adapter ?? adapterFor(course);
  if (!course.enabled || !adapter) {
    return { course: course.slug, status: "skipped", teeTimes: 0 };
  }

  const startedAt = now();
  const range = pollRange(course, startedAt, options.days);
  const counted = countingClient(http);
  const runId = await exclusive(() =>
    startFetchRun(db, course.id, range.from, range.to, startedAt),
  );

  try {
    const days = await adapter.fetchAvailability(course, range, { http: counted, now: startedAt });
    const fetchedAt = now();
    const teeTimes = days.reduce((n, day) => n + day.teeTimes.length, 0);
    await exclusive(async () => {
      for (const day of days) {
        await saveDayAvailability(db, course.id, day.date, day.teeTimes, fetchedAt);
      }
      await finishFetchRun(
        db,
        runId,
        { status: "ok", requestCount: counted.count, teeTimeCount: teeTimes },
        now(),
      );
    });
    return { course: course.slug, status: "ok", teeTimes };
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const failedAt = now();
    await exclusive(async () => {
      await recordDayFailures(
        db,
        course.id,
        eachPerthDate(range.from, range.to),
        message,
        failedAt,
      );
      await finishFetchRun(
        db,
        runId,
        { status: "error", requestCount: counted.count, teeTimeCount: 0, error: message },
        failedAt,
      );
    });
    return { course: course.slug, status: "error", teeTimes: 0, error: message };
  }
}

/**
 * Milestone 32: a club on BookOn's own tee sheet. Its free times are read from BookOn's database,
 * never from the club's old booking site.
 */
export function bookonAdapter(db: Database, site: string): CourseAdapter {
  return {
    platform: "manual",
    fetchAvailability: (course, range, ctx) =>
      exclusive(() => bookonTeeTimes(db, course.id, range, ctx.now ?? new Date(), site)),
    buildBookingUrl: (course) => course.bookingUrl,
  };
}

const skipped = (course: PollableCourse, error: string): Promise<PollResult> =>
  Promise.resolve({ course: course.slug, status: "skipped", teeTimes: 0, error });

/**
 * Poll every course concurrently. The HTTP client keeps requests to each host one at a time.
 * Milestone 32: a club's own site is only read with its permission (the admin's "Permission to
 * read" switch), and never while its platform is paused. BookOn clubs come from BookOn.
 */
export async function pollAll(
  db: Database,
  courses: PollableCourse[],
  http: HttpClient,
  options: {
    now?: () => Date;
    days?: number;
    pausedPlatforms?: readonly Platform[];
    site?: string;
  } = {},
): Promise<PollResult[]> {
  const paused = options.pausedPlatforms ?? PAUSED_PLATFORMS;
  const site = options.site ?? "https://bookon.au";
  const results = await Promise.all(
    courses.map((course) => {
      if (course.bookonBooking)
        return pollCourse(db, course, http, { ...options, adapter: bookonAdapter(db, site) });
      if (!course.readTimes) return skipped(course, "no permission to read its tee times");
      if (paused.includes(course.platform))
        return skipped(course, `${course.platform} reading is paused`);
      return pollCourse(db, course, http, options);
    }),
  );
  const now = (options.now ?? (() => new Date()))();
  await exclusive(() => pruneOldSnapshots(db, perthDate(now), now));
  await exclusive(() => pruneExpiredShares(db, now));
  return results;
}
