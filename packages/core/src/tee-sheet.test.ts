import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEE_SHEET,
  bookingProblem,
  buildDaySheet,
  checkTeeSheetSettings,
  crossoverSlot,
  daySlots,
  describePlayers,
  greenFeeCents,
  liveOnSheet,
  playerPrices,
  priceLinesTotal,
  type RateLike,
  type TeeBlockLike,
  type TeeBookingLike,
  type TeeSheetSettings,
} from "./tee-sheet";
import { openOnlineTimes } from "./online-booking";
import { DEFAULT_WA_CALENDAR } from "./wa-calendar";

// Friday 15 January 2027 (school holidays), Saturday 16, and Tuesday 26 (Australia Day).
const FRIDAY = "2027-01-15";
const SATURDAY = "2027-01-16";
const AUSTRALIA_DAY = "2027-01-26";
const TUESDAY = "2027-02-09";

const twoTee: TeeSheetSettings = {
  ...DEFAULT_TEE_SHEET,
  intervalMinutes: 10,
  crossoverMinutes: 130,
  week: {
    ...DEFAULT_TEE_SHEET.week,
    "6": [
      { tee: 1, from: "06:00", to: "12:00", holes: "either" },
      { tee: 10, from: "06:00", to: "09:00", holes: "18" },
    ],
    "7": [],
  },
};

let n = 0;
const booking = (b: Partial<TeeBookingLike>): TeeBookingLike => ({
  id: `b${++n}`,
  time: "06:00",
  tee: 1,
  holes: 18,
  players: 2,
  status: "booked",
  ...b,
});

describe("tee sheet settings", () => {
  it("accepts a sensible sheet and cleans it up", () => {
    const result = checkTeeSheetSettings(twoTee);
    expect("settings" in result && result.settings.week["6"]).toHaveLength(2);
  });

  it("says what to fix, in plain words", () => {
    const result = checkTeeSheetSettings({
      ...twoTee,
      intervalMinutes: 3,
      week: { "1": [{ tee: 10, from: "07:00", to: "06:00", holes: "either" }] },
    });
    expect("problems" in result && result.problems).toEqual([
      "Choose a gap between tee times of 5 to 20 minutes.",
      "Monday: the first time should be before the last time.",
    ]);
    const tenthOnly = checkTeeSheetSettings({
      ...twoTee,
      week: { "2": [{ tee: 10, from: "06:00", to: "07:00", holes: "either" }] },
    });
    expect("problems" in tenthOnly && tenthOnly.problems).toEqual([
      "Tuesday: the 10th tee needs the 1st tee open too.",
    ]);
  });
});

describe("tee times", () => {
  it("lays out each day's times from its pattern, closed days empty", () => {
    const friday = daySlots(DEFAULT_TEE_SHEET, FRIDAY);
    expect(friday[0]).toEqual({ time: "06:00", tee: 1, holes: "either" });
    expect(friday[1]!.time).toBe("06:08");
    expect(friday.at(-1)!.time).toBe("16:56");
    expect(daySlots(twoTee, "2027-01-17")).toEqual([]);
    const saturday = daySlots(twoTee, SATURDAY);
    expect(saturday.slice(0, 2)).toEqual([
      { time: "06:00", tee: 1, holes: "either" },
      { time: "06:00", tee: 10, holes: "18" },
    ]);
  });

  it("sends 18-hole groups to the other tee at the turn, only while it's running", () => {
    expect(crossoverSlot(twoTee, SATURDAY, 10, "06:00", 18)).toEqual({
      time: "08:10",
      tee: 1,
      holes: "either",
    });
    expect(crossoverSlot(twoTee, SATURDAY, 1, "06:00", 18)).toEqual({
      time: "08:10",
      tee: 10,
      holes: "18",
    });
    // The 10th tee stops at 9:00, so a 7:00 start off the 1st just carries on.
    expect(crossoverSlot(twoTee, SATURDAY, 1, "07:00", 18)).toBeNull();
    expect(crossoverSlot(twoTee, SATURDAY, 1, "06:00", 9)).toBeNull();
    expect(crossoverSlot(DEFAULT_TEE_SHEET, FRIDAY, 1, "06:00", 18)).toBeNull();
  });
});

