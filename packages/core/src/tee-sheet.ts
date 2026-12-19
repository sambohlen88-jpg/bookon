/**
 * The BookOn tee sheet (Milestone 30): a club's own tee times, worked out
 * from its weekly pattern, with blocks, crossovers and bookings laid over
 * them. Everything here is plain logic on Perth dates and wall-clock times
 * ("06:00"), so it can be tested without a database.
 */
import { isoWeekday } from "./time";
import { dayKind, type WaCalendar } from "./wa-calendar";

/** The first tee, or the 10th tee on a two-tee start. */
export type Tee = 1 | 10;
/** What can start in a session: 18 holes, 9 holes, or either. */
export type SessionHoles = "18" | "9" | "either";

/** A run of tee times off one tee, e.g. the 1st tee from 6:00 to 17:30. */
export interface TeeSession {
  tee: Tee;
  from: string;
  to: string;
  holes: SessionHoles;
}

export interface TeeSheetSettings {
  /** Minutes between tee times, e.g. 8. */
  intervalMinutes: number;
  /** Players per tee time, usually 4. */
  playersPerTime: number;
  /** How many days ahead golfers can book, counting today (used online from Milestone 31). */
  openDaysAhead: number;
  /** How long the front (or back) nine takes, for crossovers on a two-tee start. */
  crossoverMinutes: number;
  /** Sessions for each day of the week, 1 = Monday … 7 = Sunday. An empty day is closed. */
  week: Record<string, TeeSession[]>;
}

export const TEE_SHEET_LIMITS = {
  interval: { min: 5, max: 20 },
  players: { min: 1, max: 5 },
  daysAhead: { min: 1, max: 60 },
  crossover: { min: 90, max: 180 },
} as const;

export const DEFAULT_TEE_SHEET: TeeSheetSettings = {
  intervalMinutes: 8,
  playersPerTime: 4,
  openDaysAhead: 14,
  crossoverMinutes: 130,
  week: Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((d) => [
      String(d),
      [{ tee: 1, from: "06:00", to: "17:00", holes: "either" } satisfies TeeSession],
    ]),
  ),
};

/** "06:00" → 360. */
export function clockMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h! * 60 + m!;
}

/** 360 → "06:00". */
export function minutesClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Check settings from the setup form, in words a club understands. Returns
 * the cleaned settings or what to fix.
 */
export function checkTeeSheetSettings(
  raw: Partial<TeeSheetSettings>,
): { settings: TeeSheetSettings } | { problems: string[] } {
  const problems: string[] = [];
  const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : NaN);
  const interval = whole(raw.intervalMinutes);
  const players = whole(raw.playersPerTime);
  const daysAhead = whole(raw.openDaysAhead);
  const crossover = whole(raw.crossoverMinutes);
  const L = TEE_SHEET_LIMITS;
  if (!(interval >= L.interval.min && interval <= L.interval.max))
    problems.push(
      `Choose a gap between tee times of ${L.interval.min} to ${L.interval.max} minutes.`,
    );
  if (!(players >= L.players.min && players <= L.players.max))
    problems.push(`Players per tee time should be ${L.players.min} to ${L.players.max}.`);
  if (!(daysAhead >= L.daysAhead.min && daysAhead <= L.daysAhead.max))
    problems.push(`Days ahead should be ${L.daysAhead.min} to ${L.daysAhead.max}.`);
  if (!(crossover >= L.crossover.min && crossover <= L.crossover.max))
    problems.push(
      `The time for nine holes should be ${L.crossover.min} to ${L.crossover.max} minutes.`,
    );
  const week: Record<string, TeeSession[]> = {};
  for (let d = 1; d <= 7; d++) {
    const name = DAY_NAMES[d - 1];
    const sessions = raw.week?.[String(d)] ?? [];
    const tees = new Set<Tee>();
    for (const s of sessions) {
      if (!CLOCK.test(s.from) || !CLOCK.test(s.to) || s.from >= s.to) {
        problems.push(`${name}: the first time should be before the last time.`);
        continue;
      }
      if (s.tee !== 1 && s.tee !== 10) {
        problems.push(`${name}: choose the 1st or 10th tee.`);
        continue;
      }
      if (tees.has(s.tee)) {
        problems.push(`${name}: one run of times per tee.`);
        continue;
      }
      tees.add(s.tee);
    }
    if (tees.has(10) && !tees.has(1))
      problems.push(`${name}: the 10th tee needs the 1st tee open too.`);
    week[String(d)] = sessions
      .filter((s) => (s.tee === 1 || s.tee === 10) && CLOCK.test(s.from) && CLOCK.test(s.to))
      .map((s): TeeSession => ({
        tee: s.tee,
        from: s.from,
        to: s.to,
        holes: s.holes === "18" || s.holes === "9" ? s.holes : "either",
      }))
      .sort((a, b) => a.tee - b.tee);
  }
  if (problems.length > 0) return { problems: [...new Set(problems)] };
  return {
    settings: {
      intervalMinutes: interval,
      playersPerTime: players,
      openDaysAhead: daysAhead,
      crossoverMinutes: crossover,
      week,
    },
  };
}

