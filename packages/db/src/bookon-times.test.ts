import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { formatPerthTime } from "@bookon/core";
import { createDb, type DbHandle } from "./client";
import { bookonTeeTimes } from "./bookon-times";
import { clubs, courses } from "./schema";
import { seedSampleTeeSheet } from "./tee-sheet";

// 5:00 am Perth on Monday 21 December 2026.
const now = new Date("2026-12-20T21:00:00Z");
const site = "https://bookon.au";

let handle: DbHandle;
let courseId: string;

beforeEach(async () => {
  handle = createDb("pglite:memory");
  await handle.migrate();
  await seedSampleTeeSheet(handle.db, now);
  const [course] = await handle.db.select().from(courses).where(eq(courses.slug, "sample-park"));
  courseId = course!.id;
});

afterEach(async () => {
  await handle.close();
});

describe("times from a BookOn club's tee sheet (Milestone 32)", () => {
  it("are a problem, not 'no times', while the club isn't taking online bookings", async () => {
    await expect(
      bookonTeeTimes(handle.db, courseId, { from: "2026-12-22", to: "2026-12-22" }, now, site),
    ).rejects.toThrow("turned online booking off");
  });

  it("gives each free time with its adult price and a link to the club's booking page", async () => {
    await handle.db.update(clubs).set({ onlineBooking: true });
    const [day] = await bookonTeeTimes(
      handle.db,
      courseId,
      { from: "2026-12-22", to: "2026-12-22" },
      now,
      site,
    );
    const first = day!.teeTimes[0]!;
    expect(formatPerthTime(first.startTime)).toBe("6:00 am");
    expect(first).toMatchObject({ holes: 18, priceCents: 3900, spotsAvailable: 4 });
    expect(first.bookingUrl).toBe(
      "https://bookon.au/book/sample-park?course=sample-park&date=2026-12-22&holes=18",
    );
    // 9 holes as well, at the 9-hole price; twilight 18 holes is cheaper.
    expect(day!.teeTimes.find((t) => t.holes === 9)?.priceCents).toBe(2500);
    const late = day!.teeTimes.find(
      (t) => t.holes === 18 && formatPerthTime(t.startTime) === "2:32 pm",
    );
    expect(late?.priceCents).toBe(2600);
  });

  it("leaves out days golfers can't book yet", async () => {
    await handle.db.update(clubs).set({ onlineBooking: true });
    const days = await bookonTeeTimes(
      handle.db,
      courseId,
      { from: "2027-01-02", to: "2027-01-06" },
      now,
      site,
    );
    // 14 days ahead from 21 December runs to 3 January.
    expect(days.map((d) => d.date)).toEqual(["2027-01-02", "2027-01-03"]);
  });
});