describe("the day sheet", () => {
  const block: TeeBlockLike = {
    id: "k1",
    date: SATURDAY,
    timeFrom: "11:00",
    timeTo: "12:00",
    tee: null,
    kind: "competition",
    note: "Monthly medal",
  };

  it("counts groups, crossovers and blocks against each time", () => {
    const early = booking({ time: "06:00", tee: 10, players: 3 });
    const moved = booking({ time: "05:30", tee: 1 });
    const gone = booking({ time: "06:10", status: "cancelled" });
    const { slots, offSheet } = buildDaySheet(twoTee, SATURDAY, [early, moved, gone], [block]);
    const at = (time: string, tee: number) =>
      slots.find((s) => s.slot.time === time && s.slot.tee === tee)!;
    expect(at("06:00", 10)).toMatchObject({ used: 3, free: 1 });
    expect(at("08:10", 1)).toMatchObject({ used: 3, free: 1, crossovers: [early] });
    expect(at("06:10", 1)).toMatchObject({ used: 0, free: 4 });
    expect(at("11:30", 1)).toMatchObject({ free: 0, block });
    expect(offSheet).toEqual([moved]);
  });

  it("explains why a booking can't go somewhere", () => {
    const existing = [
      booking({ time: "06:00", tee: 10, players: 3 }),
      booking({ time: "08:10", tee: 10, players: 3 }),
    ];
    const want = { time: "06:00", tee: 1, holes: 18, players: 2 };
    expect(bookingProblem(twoTee, SATURDAY, want, existing, [])).toBe(
      "No room at the crossover: 08:10 on the 10th tee has 1 spot left.",
    );
    expect(bookingProblem(twoTee, SATURDAY, { ...want, holes: 9 }, existing, [])).toBeNull();
    expect(bookingProblem(twoTee, SATURDAY, { ...want, tee: 10, holes: 9 }, existing, [])).toBe(
      "Only 18 holes start at that time.",
    );
    expect(bookingProblem(twoTee, SATURDAY, { ...want, players: 5 }, existing, [])).toBe(
      "At most 4 players per tee time.",
    );
    expect(bookingProblem(twoTee, SATURDAY, { ...want, time: "06:05" }, existing, [])).toBe(
      "That time isn't on the tee sheet for that day.",
    );
    expect(bookingProblem(twoTee, SATURDAY, { ...want, time: "11:30" }, existing, [block])).toBe(
      "That time is blocked (Competition: Monthly medal).",
    );
    expect(bookingProblem(twoTee, SATURDAY, { ...want, tee: 10, players: 2 }, existing, [])).toBe(
      "Only 1 spot left at that time.",
    );
    // Moving a booking doesn't count it against itself.
    expect(
      bookingProblem(
        twoTee,
        SATURDAY,
        { time: "06:00", tee: 10, holes: 18, players: 4 },
        existing,
        [],
        existing[0]!.id,
      ),
    ).toBeNull();
  });
});

describe("green fees", () => {
  const rate = (r: Partial<RateLike>): RateLike => ({
    category: "green_fee",
    courseName: null,
    holes: 18,
    days: "any",
    daysOfWeek: null,
    timeFrom: null,
    timeTo: null,
    player: "adult",
    priceCents: 4000,
    unit: "per_player",
    validFrom: null,
    validTo: null,
    ...r,
  });
  const rates = [
    rate({ days: "weekday", priceCents: 3800 }),
    rate({ days: "weekend", priceCents: 4500 }),
    rate({ days: "public_holiday", priceCents: 5000 }),
    rate({ days: "school_holiday", priceCents: 4200 }),
    rate({ days: "weekday", timeFrom: "15:00:00", priceCents: 2500 }),
    rate({ holes: 9, priceCents: 2400 }),
    rate({ player: "senior", priceCents: 1000 }),
  ];
  const fee = (date: string, time: string, holes = 18) =>
    greenFeeCents(rates, { date, time, holes, courseName: "Main" }, DEFAULT_WA_CALENDAR);

  it("picks the most specific adult price", () => {
    expect(fee(TUESDAY, "08:00")).toBe(3800);
    expect(fee(TUESDAY, "15:30")).toBe(2500);
    expect(fee(SATURDAY, "08:00")).toBe(4500);
    expect(fee(AUSTRALIA_DAY, "08:00")).toBe(5000);
    expect(fee(FRIDAY, "08:00")).toBe(4200);
    expect(fee(TUESDAY, "08:00", 9)).toBe(2400);
  });

  it("knows when there's no price", () => {
    expect(
      greenFeeCents(
        [],
        { date: TUESDAY, time: "08:00", holes: 18, courseName: "Main" },
        DEFAULT_WA_CALENDAR,
      ),
    ).toBeNull();
  });
});