export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** One tee time on the sheet. */
export interface TeeSlot {
  time: string;
  tee: Tee;
  holes: SessionHoles;
}

export function daySessions(settings: TeeSheetSettings, date: string): TeeSession[] {
  return settings.week[String(isoWeekday(date))] ?? [];
}

/** Every tee time on a date, earliest first (1st tee before 10th at the same time). */
export function daySlots(settings: TeeSheetSettings, date: string): TeeSlot[] {
  const slots: TeeSlot[] = [];
  for (const s of daySessions(settings, date)) {
    for (let m = clockMinutes(s.from); m <= clockMinutes(s.to); m += settings.intervalMinutes)
      slots.push({ time: minutesClock(m), tee: s.tee, holes: s.holes });
  }
  return slots.sort((a, b) => a.time.localeCompare(b.time) || a.tee - b.tee);
}

/**
 * Where an 18-hole group starting at `time` off `tee` turns for its second
 * nine, on a two-tee day: the first tee time on the other tee at or after
 * the turn. Null when the other tee isn't running then (the group just
 * carries on, as on a one-tee day), or for 9 holes.
 */
export function crossoverSlot(
  settings: TeeSheetSettings,
  date: string,
  tee: Tee,
  time: string,
  holes: number,
): TeeSlot | null {
  if (holes !== 18) return null;
  const other: Tee = tee === 1 ? 10 : 1;
  const turn = clockMinutes(time) + settings.crossoverMinutes;
  return (
    daySlots(settings, date).find(
      (s) =>
        s.tee === other &&
        clockMinutes(s.time) >= turn &&
        clockMinutes(s.time) < turn + settings.intervalMinutes,
    ) ?? null
  );
}

export type BlockKind = "competition" | "maintenance" | "members" | "closed" | "other";

export const BLOCK_KIND_NAME: Record<BlockKind, string> = {
  competition: "Competition",
  maintenance: "Course maintenance",
  members: "Members only",
  closed: "Closed",
  other: "Blocked",
};

/** Times nobody can book: a competition, maintenance, members only, or a closed day. */
export interface TeeBlockLike {
  id: string;
  date: string;
  /** Null for the whole day. */
  timeFrom: string | null;
  timeTo: string | null;
  /** Null for both tees. */
  tee: number | null;
  kind: BlockKind;
  note: string | null;
}

export function blockCovers(block: TeeBlockLike, date: string, slot: TeeSlot): boolean {
  if (block.date !== date) return false;
  if (block.tee !== null && block.tee !== slot.tee) return false;
  if (block.timeFrom && slot.time < block.timeFrom) return false;
  if (block.timeTo && slot.time > block.timeTo) return false;
  return true;
}

/** What the sheet needs from a booking. */
export interface TeeBookingLike {
  id: string;
  time: string;
  tee: number;
  holes: number;
  players: number;
  /**
   * "held" while a golfer pays online (Milestone 31): it takes its spots like a booking. Callers
   * leave out holds that have run out (see `liveOnSheet`).
   */
  status: "booked" | "cancelled" | "held" | "abandoned";
}

/** Whether a booking takes spots on the sheet now: booked, or held and still within its hold. */
export function liveOnSheet(
  b: { status: TeeBookingLike["status"]; holdExpiresAt?: Date | null },
  now: Date,
): boolean {
  if (b.status === "booked") return true;
  return b.status === "held" && Boolean(b.holdExpiresAt && b.holdExpiresAt > now);
}

export interface SlotState<B extends TeeBookingLike> {
  slot: TeeSlot;
  /** Groups starting here. */
  bookings: B[];
  /** 18-hole groups turning onto this tee here. */
  crossovers: B[];
  block: TeeBlockLike | null;
  used: number;
  free: number;
}

