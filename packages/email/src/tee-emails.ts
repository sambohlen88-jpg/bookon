import {
  BOOKON_UID_SUFFIX,
  PLAYER_TYPE_NAME,
  describePlayers,
  formatAuPhone,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  googleCalendarEventLink,
  perthDate,
  type CalendarEvent,
  type PriceLine,
} from "@bookon/core";
import type { TeeBooking } from "@bookon/db";
import type { EmailMessage } from "./mailer";
import { detailMessage as message } from "./templates";

/** Emails about tee times golfers book and pay for on a club's own BookOn page (Milestone 31). */

type Booking = Pick<
  TeeBooking,
  | "id"
  | "startTime"
  | "holes"
  | "players"
  | "name"
  | "otherNames"
  | "email"
  | "phone"
  | "priceLines"
  | "paidCents"
  | "freeCancelUntil"
>;

export interface TeeWhere {
  clubName: string;
  courseName: string;
  /** The club's phone, for "call the club". */
  clubPhone: string | null;
}

/**
 * "Collier Park Golf Course" when the course carries the club's name, else "Sample Club, Lakes
 * course".
 */
export function teePlace(where: Pick<TeeWhere, "clubName" | "courseName">): string {
  const base = where.clubName.replace(/\s+golf club$/i, "").trim();
  return where.courseName.startsWith(base)
    ? where.courseName
    : `${where.clubName}, ${where.courseName}`;
}

const place = teePlace;

/** "Sat 9 Jan, 7:30 am". */
export function teeWhen(start: Date): string {
  return `${formatPerthDay(perthDate(start))}, ${formatPerthTime(start)}`;
}

function priceDetail(lines: PriceLine[]): string {
  return lines
    .filter((l) => l.count > 0)
    .map((l) => `${l.count} × ${PLAYER_TYPE_NAME[l.player]} ${formatPrice(l.unitCents)}`)
    .join(", ");
}

function cancelRule(booking: Booking, now: Date): string {
  if (!booking.freeCancelUntil || booking.freeCancelUntil <= now)
    return "The free cancellation time has passed. To change or cancel, contact the club.";
  return `Cancel for a full refund until ${teeWhen(booking.freeCancelUntil)}, from the link below. After that, contact the club.`;
}

/** The booking as a calendar event, for the email's links and the .ics download. */
export function teeCalendarEvent(
  booking: Booking,
  where: TeeWhere,
  manageLink: string,
): CalendarEvent {
  const minutes = booking.holes === 9 ? 135 : 270;
  return {
    uid: `tee-${booking.id}${BOOKON_UID_SUFFIX}`,
    start: booking.startTime,
    end: new Date(booking.startTime.getTime() + minutes * 60_000),
    summary: `Golf at ${place(where)}`,
    description: `${booking.holes} holes, ${booking.players} ${booking.players === 1 ? "player" : "players"}. Your booking: ${manageLink}`,
    location: place(where),
    url: manageLink,
    status: "CONFIRMED",
  };
}

function contactLine(where: TeeWhere): string | null {
  return where.clubPhone
    ? `Questions? Call ${where.clubName} on ${formatAuPhone(where.clubPhone)}.`
    : null;
}

/** Milestone 32: a booking that isn't fully paid yet. */
export interface TeeSplit {
  owingCents: number;
  payBy: Date;
  /** The partners' link to pay their share. */
  shareLink: string;
}

/** To the golfer, once they've paid (in full, or their part of a split booking). */
export function teeBookedEmail(input: {
  booking: Booking;
  where: TeeWhere;
  manageLink: string;
  now: Date;
  split?: TeeSplit | null;
}): EmailMessage {
  const { booking, where, split } = input;
  if (split)
    return message({
      to: booking.email!,
      subject: `Reserved: ${place(where)}, ${teeWhen(booking.startTime)}`,
      greeting: `Hi ${booking.name},`,
      paragraphs: [
        `Your tee time at ${place(where)} is reserved. Send your playing partners the link below so they can pay their share.`,
        `${formatPrice(split.owingCents)} is still to pay. If it isn't paid by ${teeWhen(split.payBy)}, we'll charge the rest to your card, as you agreed when you paid.`,
      ],
      details: [
        ["When", teeWhen(booking.startTime)],
        ["Where", place(where)],
        ["Holes", String(booking.holes)],
        ["Players", describePlayers(booking.priceLines ?? [])],
        ["Green fees", priceDetail(booking.priceLines ?? [])],
        ["You paid", formatPrice(booking.paidCents)],
        ["Still to pay", formatPrice(split.owingCents)],
      ],
      link: { href: split.shareLink, label: "Link for your playing partners" },
      links: [{ href: input.manageLink, label: "See or cancel your booking" }],
      after: [
        cancelRule(booking, input.now),
        contactLine(where),
        `Everyone pays ${where.clubName} directly. BookOn doesn't add a fee to bookings on the club's own page.`,
      ],
    });
  return message({
    to: booking.email!,
    subject: `You're booked: ${place(where)}, ${teeWhen(booking.startTime)}`,
    greeting: `Hi ${booking.name},`,
    paragraphs: [`You're booked in at ${place(where)}. See you on the tee.`],
    details: [
      ["When", teeWhen(booking.startTime)],
      ["Where", place(where)],
      ["Holes", String(booking.holes)],
      ["Players", describePlayers(booking.priceLines ?? [])],
      ["With", booking.otherNames],
      ["Green fees", priceDetail(booking.priceLines ?? [])],
      ["Paid", formatPrice(booking.paidCents)],
    ],
    link: { href: input.manageLink, label: "See or cancel your booking" },
    links: [
      { href: `${input.manageLink}/calendar.ics`, label: "Add to Apple or Outlook calendar" },
      {
        href: googleCalendarEventLink(teeCalendarEvent(booking, where, input.manageLink)),
        label: "Add to Google Calendar",
      },
    ],
    after: [
      cancelRule(booking, input.now),
      "Please arrive 15 minutes early and check in at the pro shop.",
      contactLine(where),
      `You paid ${where.clubName} directly. BookOn doesn't add a fee to bookings on the club's own page.`,
    ],
  });
}

