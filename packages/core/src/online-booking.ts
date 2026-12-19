/**
 * Golfers booking a club's tee times online (Milestone 31): which days and times they can book,
 * and how long they can cancel for a full refund. Plain logic on Perth dates.
 */
import {
  bookingProblem,
  buildDaySheet,
  type TeeBlockLike,
  type TeeBookingLike,
  type TeeSheetSettings,
  type TeeSlot,
} from "./tee-sheet";
import { addPerthDays, perthDate, perthToUtc } from "./time";

/** Golfers can't book a time starting sooner than this; they call the club. */
export const ONLINE_CUTOFF_MINUTES = 15;

/** Free cancellation: hours before the tee time a golfer can cancel for a full refund. */
export const FREE_CANCEL_HOURS = { default: 24, min: 0, max: 72 } as const;

/** Most players in one online booking (the sheet's players per time may be lower). */
export const ONLINE_MAX_PLAYERS = 4;

/** The days golfers can book online: today and the next `openDaysAhead - 1` days. */
export function onlineDates(openDaysAhead: number, now: Date): string[] {
  const today = perthDate(now);
  return Array.from({ length: Math.max(1, openDaysAhead) }, (_, i) => addPerthDays(today, i));
}

/** Whether a tee time is far enough ahead to book online. */
export function bookableOnline(date: string, time: string, now: Date): boolean {
  return perthToUtc(date, time).getTime() - now.getTime() >= ONLINE_CUTOFF_MINUTES * 60_000;
}

/** Until when a booking can be cancelled for a full refund, under the club's rule when it was made. */
export function freeCancelUntil(startTime: Date, hours: number): Date {
  return new Date(startTime.getTime() - hours * 60 * 60 * 1000);
}

export function checkFreeCancelHours(input: number): number | null {
  return Number.isInteger(input) && input >= FREE_CANCEL_HOURS.min && input <= FREE_CANCEL_HOURS.max
    ? input
    : null;
}

/**
 * The tee times a group can book online on a date: far enough ahead, not blocked, with room for
 * everyone (at the crossover too), and starting the holes they want. Bookings passed in are the
 * live ones (booked, or held and still within the hold).
 */
export function openOnlineTimes<B extends TeeBookingLike>(
  settings: TeeSheetSettings,
  date: string,
  bookings: B[],
  blocks: TeeBlockLike[],
  want: { players: number; holes: number },
  now: Date,
): { slot: TeeSlot; free: number }[] {
  const { slots } = buildDaySheet(settings, date, bookings, blocks);
  return slots
    .filter((s) => bookableOnline(date, s.slot.time, now))
    .filter(
      (s) =>
        bookingProblem(
          settings,
          date,
          { time: s.slot.time, tee: s.slot.tee, holes: want.holes, players: want.players },
          bookings,
          blocks,
        ) === null,
    )
    .map((s) => ({ slot: s.slot, free: s.free }));
}