/**
 * The sheet for one day: each tee time with its groups, crossovers, block
 * and spots left, plus bookings that no longer fit the pattern (it changed
 * after they were made), so staff never lose sight of them.
 */
export function buildDaySheet<B extends TeeBookingLike>(
  settings: TeeSheetSettings,
  date: string,
  bookings: B[],
  blocks: TeeBlockLike[],
): { slots: SlotState<B>[]; offSheet: B[] } {
  const live = bookings.filter((b) => b.status === "booked" || b.status === "held");
  const slots = daySlots(settings, date).map((slot): SlotState<B> => ({
    slot,
    bookings: [],
    crossovers: [],
    block: blocks.find((b) => blockCovers(b, date, slot)) ?? null,
    used: 0,
    free: 0,
  }));
  const at = (time: string, tee: number) =>
    slots.find((s) => s.slot.time === time && s.slot.tee === tee);
  const offSheet: B[] = [];
  for (const b of live) {
    const start = at(b.time, b.tee);
    if (!start) {
      offSheet.push(b);
      continue;
    }
    start.bookings.push(b);
    const turn = crossoverSlot(settings, date, b.tee as Tee, b.time, b.holes);
    if (turn) at(turn.time, turn.tee)?.crossovers.push(b);
  }
  for (const s of slots) {
    s.used = [...s.bookings, ...s.crossovers].reduce((n, b) => n + b.players, 0);
    s.free = s.block ? 0 : Math.max(0, settings.playersPerTime - s.used);
  }
  return { slots, offSheet };
}

/** Why a booking can't go at a time, or null when it can. */
export function bookingProblem<B extends TeeBookingLike>(
  settings: TeeSheetSettings,
  date: string,
  want: { time: string; tee: number; holes: number; players: number },
  bookings: B[],
  blocks: TeeBlockLike[],
  /** A booking being moved doesn't count against itself. */
  ignoreId: string | null = null,
): string | null {
  if (!Number.isInteger(want.players) || want.players < 1) return "Choose how many are playing.";
  if (want.players > settings.playersPerTime)
    return `At most ${settings.playersPerTime} players per tee time.`;
  if (want.holes !== 9 && want.holes !== 18) return "Choose 9 or 18 holes.";
  const others = bookings.filter((b) => b.id !== ignoreId);
  const { slots } = buildDaySheet(settings, date, others, blocks);
  const start = slots.find((s) => s.slot.time === want.time && s.slot.tee === want.tee);
  if (!start) return "That time isn't on the tee sheet for that day.";
  if (start.slot.holes !== "either" && Number(start.slot.holes) !== want.holes)
    return `Only ${start.slot.holes} holes start at that time.`;
  if (start.block)
    return `That time is blocked (${BLOCK_KIND_NAME[start.block.kind]}${start.block.note ? `: ${start.block.note}` : ""}).`;
  if (start.free < want.players)
    return start.free === 0
      ? "That time is full."
      : `Only ${start.free} ${start.free === 1 ? "spot" : "spots"} left at that time.`;
  const turn = crossoverSlot(settings, date, want.tee as Tee, want.time, want.holes);
  if (turn) {
    const there = slots.find((s) => s.slot.time === turn.time && s.slot.tee === turn.tee)!;
    if (there.block)
      return `The crossover at ${turn.time} on the ${teeName(turn.tee)} is blocked (${BLOCK_KIND_NAME[there.block.kind]}).`;
    if (there.free < want.players)
      return `No room at the crossover: ${turn.time} on the ${teeName(turn.tee)} has ${there.free} ${there.free === 1 ? "spot" : "spots"} left.`;
  }
  return null;
}

export function teeName(tee: number): string {
  return tee === 10 ? "10th tee" : "1st tee";
}

/* Green fees on the sheet. */

/** What the sheet needs from a club price line (`club_rates`). */
export interface RateLike {
  category: string;
  courseName: string | null;
  holes: number | null;
  days: "any" | "weekday" | "weekend" | "public_holiday" | "school_holiday" | "custom";
  daysOfWeek: number[] | null;
  timeFrom: string | null;
  timeTo: string | null;
  player: string;
  priceCents: number;
  unit: string;
  validFrom: string | null;
  validTo: string | null;
}

const DAY_RULE_WEIGHT: Record<RateLike["days"], number> = {
  any: 0,
  weekday: 1,
  school_holiday: 2,
  custom: 3,
  weekend: 3,
  public_holiday: 4,
};