/** To the club, for each online booking (if it wants them). */
export function teeBookedClubEmail(input: {
  to: string;
  booking: Booking;
  where: TeeWhere;
  sheetLink: string;
  /** Milestone 32: what's still to pay on a reserved booking. */
  owingCents?: number;
}): EmailMessage {
  const { booking, where } = input;
  const owing = input.owingCents ?? 0;
  return message({
    to: input.to,
    subject: `Online booking: ${teeWhen(booking.startTime)}, ${booking.players} ${booking.players === 1 ? "player" : "players"}`,
    greeting: "Hello,",
    paragraphs: [
      owing > 0
        ? `A golfer booked online for ${place(where)} and is splitting the green fees with their group. It's on your tee sheet as reserved, with ${formatPrice(owing)} still to pay. Whatever isn't paid by your free cancellation time goes on their card.`
        : `A golfer booked and paid online for ${place(where)}. It's on your tee sheet.`,
    ],
    details: [
      ["When", teeWhen(booking.startTime)],
      ["Name", booking.name],
      ["With", booking.otherNames],
      ["Players", describePlayers(booking.priceLines ?? [])],
      ["Holes", String(booking.holes)],
      ["Phone", booking.phone ? formatAuPhone(booking.phone) : null],
      ["Email", booking.email],
      ["Paid", formatPrice(booking.paidCents)],
    ],
    link: { href: input.sheetLink, label: "Open the tee sheet" },
    after: ["You can turn these emails off in Online booking settings."],
  });
}

/** To the golfer, when their booking is cancelled (by them or the club). */
export function teeCancelledEmail(input: {
  booking: Booking;
  where: TeeWhere;
  by: "golfer" | "club";
  refundCents: number;
}): EmailMessage {
  const { booking, where } = input;
  const refund =
    input.refundCents > 0
      ? `We've refunded ${formatPrice(input.refundCents)} to your card. It usually shows within 5 to 10 business days.`
      : "There's no refund on this booking. If you think there should be, contact the club.";
  return message({
    to: booking.email!,
    subject: `Booking cancelled: ${place(where)}, ${teeWhen(booking.startTime)}`,
    greeting: `Hi ${booking.name},`,
    paragraphs: [
      input.by === "golfer"
        ? `You've cancelled your tee time at ${place(where)} on ${teeWhen(booking.startTime)}.`
        : `${where.clubName} has cancelled your tee time on ${teeWhen(booking.startTime)}.`,
      refund,
    ],
    after: [contactLine(where)],
  });
}

/** To the club, when a golfer cancels online. */
export function teeCancelledClubEmail(input: {
  to: string;
  booking: Booking;
  where: TeeWhere;
  refundCents: number;
  sheetLink: string;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: input.to,
    subject: `Cancelled online: ${teeWhen(booking.startTime)}, ${booking.name}`,
    greeting: "Hello,",
    paragraphs: [
      `${booking.name} cancelled their online booking for ${teeWhen(booking.startTime)} at ${place(where)}. The spots are free again.`,
      input.refundCents > 0
        ? `They were refunded ${formatPrice(input.refundCents)} in full, as it was inside your free cancellation time.`
        : null,
    ],
    link: { href: input.sheetLink, label: "Open the tee sheet" },
  });
}

