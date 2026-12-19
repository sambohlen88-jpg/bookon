import {
  ONLINE_MAX_PLAYERS,
  bookableOnline,
  formatPrice,
  isPlayerType,
  normaliseAuPhone,
  onlineDates,
  playerPrices,
  priceLinesTotal,
  type PriceLine,
} from "@bookon/core";
import {
  cancelPaidTeeBooking,
  clubById,
  holdTeeBooking,
  listClubRates,
  listClubMembers,
  markTeeBookingAbandoned,
  markTeeBookingPaid,
  recordRefundedLatePayment,
  recordTeeRefund,
  refundableCents,
  reviveTeeBooking,
  setTeeCheckout,
  staleTeeHolds,
  teeBookingById,
  teeBookingTotal,
  teeSheetCourses,
  waCalendar,
  type Club,
  type TeeBooking,
} from "@bookon/db";
import {
  teeBookedClubEmail,
  teeBookedEmail,
  teeCancelledClubEmail,
  teeCancelledEmail,
  teeLatePaymentEmail,
  teeRefundEmail,
  teeWhen,
  type EmailMessage,
  type TeeWhere,
} from "@bookon/email";
import { BookingProblem, type PaymentContext } from "./context";
import { usableAccount } from "./provider";

/**
 * Tee times golfers book and pay for on the club's own BookOn page (Milestone 31). Green fees go
 * to the club's own Stripe account with no BookOn fee (owner, 19 December 2026). Money moves
 * first, then the booking, and each step only moves a booking from the state it expects.
 */

export function teeManageLink(site: string, booking: Pick<TeeBooking, "manageToken">): string {
  return `${site}/booking/${booking.manageToken}`;
}

export function clubBookLink(site: string, club: Pick<Club, "slug">): string {
  return `${site}/book/${club.slug}`;
}

function sheetLink(site: string, booking: Pick<TeeBooking, "clubId" | "courseId" | "playDate">) {
  return `${site}/club/${booking.clubId}/tee-sheet?course=${booking.courseId}&date=${booking.playDate}`;
}

async function send(ctx: PaymentContext, message: EmailMessage): Promise<void> {
  try {
    await ctx.mailer.send(message);
  } catch (error) {
    console.error(`[tee] could not email ${message.to}: ${message.subject}`, error);
  }
}

/** Where the club hears about online bookings: its contact email, or else its owners. */
async function clubInbox(ctx: PaymentContext, club: Club): Promise<string[]> {
  if (!club.emailOnlineBookings) return [];
  if (club.contactEmail) return [club.contactEmail];
  return (await listClubMembers(ctx.db, club.id))
    .filter((m) => m.role === "owner")
    .map((m) => m.email);
}

/** The club's phone from its details, if it's an Australian number. */
export function clubPhone(club: Club): string | null {
  const details = (club.profile as { club?: { phone?: string } }).club;
  return details?.phone ? normaliseAuPhone(details.phone) : null;
}

async function bookingWhere(ctx: PaymentContext, booking: TeeBooking) {
  const club = await clubById(ctx.db, booking.clubId);
  if (!club) throw new Error(`Club ${booking.clubId} is missing`);
  const course = (await teeSheetCourses(ctx.db, club.id)).find((c) => c.id === booking.courseId);
  const where: TeeWhere = {
    clubName: club.name,
    courseName: course?.name ?? club.name,
    clubPhone: clubPhone(club),
  };
  return { club, where };
}

/* Taking bookings */

/** Whether golfers can book this club's tee times online right now. */
export function clubTakesTeeBookings(ctx: Pick<PaymentContext, "payments">, club: Club): boolean {
  return (
    club.onlineBooking && club.paymentsReady && usableAccount(ctx.payments, club.paymentAccountId)
  );
}

