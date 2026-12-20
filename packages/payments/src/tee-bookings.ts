import {
  CHECKOUT_MINUTES,
  DECLINED_PAY_HOURS,
  ONLINE_MAX_PLAYERS,
  SPLIT_REMINDER_HOURS,
  bookableOnline,
  bookerPayment,
  canSplit,
  formatPrice,
  freeCancelUntil,
  isPlayerType,
  laterChargeNote,
  normaliseAuPhone,
  onlineDates,
  partnerPayment,
  perthToUtc,
  playerPrices,
  priceLinesTotal,
  type PayChoice,
  type PriceLine,
} from "@bookon/core";
import {
  bookerPaymentReceived,
  cancelOnlineTeeBooking,
  clubById,
  confirmReservedTeeBooking,
  holdTeeBooking,
  isReserved,
  listClubMembers,
  listClubRates,
  markCardDeclined,
  markSplitReminded,
  markTeeBookingAbandoned,
  markTeePaymentAbandoned,
  openTeePayment,
  recordTeePaymentRefund,
  refundableCents,
  refundableTeePayments,
  setCounterPaid,
  setTeeCheckout,
  setTeePaymentCheckout,
  splitDeadlinesDue,
  splitRemindersDue,
  staleTeeHolds,
  staleTeePayments,
  teeBookingById,
  teeBookingTotal,
  teeOwingCents,
  teePaymentByCheckout,
  teePaymentById,
  teePaymentReceived,
  teePaymentsFor,
  teeSheetCourses,
  waCalendar,
  type Actor,
  type Club,
  type PaymentApplied,
  type TeeBooking,
  type TeePayment,
} from "@bookon/db";
import {
  teeBookedClubEmail,
  teeBookedEmail,
  teeCancelledClubEmail,
  teeCancelledEmail,
  teeCardDeclinedClubEmail,
  teeCardDeclinedEmail,
  teeConfirmedEmail,
  teeLatePaymentEmail,
  teePayerRefundedEmail,
  teeRefundEmail,
  teeShareInviteEmail,
  teeSharePaidEmail,
  teeSplitReminderEmail,
  teeUnpaidCancelledClubEmail,
  teeWhen,
  type EmailMessage,
  type TeeSplit,
  type TeeWhere,
} from "@bookon/email";
import { BookingProblem, type PaymentContext } from "./context";
import { usableAccount, type SavedCard } from "./provider";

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

/** The partners' link to pay their share (Milestone 32). */
export function teeShareLink(site: string, booking: Pick<TeeBooking, "shareToken">): string {
  return `${site}/pay/${booking.shareToken}`;
}

function splitInfo(ctx: PaymentContext, booking: TeeBooking): TeeSplit | null {
  if (!isReserved(booking) || !booking.payBy) return null;
  return {
    owingCents: teeOwingCents(booking),
    payBy: booking.payBy,
    shareLink: teeShareLink(ctx.site, booking),
  };
}

/** Give back money off a payment, then record it. The key makes a repeated click the same refund. */
async function refundPayment(
  ctx: PaymentContext,
  payment: TeePayment,
  amountCents: number,
  reason: string,
  by: string,
): Promise<number> {
  const take = Math.min(amountCents, payment.amountCents - payment.refundCents);
  if (take <= 0) return 0;
  if (!payment.paymentId) throw new BookingProblem("There's no online payment to refund.");
  if (payment.provider !== ctx.payments.kind)
    throw new BookingProblem("This booking was paid another way. Refund it from Stripe.");
  await ctx.payments.refund(payment.paymentId, {
    amountCents: take,
    key: `tee-refund-${payment.id}-${payment.refundCents}-${take}`,
  });
  await recordTeePaymentRefund(
    ctx.db,
    { payment, amountCents: take, reason, by, expectRefunded: payment.refundCents },
    ctx.now,
  );
  return take;
}