describe("playerPrices (Milestone 31)", () => {
  const rate = (r: Partial<RateLike>): RateLike => ({
    category: "green_fee",
    courseName: null,
    holes: 18,
    days: "any",
    daysOfWeek: null,
    timeFrom: null,
    timeTo: null,
    player: "adult",
    priceCents: 4000,
    unit: "per_player",
    validFrom: null,
    validTo: null,
    ...r,
  });
  const at = { date: "2026-12-21", time: "09:04", holes: 18, courseName: "Sample" };
  const calendar = DEFAULT_WA_CALENDAR;

  it("lists the adult fee, then concessions cheaper than it", () => {
    const rates = [
      rate({}),
      rate({ player: "senior", priceCents: 3200 }),
      rate({ player: "junior", priceCents: 4500 }),
      rate({ player: "member_guest", priceCents: 2000 }),
    ];
    expect(playerPrices(rates, at, calendar)).toEqual([
      { player: "adult", cents: 4000 },
      { player: "senior", cents: 3200 },
    ]);
  });

  it("is null when there's no adult fee, so the time says call the club", () => {
    expect(playerPrices([rate({ player: "senior" })], at, calendar)).toBeNull();
    expect(playerPrices([], at, calendar)).toBeNull();
  });

  it("describes the players on a booking", () => {
    expect(
      describePlayers([
        { player: "adult", count: 2, unitCents: 4000 },
        { player: "senior", count: 1, unitCents: 3200 },
      ]),
    ).toBe("2 adults, 1 senior");
    expect(priceLinesTotal([{ player: "adult", count: 2, unitCents: 4000 }])).toBe(8000);
  });

  it("treats a held booking as taking spots only until its hold runs out", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    expect(liveOnSheet({ status: "held", holdExpiresAt: new Date(now.getTime() + 1) }, now)).toBe(
      true,
    );
    expect(liveOnSheet({ status: "held", holdExpiresAt: now }, now)).toBe(false);
    expect(liveOnSheet({ status: "abandoned", holdExpiresAt: null }, now)).toBe(false);
    expect(liveOnSheet({ status: "booked" }, now)).toBe(true);
  });
});

describe("openOnlineTimes (Milestone 31)", () => {
  const settings: TeeSheetSettings = {
    ...DEFAULT_TEE_SHEET,
    week: { "1": [{ tee: 1, from: "06:00", to: "07:00", holes: "either" }] },
  };
  // Monday 21 December 2026, 6:05 am in Perth.
  const now = new Date("2026-12-20T22:05:00Z");
  const booking = (time: string, players: number): TeeBookingLike => ({
    id: time,
    time,
    tee: 1,
    holes: 18,
    players,
    status: "booked",
  });

  it("leaves out times too soon, full times and blocked times", () => {
    const times = openOnlineTimes(
      settings,
      "2026-12-21",
      [booking("06:32", 3)],
      [
        {
          id: "b",
          date: "2026-12-21",
          timeFrom: "06:48",
          timeTo: "06:48",
          tee: null,
          kind: "maintenance",
          note: null,
        },
      ],
      { players: 2, holes: 18 },
      now,
    );
    // 6:24 is the first time at least 15 minutes away; 6:32 has 1 spot; 6:48 is blocked.
    expect(times.map((t) => [t.slot.time, t.free])).toEqual([
      ["06:24", 4],
      ["06:40", 4],
      ["06:56", 4],
    ]);
  });
});