/** To the golfer, when the club gives back part of what they paid. */
export function teeRefundEmail(input: {
  booking: Booking;
  where: TeeWhere;
  amountCents: number;
  reason: string;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: booking.email!,
    subject: `Refund from ${where.clubName}: ${formatPrice(input.amountCents)}`,
    greeting: `Hi ${booking.name},`,
    paragraphs: [
      `${where.clubName} has refunded ${formatPrice(input.amountCents)} for your tee time on ${teeWhen(booking.startTime)}. It usually shows on your card within 5 to 10 business days.`,
    ],
    details: [["Reason", input.reason]],
    after: [contactLine(where)],
  });
}

/** To the golfer, when they paid after their time had been let go and someone else took it. */
export function teeLatePaymentEmail(input: {
  booking: Booking;
  where: TeeWhere;
  bookAgainLink: string;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: booking.email!,
    subject: `We couldn't book ${teeWhen(booking.startTime)}: you've been refunded`,
    greeting: `Hi ${booking.name},`,
    paragraphs: [
      `Your payment came through after we'd let your tee time at ${place(where)} go, and it's been taken since. We've refunded ${formatPrice(booking.paidCents)} in full. Sorry about that.`,
    ],
    link: { href: input.bookAgainLink, label: "Find another time" },
  });
}

/* Splitting the green fees (Milestone 32). */

/** To each playing partner the booker named: pay your share. */
export function teeShareInviteEmail(input: {
  to: string;
  booking: Booking;
  where: TeeWhere;
  split: TeeSplit;
}): EmailMessage {
  const { booking, where, split } = input;
  return message({
    to: input.to,
    subject: `${booking.name} booked golf: pay your share by ${teeWhen(split.payBy)}`,
    greeting: "Hi,",
    paragraphs: [
      `${booking.name} has booked a tee time at ${place(where)} for ${teeWhen(booking.startTime)} and asked you to pay your share of the green fees.`,
      `${formatPrice(split.owingCents)} is still to pay for the group. Pay by ${teeWhen(split.payBy)}.`,
    ],
    details: [
      ["When", teeWhen(booking.startTime)],
      ["Where", place(where)],
      ["Holes", String(booking.holes)],
      ["Green fees", priceDetail(booking.priceLines ?? [])],
    ],
    link: { href: split.shareLink, label: "Pay your share" },
    after: [
      `You pay ${where.clubName} directly, by card, Apple Pay or Google Pay.`,
      "You got this email because the person who booked gave us your address. We won't email you about anything else.",
    ],
  });
}

/** A receipt for a playing partner's payment. */
export function teeSharePaidEmail(input: {
  to: string;
  name: string;
  booking: Booking;
  where: TeeWhere;
  amountCents: number;
  refundedCents: number;
  owingCents: number;
}): EmailMessage {
  const { booking, where } = input;
  const kept = input.amountCents - input.refundedCents;
  return message({
    to: input.to,
    subject: `Paid: ${formatPrice(kept)} towards golf at ${place(where)}`,
    greeting: `Hi ${input.name},`,
    paragraphs: [
      kept > 0
        ? `Thanks, you've paid ${formatPrice(kept)} towards ${booking.name}'s tee time at ${place(where)} on ${teeWhen(booking.startTime)}.`
        : `The tee time at ${place(where)} on ${teeWhen(booking.startTime)} didn't need your payment.`,
      input.refundedCents > 0
        ? `It was already paid, so we've given back ${formatPrice(input.refundedCents)}. It usually shows on your card within 5 to 10 business days.`
        : null,
      input.owingCents > 0
        ? `${formatPrice(input.owingCents)} is still to pay for the group.`
        : "The booking is now fully paid. See you on the tee.",
    ],
    after: [contactLine(where)],
  });
}

/** The day before the deadline, to the booker and the partners they named. */
export function teeSplitReminderEmail(input: {
  to: string;
  booker: boolean;
  booking: Booking;
  where: TeeWhere;
  split: TeeSplit;
}): EmailMessage {
  const { booking, where, split } = input;
  return message({
    to: input.to,
    subject: `${formatPrice(split.owingCents)} to pay by ${teeWhen(split.payBy)}: golf at ${place(where)}`,
    greeting: input.booker ? `Hi ${booking.name},` : "Hi,",
    paragraphs: [
      `${formatPrice(split.owingCents)} is still to pay for the tee time at ${place(where)} on ${teeWhen(booking.startTime)}.`,
      input.booker
        ? `If it isn't paid by ${teeWhen(split.payBy)}, we'll charge the rest to your card. Nudge your playing partners with the link below.`
        : `Please pay your share by ${teeWhen(split.payBy)}. After that, ${booking.name}'s card is charged for what's left.`,
    ],
    link: {
      href: split.shareLink,
      label: input.booker ? "Link for your playing partners" : "Pay your share",
    },
    after: [contactLine(where)],
  });
}

