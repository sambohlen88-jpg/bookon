import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addPerthDays, perthDate, perthToUtc } from "@bookon/core";
import type { Actor } from "./admin";
import { createDb, type DbHandle } from "./client";
import { changeLog, clubs, courses, teeBookings } from "./schema";
import {
  SAMPLE_TEE_CLUB_SLUG,
  addTeeBlocks,
  addTeeBooking,
  cancelTeeBooking,
  editTeeBooking,
  removeTeeBlock,
  saveTeeSheet,
  seedSampleTeeSheet,
  setTeeBookingCheckedIn,
  teeBlocksBetween,
  teeBookingsForDay,
  teeSheetCourses,
} from "./tee-sheet";

let handle: DbHandle;
let clubId: string;
let courseId: string;
const staff: Actor = { email: "pro@club.test", role: "club" };
// 6 am Perth, Friday 15 January 2027.
const now = perthToUtc("2027-01-15", "06:00");
const today = perthDate(now);
const SATURDAY = "2027-01-16";

beforeAll(async () => {
  handle = createDb("pglite:memory");
  await handle.migrate();
  const [club] = await handle.db
    .insert(clubs)
    .values({ name: "Test Club", slug: "test-club" })
    .returning();
  clubId = club!.id;
  const [course] = await handle.db
    .insert(courses)
    .values({
      clubId,
      name: "Test Course",
      slug: "test-course",
      suburb: "Perth",
      holes: 18,
      platform: "manual",
      websiteUrl: "https://example.com",
      bookingUrl: "https://example.com/book",
    })
    .returning();
  courseId = course!.id;
});

afterAll(async () => {
  await handle.close();
});

const group = (over: Partial<Parameters<typeof addTeeBooking>[1]> = {}) => ({
  clubId,
  courseId,
  date: SATURDAY,
  time: "06:00",
  tee: 1,
  holes: 18,
  players: 2,
  name: "Alex Murray",
  ...over,
});

