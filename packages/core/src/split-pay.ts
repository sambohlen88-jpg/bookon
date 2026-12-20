/**
 * Splitting a tee booking's green fees (Milestone 32). The booker always pays something by card
 * and the card is kept for this booking. Playing partners pay their share by link before the
 * club's free cancellation time; whatever is left then goes on the booker's card. Plain logic,
 * safe for the browser.
 */
import { formatPrice } from "./money";
import type { PriceLine } from "./tee-sheet";
import { formatPerthDay, formatPerthTime, perthDate } from "./time";

/** How the booker pays: everything, their own green fee, or an amount they choose. */
export type PayChoice = "full" | "share" | "custom";

export const PAY_CHOICES: { value: PayChoice; label: string }[] = [
  { value: "full", label: "Pay in full" },
  { value: "share", label: "Pay my share" },
  { value: "custom", label: "Pay a custom amount" },
];

export function isPayChoice(value: unknown): value is PayChoice {
  return value === "full" || value === "share" || value === "custom";
}

/** The smallest card payment: $1. */
export const MIN_PAYMENT_CENTS = 100;

/** Splitting needs the deadline at least this far off, so partners have time to pay. */
export const SPLIT_MIN_LEAD_HOURS = 2;

/** The reminder goes out this long before the deadline. */
export const SPLIT_REMINDER_HOURS = 24;

/** When the card is declined at the deadline, the booker has this long to pay the rest. */
export const DECLINED_PAY_HOURS = 12;

/**
 * Whether a group can split the green fees: more than one player, and the deadline (the club's
 * free cancellation time) far enough off. Bookings made inside it are paid in full.
 */
export function canSplit(players: number, deadline: Date, now: Date): boolean {
  return players > 1 && deadline.getTime() - now.getTime() >= SPLIT_MIN_LEAD_HOURS * 3_600_000;
}

/** Turn "12.50" or "$12.50" into cents, or null. */
export function parseAmountCents(text: string): number | null {
  const clean = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/**
 * What the booker pays now. "share" is their own green fee (the first player's). A custom amount
 * is $1 up to the total; the total itself counts as paying in full.
 */
export function bookerPayment(
  choice: PayChoice,
  input: { totalCents: number; bookerShareCents: number; customCents: number | null },
): { cents: number } | { problem: string } {
  const { totalCents } = input;
  if (choice === "full") return { cents: totalCents };
  if (choice === "share") return { cents: Math.min(input.bookerShareCents, totalCents) };
  const cents = input.customCents;
  if (cents === null || !Number.isInteger(cents))
    return { problem: "Enter how much you'd like to pay, like 20 or 20.50." };
  if (cents < MIN_PAYMENT_CENTS) return { problem: "Pay at least $1." };
  if (cents > totalCents) return { problem: `The most you can pay is ${formatPrice(totalCents)}.` };
  return { cents };
}

/**
 * What a playing partner pays: one or more shares (each player's green fee, by kind of player),
 * the rest, or an amount they choose. Never more than what's owing.
 */
export function partnerPayment(
  input:
    | { kind: "rest" }
    | { kind: "shares"; player: string; count: number }
    | { kind: "custom"; cents: number | null },
  booking: { lines: PriceLine[]; owingCents: number },
): { cents: number } | { problem: string } {
  const { owingCents } = booking;
  if (owingCents <= 0) return { problem: "This booking is already paid." };
  if (input.kind === "rest") return { cents: owingCents };
  if (input.kind === "shares") {
    const line = booking.lines.find((l) => l.player === input.player);
    if (!line || !Number.isInteger(input.count) || input.count < 1 || input.count > line.count)
      return { problem: "Choose how many shares you're paying for." };
    return { cents: Math.min(owingCents, line.unitCents * input.count) };
  }
  const cents = input.cents;
  if (cents === null || !Number.isInteger(cents))
    return { problem: "Enter how much you'd like to pay, like 20 or 20.50." };
  if (cents < Math.min(MIN_PAYMENT_CENTS, owingCents)) return { problem: "Pay at least $1." };
  if (cents > owingCents)
    return { problem: `There's only ${formatPrice(owingCents)} left to pay.` };
  return { cents };
}

/** "Fri 2 Jan, 7:30 am": the deadline, in Perth time. */
export function deadlineText(deadline: Date): string {
  return `${formatPerthDay(perthDate(deadline))}, ${formatPerthTime(deadline)}`;
}

/**
 * The words above the Pay button and on Stripe's page, agreeing to the later charge. The lawyer
 * review on the launch checklist covers this wording.
 */
export function laterChargeNote(deadline: Date, restCents: number): string {
  return `If your playing partners haven't paid by ${deadlineText(deadline)}, we'll charge the rest (${formatPrice(restCents)}) to this card.`;
}