export interface TeeBookingRequest {
  club: Club;
  courseId: string;
  date: string;
  time: string;
  tee: number;
  holes: number;
  /** How many of each kind of player, e.g. { adult: 2, senior: 1 }. */
  players: Record<string, number>;
  name: string;
  otherNames?: string | null;
  phone: string;
  email: string;
  userId?: string | null;
}

/**
 * Work out the price from the club's price list (never from the page), hold the spots, and open
 * the checkout. Returns where to send the golfer.
 */
export async function startTeeCheckout(ctx: PaymentContext, request: TeeBookingRequest) {
  const { club } = request;
  if (!clubTakesTeeBookings(ctx, club))
    throw new BookingProblem("This club isn't taking bookings online right now. Call the club.");
  const course = (await teeSheetCourses(ctx.db, club.id)).find((c) => c.id === request.courseId);
  if (!course?.sheet) throw new BookingProblem("That course isn't taking bookings online.");
  if (!onlineDates(course.sheet.settings.openDaysAhead, ctx.now).includes(request.date))
    throw new BookingProblem("That day isn't open for online booking.");
  if (!bookableOnline(request.date, request.time, ctx.now))
    throw new BookingProblem("That time is too soon to book online. Call the club.");

  const prices = playerPrices(
    await listClubRates(ctx.db, club.id),
    { date: request.date, time: request.time, holes: request.holes, courseName: course.name },
    await waCalendar(ctx.db),
  );
  if (!prices) throw new BookingProblem("That time can't be booked online. Call the club to book.");
  const lines: PriceLine[] = [];
  for (const [player, count] of Object.entries(request.players)) {
    if (!Number.isInteger(count) || count < 0) throw new BookingProblem("Check the players.");
    if (count === 0) continue;
    const price = isPlayerType(player) ? prices.find((p) => p.player === player) : undefined;
    if (!price) throw new BookingProblem("That kind of player can't be booked at this time.");
    lines.push({ player: price.player, count, unitCents: price.cents });
  }
  const players = lines.reduce((n, l) => n + l.count, 0);
  if (players < 1) throw new BookingProblem("Choose how many are playing.");
  if (players > ONLINE_MAX_PLAYERS)
    throw new BookingProblem(`Book up to ${ONLINE_MAX_PLAYERS} players online.`);
  const total = priceLinesTotal(lines);
  if (total <= 0) throw new BookingProblem("That time can't be booked online. Call the club.");

  const held = await holdTeeBooking(
    ctx.db,
    {
      clubId: club.id,
      courseId: course.id,
      date: request.date,
      time: request.time,
      tee: request.tee,
      holes: request.holes,
      priceLines: lines,
      name: request.name,
      otherNames: request.otherNames,
      phone: request.phone,
      email: request.email,
      userId: request.userId,
      provider: ctx.payments.kind,
      freeCancelHours: club.freeCancelHours,
    },
    ctx.now,
  );
  if ("problem" in held) throw new BookingProblem(held.problem);
  const { booking } = held;
  try {
    const checkout = await ctx.payments.createCheckout({
      bookingId: booking.id,
      description: `Green fees at ${course.name}, ${teeWhen(booking.startTime)}, ${booking.holes} holes (${players} ${players === 1 ? "player" : "players"})`,
      priceCents: total,
      // No BookOn fee on bookings through the club's own page.
      feeCents: 0,
      accountId: club.paymentAccountId!,
      email: booking.email!,
      successUrl: `${teeManageLink(ctx.site, booking)}?paid=1`,
      cancelUrl: `${clubBookLink(ctx.site, club)}?left=${booking.manageToken}`,
      expiresAt: booking.holdExpiresAt!,
      capture: "automatic",
    });
    await setTeeCheckout(ctx.db, booking.id, checkout.id);
    return checkout.url;
  } catch (error) {
    await markTeeBookingAbandoned(ctx.db, booking.id, ctx.now);
    throw error;
  }
}

/**
 * The golfer has paid: the booking goes on the sheet and both sides hear about it. Safe to call
 * more than once. If the hold had already been let go, it goes back on if there's room, or the
 * money goes back if not.
 */