/**
 * Give back `amountCents` across a booking's payments, newest first (Milestone 32: a booking can
 * have several). Returns what each payer got back, by payment.
 */
async function refundAcross(
  ctx: PaymentContext,
  booking: TeeBooking,
  amountCents: number,
  reason: string,
  by: string,
): Promise<{ payment: TeePayment; cents: number }[]> {
  const given: { payment: TeePayment; cents: number }[] = [];
  let left = amountCents;
  for (const payment of await refundableTeePayments(ctx.db, booking.id)) {
    if (left <= 0) break;
    const cents = await refundPayment(ctx, payment, left, reason, by);
    if (cents > 0) given.push({ payment, cents });
    left -= cents;
  }
  return given;
}

async function forgetCard(ctx: PaymentContext, cardId: string | null) {
  if (!cardId) return;
  try {
    await ctx.payments.forgetCard(cardId);
  } catch (error) {
    console.error(`[tee] could not remove saved card ${cardId}`, error);
  }
}

/* Taking bookings */

/** Whether golfers can book this club's tee times online right now. */
export function clubTakesTeeBookings(ctx: Pick<PaymentContext, "payments">, club: Club): boolean {
  return (
    club.onlineBooking && club.paymentsReady && usableAccount(ctx.payments, club.paymentAccountId)
  );
}