describe("the tee sheet (Milestone 30)", () => {
  it("needs setting up before anyone can book", async () => {
    expect(await addTeeBooking(handle.db, group(), staff, now)).toEqual({
      problem: "Set up this course's tee sheet first.",
    });
    expect(await teeSheetCourses(handle.db, clubId)).toMatchObject([{ id: courseId, sheet: null }]);
  });

  it("saves settings, or says what to fix", async () => {
    expect(
      await saveTeeSheet(handle.db, {
        clubId,
        courseId,
        settings: { intervalMinutes: 2 },
        actor: staff,
      }),
    ).toMatchObject({
      problems: expect.arrayContaining(["Choose a gap between tee times of 5 to 20 minutes."]),
    });
    const week = Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7].map((d) => [
        String(d),
        d === 6
          ? [
              { tee: 1 as const, from: "06:00", to: "12:00", holes: "either" as const },
              { tee: 10 as const, from: "06:00", to: "09:00", holes: "18" as const },
            ]
          : [{ tee: 1 as const, from: "06:00", to: "17:00", holes: "either" as const }],
      ]),
    );
    expect(
      await saveTeeSheet(
        handle.db,
        {
          clubId,
          courseId,
          settings: {
            intervalMinutes: 10,
            playersPerTime: 4,
            openDaysAhead: 14,
            crossoverMinutes: 130,
            week,
          },
          actor: staff,
        },
        now,
      ),
    ).toEqual({ ok: true });
    const [listed] = await teeSheetCourses(handle.db, clubId);
    expect(listed!.sheet!.settings.intervalMinutes).toBe(10);
    // Another club can't set up this course.
    expect(
      await saveTeeSheet(handle.db, {
        clubId: "00000000-0000-0000-0000-000000000000",
        courseId,
        settings: listed!.sheet!.settings,
        actor: staff,
      }),
    ).toEqual({ problems: ["That course isn't yours."] });
  });

  it("books groups until a time is full, crossovers included", async () => {
    const first = await addTeeBooking(
      handle.db,
      group({ players: 3, phone: "0412 345 678" }),
      staff,
      now,
    );
    expect(first).toMatchObject({
      booking: {
        time: "06:00",
        players: 3,
        phone: "+61412345678",
        source: "staff",
        status: "booked",
      },
    });
    expect(await addTeeBooking(handle.db, group({ players: 2 }), staff, now)).toEqual({
      problem: "Only 1 spot left at that time.",
    });
    // The 6:00 group turns onto the 10th at 8:10, so a 10th tee booking there has 1 spot.
    expect(
      await addTeeBooking(handle.db, group({ time: "08:10", tee: 10, players: 2 }), staff, now),
    ).toEqual({ problem: "Only 1 spot left at that time." });
    expect(
      await addTeeBooking(handle.db, group({ time: "08:10", tee: 10, players: 1 }), staff, now),
    ).toHaveProperty("booking");
    expect(await addTeeBooking(handle.db, group({ name: " " }), staff, now)).toEqual({
      problem: "Add a name for the booking.",
    });
    expect(await addTeeBooking(handle.db, group({ phone: "123" }), staff, now)).toEqual({
      problem: "That phone number doesn't look right.",
    });
    expect(
      await addTeeBooking(handle.db, group({ date: addPerthDays(today, -1) }), staff, now),
    ).toEqual({ problem: "That day has passed." });
    expect(
      await addTeeBooking(
        handle.db,
        group({ clubId: "00000000-0000-0000-0000-000000000000" }),
        staff,
        now,
      ),
    ).toEqual({ problem: "That course isn't yours." });
  });

  it("blocks times, and lifts blocks", async () => {
    expect(
      await addTeeBlocks(
        handle.db,
        {
          courseId,
          dateFrom: SATURDAY,
          timeFrom: "10:00",
          timeTo: "11:00",
          kind: "competition",
          note: "Medal",
        },
        staff,
        now,
      ),
    ).toEqual({ added: 1 });
    expect(await addTeeBooking(handle.db, group({ time: "10:30" }), staff, now)).toEqual({
      problem: "That time is blocked (Competition: Medal).",
    });
    expect(
      await addTeeBlocks(
        handle.db,
        { courseId, dateFrom: today, dateTo: addPerthDays(today, 40), kind: "closed" },
        staff,
        now,
      ),
    ).toEqual({ problem: "Block up to 31 days at a time." });
    expect(
      await addTeeBlocks(
        handle.db,
        { courseId, dateFrom: addPerthDays(today, -1), kind: "closed" },
        staff,
        now,
      ),
    ).toEqual({ problem: "Blocks can't start in the past." });
    const [block] = await teeBlocksBetween(handle.db, courseId, SATURDAY, SATURDAY);
    expect(await removeTeeBlock(handle.db, courseId, block!.id, staff, now)).toBe(true);
    expect(await addTeeBooking(handle.db, group({ time: "10:30" }), staff, now)).toHaveProperty(
      "booking",
    );
  });

  it("moves, checks in and cancels bookings, each from the state it expects", async () => {
    const [first] = await teeBookingsForDay(handle.db, courseId, SATURDAY);
    const input = {
      date: SATURDAY,
      time: "06:00",
      tee: 1,
      holes: 18,
      players: 3,
      name: "Alex Murray",
    };
    // Into a full time: refused, and nothing changes.
    await addTeeBooking(handle.db, group({ time: "06:20", players: 4, name: "Full" }), staff, now);
    expect(
      await editTeeBooking(handle.db, first!.id, { ...input, time: "06:20" }, staff, now),
    ).toEqual({
      problem: "That time is full.",
    });
    // Growing in place counts against the others, not itself.
    expect(
      await editTeeBooking(handle.db, first!.id, { ...input, players: 4 }, staff, now),
    ).toEqual({
      problem: "No room at the crossover: 08:10 on the 10th tee has 3 spots left.",
    });
    const moved = await editTeeBooking(
      handle.db,
      first!.id,
      { ...input, time: "06:30", notes: "Carts" },
      staff,
      now,
    );
    expect(moved).toMatchObject({ booking: { time: "06:30", notes: "Carts" } });
    expect((moved as { booking: { startTime: Date } }).booking.startTime).toEqual(
      perthToUtc(SATURDAY, "06:30"),
    );
    expect(await setTeeBookingCheckedIn(handle.db, first!.id, true, staff, now)).toMatchObject({
      checkedInBy: staff.email,
    });
    expect(await cancelTeeBooking(handle.db, first!.id, staff, now)).toMatchObject({
      status: "cancelled",
    });
    // Already cancelled: no second cancel, no check-in, no edit.
    expect(await cancelTeeBooking(handle.db, first!.id, staff, now)).toBeNull();
    expect(await setTeeBookingCheckedIn(handle.db, first!.id, false, staff, now)).toBeNull();
    expect(await editTeeBooking(handle.db, first!.id, input, staff, now)).toEqual({
      problem: "That booking was cancelled.",
    });
    // Its spots are free again.
    expect(
      await addTeeBooking(handle.db, group({ time: "06:30", players: 4 }), staff, now),
    ).toHaveProperty("booking");
  });

  it("logs who changed what", async () => {
    const actions = (
      await handle.db.select().from(changeLog).where(eq(changeLog.courseId, courseId))
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "tee_sheet.settings",
        "tee_booking.add",
        "tee_booking.edit",
        "tee_booking.cancel",
        "tee_sheet.block",
        "tee_sheet.unblock",
      ]),
    );
  });

  it("sets up the sample club once", async () => {
    expect(await seedSampleTeeSheet(handle.db, now)).toBe(true);
    expect(await seedSampleTeeSheet(handle.db, now)).toBe(false);
    const [sample] = await handle.db
      .select()
      .from(clubs)
      .where(eq(clubs.slug, SAMPLE_TEE_CLUB_SLUG));
    const [sheet] = await teeSheetCourses(handle.db, sample!.id);
    expect(sheet!.sheet).not.toBeNull();
    const booked = await handle.db
      .select()
      .from(teeBookings)
      .where(eq(teeBookings.courseId, sheet!.id));
    expect(booked.length).toBe(8);
  });
});