export async function teeBookingPaid(
  ctx: PaymentContext,
  bookingId: string,
  paymentId: string,
): Promise<TeeBooking | null> {
  const current = await teeBookingById(ctx.db, bookingId);
  if (!current) return null;
  const total = teeBookingTotal(current);
  let booking = await markTeeBookingPaid(ctx.db, bookingId, paymentId, total, ctx.now);
  if (!booking && current.status === "abandoned" && current.paidCents === 0) {
    booking = await reviveTeeBooking(ctx.db, bookingId, paymentId, total, ctx.now);
    if (!booking) {
      await ctx.payments.refund(paymentId, { amountCents: total, key: `tee-late-${bookingId}` });
      await recordRefundedLatePayment(ctx.db, current, paymentId, total, ctx.now);
      const { club, where } = await bookingWhere(ctx, current);
      await send(
        ctx,
        teeLatePaymentEmail({
          booking: { ...current, paidCents: total },
          where,
          bookAgainLink: clubBookLink(ctx.site, club),
        }),
      );
      return null;
    }
  }
  if (!booking) return null;
  const { club, where } = await bookingWhere(ctx, booking);
  await send(
    ctx,
    teeBookedEmail({ booking, where, manageLink: teeManageLink(ctx.site, booking), now: ctx.now }),
  );
  for (const to of await clubInbox(ctx, club))
    await send(
      ctx,
      teeBookedClubEmail({ to, booking, where, sheetLink: sheetLink(ctx.site, booking) }),
    );
  return booking;
}

/** Back from the checkout page: check it was paid, in case the webhook is late. */
export async function checkTeeCheckout(ctx: PaymentContext, booking: TeeBooking) {
  if (booking.status !== "held" || !booking.checkoutId) return booking;
  if (booking.provider !== ctx.payments.kind) return booking;
  const state = await ctx.payments.checkout(booking.checkoutId);
  if (state.status === "complete" && state.paymentId)
    return (await teeBookingPaid(ctx, booking.id, state.paymentId)) ?? booking;
  return booking;
}

/** The golfer came back without paying: free the spots now. */
export async function abandonTeeCheckout(ctx: PaymentContext, booking: TeeBooking) {
  if (booking.status !== "held") return;
  if (booking.checkoutId && booking.provider === ctx.payments.kind) {
    const state = await ctx.payments.checkout(booking.checkoutId);
    if (state.status === "complete" && state.paymentId) {
      await teeBookingPaid(ctx, booking.id, state.paymentId);
      return;
    }
    if (state.status === "open") await ctx.payments.expireCheckout(booking.checkoutId);
  }
  await markTeeBookingAbandoned(ctx.db, booking.id, ctx.now);
}

/* Cancelling and refunds */

/** Whether the golfer can still cancel for a full refund. */
export function freeToCancel(booking: TeeBooking, now: Date): boolean {
  return (
    booking.status === "booked" &&
    booking.source === "online" &&
    booking.freeCancelUntil !== null &&
    booking.freeCancelUntil > now &&
    booking.startTime > now
  );
}

/** Give money back, then record it. The key makes a repeated click the same refund, not a second one. */
async function refund(ctx: PaymentContext, booking: TeeBooking, amountCents: number) {
  if (amountCents <= 0) return;
  if (!booking.paymentId) throw new BookingProblem("There's no online payment on this booking.");
  if (booking.provider !== ctx.payments.kind)
    throw new BookingProblem("This booking was paid another way. Refund it from Stripe.");
  await ctx.payments.refund(booking.paymentId, {
    amountCents,
    key: `tee-refund-${booking.id}-${booking.refundCents}-${amountCents}`,
  });
}

