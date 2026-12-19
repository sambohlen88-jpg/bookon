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

/** To the golfer, once they've paid. */
export function teeBookedEmail(input: {
  booking: Booking;
  where: TeeWhere;
  manageLink: string;
  now: Date;
}): EmailMessage {
  const { booking, where } = input;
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
}): EmailMessage {
  const { booking, where } = input;
  return message({
    to: input.to,
    subject: `Online booking: ${teeWhen(booking.startTime)}, ${booking.players} ${booking.players === 1 ? "player" : "players"}`,
    greeting: "Hello,",
    paragraphs: [`A golfer booked and paid online for ${place(where)}. It's on your tee sheet.`],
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