/** Who a green fee is for (Milestone 31). The club's "Member's guest" prices need a member, so they aren't offered online. */
export type PlayerType = "adult" | "senior" | "concession" | "junior" | "student";

export const PLAYER_TYPES: PlayerType[] = ["adult", "senior", "concession", "junior", "student"];

export const PLAYER_TYPE_NAME: Record<PlayerType, string> = {
  adult: "Adult",
  senior: "Senior",
  concession: "Concession",
  junior: "Junior",
  student: "Student",
};

export function isPlayerType(value: string): value is PlayerType {
  return (PLAYER_TYPES as string[]).includes(value);
}

/**
 * The green fee for one player at a tee time, from the club's price list, or null when no line
 * fits. Adults match "Adult" and "Anyone" lines; a concession only matches its own lines. The
 * most specific line wins: a public holiday price, then weekend (or picked days), then school
 * holidays, then midweek, then any day. A line with times (twilight) beats one without, and a
 * seasonal line beats an all-year one. Ties go to the lower price.
 */
export function greenFeeCents(
  rates: RateLike[],
  at: { date: string; time: string; holes: number; courseName: string },
  calendar: WaCalendar,
  player: PlayerType = "adult",
): number | null {
  const day = dayKind(at.date, calendar);
  const weekday = isoWeekday(at.date);
  const fits = (r: RateLike) => {
    if (r.category !== "green_fee" || r.unit !== "per_player") return false;
    if (player === "adult" ? r.player !== "adult" && r.player !== "any" : r.player !== player)
      return false;
    if (r.courseName && r.courseName !== at.courseName) return false;
    if (r.holes !== null && r.holes !== at.holes) return false;
    if (r.validFrom && at.date < r.validFrom) return false;
    if (r.validTo && at.date > r.validTo) return false;
    if (r.timeFrom && at.time < r.timeFrom.slice(0, 5)) return false;
    if (r.timeTo && at.time > r.timeTo.slice(0, 5)) return false;
    switch (r.days) {
      case "any":
        return true;
      case "weekday":
        return !day.weekend && !day.publicHoliday;
      case "weekend":
        return day.weekend;
      case "public_holiday":
        return Boolean(day.publicHoliday);
      case "school_holiday":
        return Boolean(day.schoolHoliday);
      case "custom":
        return (r.daysOfWeek ?? []).includes(weekday);
    }
  };
  const weight = (r: RateLike) =>
    DAY_RULE_WEIGHT[r.days] * 4 +
    (r.timeFrom || r.timeTo ? 2 : 0) +
    (r.validFrom || r.validTo ? 1 : 0) +
    (r.holes !== null ? 0.5 : 0);
  const best = rates
    .filter(fits)
    .sort((a, b) => weight(b) - weight(a) || a.priceCents - b.priceCents)[0];
  return best?.priceCents ?? null;
}

/**
 * What each kind of player pays at a tee time (Milestone 31): the adult fee first, then each
 * concession the club prices below it. Null when there's no adult fee, as golfers can't book
 * that time online ("Call the club to book").
 */
export function playerPrices(
  rates: RateLike[],
  at: { date: string; time: string; holes: number; courseName: string },
  calendar: WaCalendar,
): { player: PlayerType; cents: number }[] | null {
  const adult = greenFeeCents(rates, at, calendar, "adult");
  if (adult === null) return null;
  const prices: { player: PlayerType; cents: number }[] = [{ player: "adult", cents: adult }];
  for (const player of PLAYER_TYPES.slice(1)) {
    const cents = greenFeeCents(rates, at, calendar, player);
    // A concession dearer than the adult fee (say, twilight) isn't worth offering.
    if (cents !== null && cents < adult) prices.push({ player, cents });
  }
  return prices;
}

/** One kind of player on a booking: "2 × Adult at $45". */
export interface PriceLine {
  player: PlayerType;
  count: number;
  unitCents: number;
}

export function priceLinesTotal(lines: PriceLine[]): number {
  return lines.reduce((n, l) => n + l.count * l.unitCents, 0);
}

/** "2 adults, 1 senior". */
export function describePlayers(lines: PriceLine[]): string {
  return lines
    .filter((l) => l.count > 0)
    .map((l) => `${l.count} ${PLAYER_TYPE_NAME[l.player].toLowerCase()}${l.count === 1 ? "" : "s"}`)
    .join(", ");
}