/** Whether a booking for this time can be split, or must be paid in full (Milestone 32). */
export function teeTimeCanSplit(
  club: Pick<Club, "freeCancelHours">,
  date: string,
  time: string,
  players: number,
  now: Date,
): boolean {
  return canSplit(players, freeCancelUntil(perthToUtc(date, time), club.freeCancelHours), now);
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
  /** Milestone 32: pay in full (the default), the booker's own green fee, or a chosen amount. */
  payChoice?: PayChoice;
  customCents?: number | null;
  /** The booker's own kind of player, for "Pay my share". */
  bookerType?: string;
  /** Partners to email the share link to. */
  partnerEmails?: string[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanPartnerEmails(list: string[], booker: string, players: number) {
  const seen = new Set([booker.trim().toLowerCase()]);
  const out: string[] = [];
  for (const raw of list) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    if (!EMAIL.test(email) || email.length > 200)
      throw new BookingProblem(`Check the email address "${raw.trim()}".`);
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out.slice(0, Math.max(0, players - 1));
}

/**
 * Work out the price from the club's price list (never from the page), hold the spots, and open
 * the checkout for what the booker pays now. Returns where to send the golfer.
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

  // Milestone 32: what the booker pays now. Anything less than the total is a split.
  const choice = request.payChoice ?? "full";
  const bookerLine = lines.find((l) => l.player === request.bookerType) ?? lines[0]!;
  const first = bookerPayment(choice, {
    totalCents: total,
    bookerShareCents: bookerLine.unitCents,
    customCents: request.customCents ?? null,
  });
  if ("problem" in first) throw new BookingProblem(first.problem);
  const split = first.cents < total;
  const deadline = freeCancelUntil(perthToUtc(request.date, request.time), club.freeCancelHours);
  if (split && !canSplit(players, deadline, ctx.now))
    throw new BookingProblem(
      "It's too close to the tee time to split the green fees. Choose Pay in full to book it.",
    );
  const partnerEmails = split
    ? cleanPartnerEmails(request.partnerEmails ?? [], request.email, players)
    : [];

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
      payBy: split ? deadline : null,
      partnerEmails,
    },
    ctx.now,
  );
  if ("problem" in held) throw new BookingProblem(held.problem);
  const { booking } = held;
  const payment = await openTeePayment(
    ctx.db,
    {
      booking,
      role: "booker",
      name: booking.name,
      email: booking.email,
      userId: booking.userId,
      amountCents: first.cents,
      provider: ctx.payments.kind,
      expiresAt: booking.holdExpiresAt,
    },
    ctx.now,
  );
  try {
    const checkout = await ctx.payments.createCheckout({
      bookingId: payment.id,
      description: `Green fees at ${course.name}, ${teeWhen(booking.startTime)}, ${booking.holes} holes (${players} ${players === 1 ? "player" : "players"})${split ? ", your part" : ""}`,
      priceCents: first.cents,
      // No BookOn fee on bookings through the club's own page.
      feeCents: 0,
      accountId: club.paymentAccountId!,
      email: booking.email!,
      successUrl: `${teeManageLink(ctx.site, booking)}?paid=1`,
      cancelUrl: `${clubBookLink(ctx.site, club)}?left=${booking.manageToken}`,
      expiresAt: booking.holdExpiresAt!,
      capture: "automatic",
      ...(split ? { saveCard: laterChargeNote(deadline, total - first.cents) } : {}),
    });
    await setTeePaymentCheckout(ctx.db, payment.id, checkout.id);
    await setTeeCheckout(ctx.db, booking.id, checkout.id);
    return checkout.url;
  } catch (error) {
    await markTeePaymentAbandoned(ctx.db, payment.id);
    await markTeeBookingAbandoned(ctx.db, booking.id, ctx.now);
    throw error;
  }
}

/** The booker's payment came through: the booking goes on the sheet and everyone hears. */
async function bookerPaid(
  ctx: PaymentContext,
  payment: TeePayment,
  paymentId: string,
  card: SavedCard | null,
): Promise<TeeBooking | null> {
  const result = await bookerPaymentReceived(
    ctx.db,
    { paymentRowId: payment.id, paymentId, card },
    ctx.now,
  );
  if (result.kind === "done") return null;
  if (result.kind === "no-room") {
    // Paid after the hold was let go and the time filled: give it all back.
    if (card) await forgetCard(ctx, card.cardId);
    await refundPayment(
      ctx,
      result.payment,
      result.payment.amountCents,
      "Paid after the time was taken",
      "bookon",
    );
    const { club, where } = await bookingWhere(ctx, result.booking);
    await send(
      ctx,
      teeLatePaymentEmail({
        booking: { ...result.booking, paidCents: result.payment.amountCents },
        where,
        bookAgainLink: clubBookLink(ctx.site, club),
      }),
    );
    return null;
  }
  const { booking } = result;
  // Paid in full after all (a custom amount of the total): no card needed.
  if (!isReserved(booking) && card) await forgetCard(ctx, card.cardId);
  const { club, where } = await bookingWhere(ctx, booking);
  const split = splitInfo(ctx, booking);
  await send(
    ctx,
    teeBookedEmail({
      booking,
      where,
      manageLink: teeManageLink(ctx.site, booking),
      now: ctx.now,
      split,
    }),
  );
  if (split)
    for (const to of booking.partnerEmails)
      await send(ctx, teeShareInviteEmail({ to, booking, where, split }));
  for (const to of await clubInbox(ctx, club))
    await send(
      ctx,
      teeBookedClubEmail({
        to,
        booking,
        where,
        sheetLink: sheetLink(ctx.site, booking),
        owingCents: split?.owingCents ?? 0,
      }),
    );
  return booking;
}

/** A partner's payment came through: count it, give back anything over, and confirm if paid. */
async function partnerPaid(
  ctx: PaymentContext,
  payment: TeePayment,
  paymentId: string,
): Promise<PaymentApplied | null> {
  const applied = await teePaymentReceived(
    ctx.db,
    { paymentRowId: payment.id, paymentId },
    ctx.now,
  );
  if (!applied) return null;
  return afterPayment(ctx, applied, 0);
}

/** After a partner or saved-card payment: refunds, the saved card and emails. */
async function afterPayment(
  ctx: PaymentContext,
  applied: PaymentApplied,
  chargedCents: number,
): Promise<PaymentApplied> {
  const { payment, booking } = applied;
  if (applied.excessCents > 0)
    await refundPayment(
      ctx,
      payment,
      applied.excessCents,
      booking.status === "booked"
        ? "Paid more than was owing"
        : "Paid after the booking was cancelled",
      "bookon",
    );
  await forgetCard(ctx, applied.releasedCard);
  const { where } = await bookingWhere(ctx, booking);
  if (payment.role === "partner" && payment.email)
    await send(
      ctx,
      teeSharePaidEmail({
        to: payment.email,
        name: payment.name,
        booking,
        where,
        amountCents: payment.amountCents,
        refundedCents: applied.excessCents,
        owingCents: booking.status === "booked" ? teeOwingCents(booking) : 0,
      }),
    );
  if (applied.confirmed && booking.email)
    await send(
      ctx,
      teeConfirmedEmail({
        booking,
        where,
        manageLink: teeManageLink(ctx.site, booking),
        chargedCents,
      }),
    );
  return applied;
}

/**
 * A payment came through (the webhook, the return from checkout, or the practice page). Safe to
 * call more than once. `card` is the booker's saved card, when their checkout kept one.
 */
export async function teePaymentPaid(
  ctx: PaymentContext,
  paymentRowId: string,
  paymentId: string,
  card: SavedCard | null = null,
): Promise<TeeBooking | null> {
  const payment = await teePaymentById(ctx.db, paymentRowId);
  if (!payment) return null;
  if (payment.role === "booker") return bookerPaid(ctx, payment, paymentId, card);
  const applied = await partnerPaid(ctx, payment, paymentId);
  // As it is now, after giving back anything over.
  return applied ? teeBookingById(ctx.db, applied.booking.id) : null;
}

/** A checkout finished at Stripe: find its payment and record it, with the saved card if any. */
export async function teeCheckoutPaid(
  ctx: PaymentContext,
  payment: TeePayment,
): Promise<TeeBooking | null> {
  if (!payment.checkoutId || payment.provider !== ctx.payments.kind) return null;
  const state = await ctx.payments.checkout(payment.checkoutId);
  if (state.status !== "complete" || !state.paymentId) return null;
  return teePaymentPaid(ctx, payment.id, state.paymentId, state.card ?? null);
}

/** Back from the checkout page: check it was paid, in case the webhook is late. */
export async function checkTeeCheckout(ctx: PaymentContext, booking: TeeBooking) {
  if (booking.status !== "held" || !booking.checkoutId) return booking;
  const payment = await teePaymentByCheckout(ctx.db, booking.checkoutId);
  if (!payment || payment.status !== "checkout") return booking;
  return (
    (await teeCheckoutPaid(ctx, payment)) ?? (await teeBookingById(ctx.db, booking.id)) ?? booking
  );
}

/** The golfer came back without paying: free the spots now. */
export async function abandonTeeCheckout(ctx: PaymentContext, booking: TeeBooking) {
  if (booking.status !== "held") return;
  const payment = booking.checkoutId
    ? await teePaymentByCheckout(ctx.db, booking.checkoutId)
    : null;
  if (payment?.checkoutId && payment.provider === ctx.payments.kind) {
    const state = await ctx.payments.checkout(payment.checkoutId);
    if (state.status === "complete" && state.paymentId) {
      await teePaymentPaid(ctx, payment.id, state.paymentId, state.card ?? null);
      return;
    }
    if (state.status === "open") await ctx.payments.expireCheckout(payment.checkoutId);
  }
  if (payment) await markTeePaymentAbandoned(ctx.db, payment.id);
  await markTeeBookingAbandoned(ctx.db, booking.id, ctx.now);
}

/* Playing partners paying their share (Milestone 32). */

export type ShareChoice =
  | { kind: "rest" }
  | { kind: "shares"; player: string; count: number }
  | { kind: "custom"; cents: number | null };

/** Open a checkout for a playing partner's payment. Returns where to send them. */
export async function startSharePayment(
  ctx: PaymentContext,
  booking: TeeBooking,
  input: { choice: ShareChoice; name: string; email: string; userId?: string | null },
): Promise<string> {
  if (!isReserved(booking))
    throw new BookingProblem("This booking doesn't need any more payments.");
  if (booking.payBy && booking.payBy <= ctx.now)
    throw new BookingProblem("The time to pay a share has passed. Contact the person who booked.");
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) throw new BookingProblem("Add your name, so the group knows who paid.");
  if (!EMAIL.test(email)) throw new BookingProblem("Add your email, for your receipt.");
  const amount = partnerPayment(input.choice, {
    lines: booking.priceLines ?? [],
    owingCents: teeOwingCents(booking),
  });
  if ("problem" in amount) throw new BookingProblem(amount.problem);
  const club = await clubById(ctx.db, booking.clubId);
  if (!club || !usableAccount(ctx.payments, club.paymentAccountId))
    throw new BookingProblem("The club can't take payments online right now. Call the club.");
  const { where } = await bookingWhere(ctx, booking);
  const expiresAt = new Date(ctx.now.getTime() + CHECKOUT_MINUTES * 60_000);
  const payment = await openTeePayment(
    ctx.db,
    {
      booking,
      role: "partner",
      name,
      email,
      userId: input.userId,
      amountCents: amount.cents,
      provider: ctx.payments.kind,
      expiresAt,
    },
    ctx.now,
  );
  try {
    const checkout = await ctx.payments.createCheckout({
      bookingId: payment.id,
      description: `Your share of green fees at ${where.courseName}, ${teeWhen(booking.startTime)} (booked by ${booking.name})`,
      priceCents: amount.cents,
      feeCents: 0,
      accountId: club.paymentAccountId!,
      email,
      successUrl: `${teeShareLink(ctx.site, booking)}?paid=${payment.id}`,
      cancelUrl: teeShareLink(ctx.site, booking),
      expiresAt,
      capture: "automatic",
    });
    await setTeePaymentCheckout(ctx.db, payment.id, checkout.id);
    return checkout.url;
  } catch (error) {
    await markTeePaymentAbandoned(ctx.db, payment.id);
    throw error;
  }
}

/** Back from a partner's checkout: check it was paid, in case the webhook is late. */
export async function checkSharePayment(ctx: PaymentContext, paymentRowId: string) {
  const payment = await teePaymentById(ctx.db, paymentRowId);
  if (!payment || payment.role !== "partner") return null;
  if (payment.status === "checkout") await teeCheckoutPaid(ctx, payment);
  return teePaymentById(ctx.db, paymentRowId);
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

/** Tell each partner who paid that their money's coming back. */
async function tellPartners(
  ctx: PaymentContext,
  booking: TeeBooking,
  given: { payment: TeePayment; cents: number }[],
  why: "unpaid" | "cancelled",
) {
  const { where } = await bookingWhere(ctx, booking);
  for (const { payment, cents } of given)
    if (payment.role === "partner" && payment.email)
      await send(
        ctx,
        teePayerRefundedEmail({
          to: payment.email,
          name: payment.name,
          booking,
          where,
          refundCents: cents,
          why,
        }),
      );
}

/**
 * The booking as it is now, or null if it changed since the page was loaded (another refund or
 * a cancel), so a repeated click or an old page can't give money back twice.
 */
async function unchanged(ctx: PaymentContext, booking: TeeBooking): Promise<TeeBooking | null> {
  const now = await teeBookingById(ctx.db, booking.id);
  if (!now || now.status !== booking.status || now.refundCents !== booking.refundCents) return null;
  return now;
}

/** The golfer cancels inside the free window: everyone who paid gets it all back. */
export async function cancelTeeBookingByGolfer(ctx: PaymentContext, original: TeeBooking) {
  const booking = await unchanged(ctx, original);
  if (!booking) return null;
  if (!freeToCancel(booking, ctx.now))
    throw new BookingProblem(
      "The free cancellation time has passed. Contact the club to change or cancel.",
    );
  const given = await refundAcross(
    ctx,
    booking,
    refundableCents(booking),
    "Cancelled by the golfer in the free cancellation time",
    "golfer",
  );
  const result = await cancelOnlineTeeBooking(ctx.db, booking.id, "golfer", ctx.now);
  if (!result) return null;
  await forgetCard(ctx, result.releasedCard);
  const cancelled = result.booking;
  const bookerBack = given
    .filter((g) => g.payment.role !== "partner")
    .reduce((n, g) => n + g.cents, 0);
  const allBack = given.reduce((n, g) => n + g.cents, 0);
  const { club, where } = await bookingWhere(ctx, cancelled);
  await send(
    ctx,
    teeCancelledEmail({ booking: cancelled, where, by: "golfer", refundCents: bookerBack }),
  );
  await tellPartners(ctx, cancelled, given, "cancelled");
  for (const to of await clubInbox(ctx, club))
    await send(
      ctx,
      teeCancelledClubEmail({
        to,
        booking: cancelled,
        where,
        refundCents: allBack,
        sheetLink: sheetLink(ctx.site, cancelled),
      }),
    );
  return cancelled;
}

/** The club cancels an online booking, giving back everything not yet refunded, or nothing. */
export async function cancelTeeBookingByClub(
  ctx: PaymentContext,
  original: TeeBooking,
  options: { refund: boolean; by: string; reason: string },
) {
  const booking = await unchanged(ctx, original);
  if (!booking || booking.status !== "booked" || booking.source !== "online") return null;
  const given = options.refund
    ? await refundAcross(
        ctx,
        booking,
        refundableCents(booking),
        options.reason || "Cancelled by the club",
        options.by,
      )
    : [];
  const result = await cancelOnlineTeeBooking(ctx.db, booking.id, options.by, ctx.now);
  if (!result) return null;
  await forgetCard(ctx, result.releasedCard);
  const cancelled = result.booking;
  const bookerBack = given
    .filter((g) => g.payment.role !== "partner")
    .reduce((n, g) => n + g.cents, 0);
  if (cancelled.email) {
    const { where } = await bookingWhere(ctx, cancelled);
    await send(
      ctx,
      teeCancelledEmail({ booking: cancelled, where, by: "club", refundCents: bookerBack }),
    );
  }
  await tellPartners(ctx, cancelled, given, "cancelled");
  return cancelled;
}

/** Part of the money back (a closed nine, a rained-off round), with the reason recorded. */
export async function partRefundTeeBooking(
  ctx: PaymentContext,
  original: TeeBooking,
  input: { amountCents: number; reason: string; by: string },
) {
  const booking = await unchanged(ctx, original);
  if (!booking) return null;
  const reason = input.reason.trim();
  if (!reason) throw new BookingProblem("Say why, so the club's records show it.");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    throw new BookingProblem("Enter how much to refund.");
  if (input.amountCents > refundableCents(booking))
    throw new BookingProblem(
      `You can refund up to ${formatPrice(refundableCents(booking))} on this booking.`,
    );
  const given = await refundAcross(ctx, booking, input.amountCents, reason, input.by);
  const updated = await teeBookingById(ctx.db, booking.id);
  if (!updated) return null;
  const { where } = await bookingWhere(ctx, updated);
  for (const { payment, cents } of given) {
    const to = payment.role === "partner" ? payment.email : updated.email;
    if (to)
      await send(ctx, {
        ...teeRefundEmail({ booking: updated, where, amountCents: cents, reason }),
        to,
      });
  }
  return updated;
}

/**
 * Staff tick "Paid at the counter". On a reserved booking that pays what's left, so it's
 * confirmed and the booker's card is let go (Milestone 32).
 */
export async function teeBookingPaidAtCounter(
  ctx: PaymentContext,
  booking: TeeBooking,
  paid: boolean,
  actor: Actor,
) {
  const updated = await setCounterPaid(ctx.db, booking.id, paid, actor, ctx.now);
  if (!updated || !paid || !isReserved(updated)) return updated;
  const confirmed = await confirmReservedTeeBooking(ctx.db, updated.id, ctx.now);
  if (!confirmed) return updated;
  await forgetCard(ctx, confirmed.releasedCard);
  return confirmed.booking;
}

/** Every payment on a booking, for the club and the golfer. */
export { teePaymentsFor };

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
  // Partners' checkouts that ran out (Milestone 32).
  for (const payment of await staleTeePayments(ctx.db, ctx.now)) {
    if (payment.provider !== ctx.payments.kind) continue;
    try {
      if (payment.checkoutId) {
        const state = await ctx.payments.checkout(payment.checkoutId);
        if (state.status === "complete" && state.paymentId) {
          await teePaymentPaid(ctx, payment.id, state.paymentId);
          continue;
        }
        if (state.status === "open") await ctx.payments.expireCheckout(payment.checkoutId);
      }
      await markTeePaymentAbandoned(ctx.db, payment.id);
    } catch (error) {
      console.error(`[tee] could not close partner checkout ${payment.id}`, error);
    }
  }
  return { released };
}

export interface SplitResult {
  reminded: number;
  charged: number;
  declined: number;
  cancelled: number;
}

/**
 * Split bookings (Milestone 32): remind the day before the deadline; at the deadline charge what's
 * left to the booker's card; if it's declined, give them 12 hours, then cancel and refund everyone.
 */
export async function settleSplitTeeBookings(ctx: PaymentContext): Promise<SplitResult> {
  const result: SplitResult = { reminded: 0, charged: 0, declined: 0, cancelled: 0 };
  for (const booking of await splitRemindersDue(ctx.db, ctx.now, SPLIT_REMINDER_HOURS)) {
    const split = splitInfo(ctx, booking);
    if (!split || split.owingCents <= 0) continue;
    if (!(await markSplitReminded(ctx.db, booking.id, ctx.now))) continue;
    const { where } = await bookingWhere(ctx, booking);
    if (booking.email)
      await send(
        ctx,
        teeSplitReminderEmail({ to: booking.email, booker: true, booking, where, split }),
      );
    const paid = new Set(
      (await teePaymentsFor(ctx.db, booking.id))
        .filter((p) => p.status === "paid" && p.email)
        .map((p) => p.email!),
    );
    for (const to of booking.partnerEmails)
      if (!paid.has(to))
        await send(ctx, teeSplitReminderEmail({ to, booker: false, booking, where, split }));
    result.reminded++;
  }

  const { toCharge, toCancel } = await splitDeadlinesDue(ctx.db, ctx.now);
  for (const booking of toCharge) {
    if (booking.provider !== ctx.payments.kind) continue;
    try {
      const outcome = await chargeTheRest(ctx, booking);
      if (outcome === "charged") result.charged++;
      if (outcome === "declined") result.declined++;
    } catch (error) {
      console.error(`[tee] could not charge the rest of booking ${booking.id}`, error);
    }
  }
  for (const booking of toCancel) {
    if (booking.provider !== ctx.payments.kind) continue;
    try {
      if (await cancelUnpaid(ctx, booking)) result.cancelled++;
    } catch (error) {
      console.error(`[tee] could not cancel unpaid booking ${booking.id}`, error);
    }
  }
  return result;
}

/** At the deadline: charge what's left to the booker's saved card. */
async function chargeTheRest(
  ctx: PaymentContext,
  booking: TeeBooking,
): Promise<"charged" | "declined" | "paid"> {
  const owing = teeOwingCents(booking);
  if (owing <= 0) {
    const done = await confirmReservedTeeBooking(ctx.db, booking.id, ctx.now);
    if (done) await forgetCard(ctx, done.releasedCard);
    return "paid";
  }
  const club = await clubById(ctx.db, booking.clubId);
  let declined = !club?.paymentAccountId || !booking.cardId || !booking.cardCustomerId;
  let reason = "There was no card to charge.";
  if (!declined) {
    const payment = await openTeePayment(
      ctx.db,
      {
        booking,
        role: "card",
        name: booking.name,
        email: booking.email,
        userId: booking.userId,
        amountCents: owing,
        provider: ctx.payments.kind,
        expiresAt: null,
      },
      ctx.now,
    );
    const { where } = await bookingWhere(ctx, booking);
    const charge = await ctx.payments.chargeSavedCard({
      customerId: booking.cardCustomerId!,
      cardId: booking.cardId!,
      amountCents: owing,
      accountId: club!.paymentAccountId!,
      description: `The rest of the green fees at ${where.courseName}, ${teeWhen(booking.startTime)}`,
      reference: payment.id,
      key: `tee-card-${booking.id}-${booking.appliedCents}`,
    });
    if (charge.ok) {
      const applied = await teePaymentReceived(
        ctx.db,
        { paymentRowId: payment.id, paymentId: charge.paymentId },
        ctx.now,
      );
      if (applied) await afterPayment(ctx, applied, payment.amountCents - applied.excessCents);
      return "charged";
    }
    await markTeePaymentAbandoned(ctx.db, payment.id);
    declined = true;
    reason = charge.reason;
  }
  const until = new Date(ctx.now.getTime() + DECLINED_PAY_HOURS * 3_600_000);
  const marked = await markCardDeclined(ctx.db, booking.id, until, ctx.now);
  if (!marked) return "declined";
  console.log(`[tee] card declined for booking ${booking.id}: ${reason}`);
  const { club: c, where } = await bookingWhere(ctx, marked);
  if (marked.email)
    await send(
      ctx,
      teeCardDeclinedEmail({
        booking: marked,
        where,
        payLink: teeShareLink(ctx.site, marked),
        owingCents: owing,
        payBy: until,
      }),
    );
  for (const to of await clubInbox(ctx, c))
    await send(
      ctx,
      teeCardDeclinedClubEmail({
        to,
        booking: marked,
        where,
        owingCents: owing,
        payBy: until,
        sheetLink: sheetLink(ctx.site, marked),
      }),
    );
  return "declined";
}

/** Still unpaid 12 hours after the card was declined: cancel, and refund everyone who paid. */
async function cancelUnpaid(ctx: PaymentContext, booking: TeeBooking): Promise<boolean> {
  if (teeOwingCents(booking) <= 0) {
    const done = await confirmReservedTeeBooking(ctx.db, booking.id, ctx.now);
    if (done) await forgetCard(ctx, done.releasedCard);
    return false;
  }
  const given = await refundAcross(
    ctx,
    booking,
    refundableCents(booking),
    "Not fully paid in time",
    "bookon",
  );
  const result = await cancelOnlineTeeBooking(ctx.db, booking.id, "bookon", ctx.now);
  if (!result) return false;
  await forgetCard(ctx, result.releasedCard);
  const cancelled = result.booking;
  const { club, where } = await bookingWhere(ctx, cancelled);
  const bookerBack = given
    .filter((g) => g.payment.role !== "partner")
    .reduce((n, g) => n + g.cents, 0);
  if (cancelled.email)
    await send(
      ctx,
      teePayerRefundedEmail({
        to: cancelled.email,
        name: cancelled.name,
        booking: cancelled,
        where,
        refundCents: bookerBack,
        why: "unpaid",
      }),
    );
  await tellPartners(ctx, cancelled, given, "unpaid");
  for (const to of await clubInbox(ctx, club))
    await send(
      ctx,
      teeUnpaidCancelledClubEmail({
        to,
        booking: cancelled,
        where,
        refundCents: given.reduce((n, g) => n + g.cents, 0),
        sheetLink: sheetLink(ctx.site, cancelled),
      }),
    );
  return true;
}