/** To the booker, once a split booking is fully paid. */
export function teeConfirmedEmail(input: {
  booking: Booking;
  where: TeeWhere;
  manageLink: string;
  /** What went on their saved card, if anything. */
  chargedCents: number;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: booking.email!,
    subject: `Confirmed: ${place(where)}, ${teeWhen(booking.startTime)}`,
    greeting: `Hi ${booking.name},`,
    paragraphs: [
      input.chargedCents > 0
        ? `We've charged the rest, ${formatPrice(input.chargedCents)}, to your card, so your tee time at ${place(where)} on ${teeWhen(booking.startTime)} is confirmed.`
        : `Everyone's paid, so your tee time at ${place(where)} on ${teeWhen(booking.startTime)} is confirmed.`,
      "We've removed your saved card from this booking.",
    ],
    link: { href: input.manageLink, label: "See your booking" },
    links: [
      { href: `${input.manageLink}/calendar.ics`, label: "Add to Apple or Outlook calendar" },
      {
        href: googleCalendarEventLink(teeCalendarEvent(booking, where, input.manageLink)),
        label: "Add to Google Calendar",
      },
    ],
    after: ["Please arrive 15 minutes early and check in at the pro shop.", contactLine(where)],
  });
}

/** To the booker, when their card is declined at the deadline. */
export function teeCardDeclinedEmail(input: {
  booking: Booking;
  where: TeeWhere;
  payLink: string;
  owingCents: number;
  payBy: Date;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: booking.email!,
    subject: `Action needed: ${formatPrice(input.owingCents)} to pay for golf at ${place(where)}`,
    greeting: `Hi ${booking.name},`,
    paragraphs: [
      `We tried to charge the rest of the green fees, ${formatPrice(input.owingCents)}, to your card for ${teeWhen(booking.startTime)} at ${place(where)}, but it was declined.`,
      `Please pay by ${teeWhen(input.payBy)} to keep the booking. If it isn't paid by then, we'll cancel it and refund everyone who's paid.`,
    ],
    link: { href: input.payLink, label: `Pay ${formatPrice(input.owingCents)}` },
    after: [contactLine(where)],
  });
}

/** To the club, when a booker's card is declined at the deadline. */
export function teeCardDeclinedClubEmail(input: {
  to: string;
  booking: Booking;
  where: TeeWhere;
  owingCents: number;
  payBy: Date;
  sheetLink: string;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: input.to,
    subject: `Card declined: ${formatPrice(input.owingCents)} owing, ${teeWhen(booking.startTime)}`,
    greeting: "Hello,",
    paragraphs: [
      `${booking.name}'s card was declined for the ${formatPrice(input.owingCents)} still owing on their booking at ${place(where)}, ${teeWhen(booking.startTime)}.`,
      `They have until ${teeWhen(input.payBy)} to pay. If they don't, BookOn cancels the booking and refunds everyone who paid. You can also tick "Paid at the counter" if they pay you.`,
    ],
    link: { href: input.sheetLink, label: "Open the tee sheet" },
  });
}

/** To the booker or a partner when a booking is cancelled and their payment given back. */
export function teePayerRefundedEmail(input: {
  to: string;
  name: string;
  booking: Booking;
  where: TeeWhere;
  refundCents: number;
  why: "unpaid" | "cancelled";
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: input.to,
    subject: `Booking cancelled: ${place(where)}, ${teeWhen(booking.startTime)}`,
    greeting: `Hi ${input.name},`,
    paragraphs: [
      input.why === "unpaid"
        ? `The tee time at ${place(where)} on ${teeWhen(booking.startTime)} wasn't fully paid in time, so it's been cancelled.`
        : `${booking.name} has cancelled the tee time at ${place(where)} on ${teeWhen(booking.startTime)}.`,
      input.refundCents > 0
        ? `We've refunded your ${formatPrice(input.refundCents)}. It usually shows on your card within 5 to 10 business days.`
        : null,
    ],
    after: [contactLine(where)],
  });
}

/** To the club, when an unpaid split booking is cancelled at the deadline. */
export function teeUnpaidCancelledClubEmail(input: {
  to: string;
  booking: Booking;
  where: TeeWhere;
  refundCents: number;
  sheetLink: string;
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: input.to,
    subject: `Cancelled, not paid: ${teeWhen(booking.startTime)}, ${booking.name}`,
    greeting: "Hello,",
    paragraphs: [
      `${booking.name}'s booking for ${teeWhen(booking.startTime)} at ${place(where)} wasn't fully paid after their card was declined, so BookOn cancelled it. The spots are free again.`,
      input.refundCents > 0
        ? `Everyone who paid has been refunded, ${formatPrice(input.refundCents)} in all.`
        : null,
    ],
    link: { href: input.sheetLink, label: "Open the tee sheet" },
  });
}