/** The golfer cancels inside the free window: a full refund, and the spots free up. */
export async function cancelTeeBookingByGolfer(ctx: PaymentContext, booking: TeeBooking) {
  if (!freeToCancel(booking, ctx.now))
    throw new BookingProblem(
      "The free cancellation time has passed. Contact the club to change or cancel.",
    );
  const amount = refundableCents(booking);
  await refund(ctx, booking, amount);
  const cancelled = await recordTeeRefund(
    ctx.db,
    booking,
    {
      amountCents: amount,
      reason: "Cancelled by the golfer in the free cancellation time",
      by: "golfer",
      cancel: true,
      expectRefunded: booking.refundCents,
    },
    ctx.now,
  );
  if (!cancelled) return null;
  const { club, where } = await bookingWhere(ctx, cancelled);
  await send(
    ctx,
    teeCancelledEmail({ booking: cancelled, where, by: "golfer", refundCents: amount }),
  );
  for (const to of await clubInbox(ctx, club))
    await send(
      ctx,
      teeCancelledClubEmail({
        to,
        booking: cancelled,
        where,
        refundCents: amount,
        sheetLink: sheetLink(ctx.site, cancelled),
      }),
    );
  return cancelled;
}

/** The club cancels a paid online booking, giving back everything not yet refunded, or nothing. */
export async function cancelTeeBookingByClub(
  ctx: PaymentContext,
  booking: TeeBooking,
  options: { refund: boolean; by: string; reason: string },
) {
  if (booking.status !== "booked" || !booking.paymentId) return null;
  const amount = options.refund ? refundableCents(booking) : 0;
  await refund(ctx, booking, amount);
  const cancelled =
    amount > 0
      ? await recordTeeRefund(
          ctx.db,
          booking,
          {
            amountCents: amount,
            reason: options.reason || "Cancelled by the club",
            by: options.by,
            cancel: true,
            expectRefunded: booking.refundCents,
          },
          ctx.now,
        )
      : await cancelPaidTeeBooking(ctx.db, booking.id, options.by, ctx.now);
  if (!cancelled) return null;
  if (cancelled.email) {
    const { where } = await bookingWhere(ctx, cancelled);
    await send(
      ctx,
      teeCancelledEmail({ booking: cancelled, where, by: "club", refundCents: amount }),
    );
  }
  return cancelled;
}

/** Part of the money back (a closed nine, a rained-off round), with the reason recorded. */
export async function partRefundTeeBooking(
  ctx: PaymentContext,
  booking: TeeBooking,
  input: { amountCents: number; reason: string; by: string },
) {
  const reason = input.reason.trim();
  if (!reason) throw new BookingProblem("Say why, so the club's records show it.");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    throw new BookingProblem("Enter how much to refund.");
  if (input.amountCents > refundableCents(booking))
    throw new BookingProblem(
      `You can refund up to ${formatPrice(refundableCents(booking))} on this booking.`,
    );
  await refund(ctx, booking, input.amountCents);
  const updated = await recordTeeRefund(
    ctx.db,
    booking,
    {
      amountCents: input.amountCents,
      reason,
      by: input.by,
      cancel: false,
      expectRefunded: booking.refundCents,
    },
    ctx.now,
  );
  if (!updated) return null;
  if (updated.email) {
    const { where } = await bookingWhere(ctx, updated);
    await send(
      ctx,
      teeRefundEmail({ booking: updated, where, amountCents: input.amountCents, reason }),
    );
  }
  return updated;
}

/* The worker */

/** Let go of holds that ran out, after checking Stripe in case the golfer paid at the last second. */
export async function tidyTeeBookings(ctx: PaymentContext): Promise<{ released: number }> {
  let released = 0;
  for (const booking of await staleTeeHolds(ctx.db, ctx.now)) {
    if (booking.provider !== ctx.payments.kind) continue;
    try {
      await abandonTeeCheckout(ctx, booking);
      released++;
    } catch (error) {
      console.error(`[tee] could not let go of hold ${booking.id}`, error);
    }
  }
  return { released };
}
