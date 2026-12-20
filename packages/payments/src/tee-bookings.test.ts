import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addPerthDays, perthDate, perthToUtc } from "@bookon/core";
import {
  SAMPLE_TEE_CLUB_SLUG,
  clubBySlug,
  createDb,
  schema,
  seedSampleTeeSheet,
  setClubPaymentAccount,
  setClubPaymentsReady,
  onlineTakings,
  teeBookingById,
  teeBookingsForDay,
  teePaymentById,
  teePaymentsFor,
  teeRefundsFor,
  type Club,
  type DbHandle,
} from "@bookon/db";
import type { EmailMessage, Mailer } from "@bookon/email";
import { BookingProblem, type PaymentContext } from "./context";
import { handlePaymentEvent } from "./events";
import type {
  CheckoutInput,
  CheckoutState,
  PaymentProvider,
  RefundOptions,
  SavedCardCharge,
  SavedCardResult,
} from "./provider";
import {
  abandonTeeCheckout,
  cancelTeeBookingByClub,
  cancelTeeBookingByGolfer,
  checkTeeCheckout,
  clubTakesTeeBookings,
  partRefundTeeBooking,
  settleSplitTeeBookings,
  startSharePayment,
  startTeeCheckout,
  teeBookingPaidAtCounter,
  teePaymentPaid,
  tidyTeeBookings,
  type TeeBookingRequest,
} from "./tee-bookings";

/** Milestone 31: golfers booking and paying on a club's own page. Saved behaviour only, no Stripe. */

// A Monday morning in Perth. Sample Park: seniors $32 and adults $39 for 18 holes midweek.
const now = perthToUtc("2026-12-21", "07:00");
const site = "https://bookon.test";
let checkouts = 0;

class RecordingPayments implements PaymentProvider {
  readonly kind = "stripe" as const;
  moves: string[] = [];
  opened: (CheckoutInput & { id: string })[] = [];
  states = new Map<string, CheckoutState>();
  async createAccount() {
    return "acct_new";
  }
  async onboardingLink() {
    return "https://connect.stripe.test";
  }
  async accountReady() {
    return true;
  }
  async dashboardLink() {
    return "https://dashboard.stripe.test";
  }
  async createCheckout(input: CheckoutInput) {
    const id = `cs_t${++checkouts}`;
    this.opened.push({ ...input, id });
    return { id, url: `https://checkout.stripe.test/${id}` };
  }
  async checkout(id: string) {
    return this.states.get(id) ?? { status: "open" as const, paymentId: null };
  }
  async expireCheckout(id: string) {
    this.moves.push(`expire ${id}`);
  }
  async capture() {}
  async release() {}
  async refund(id: string, options?: RefundOptions) {
    this.moves.push(`refund ${id} ${options?.amountCents ?? "all"} ${options?.key ?? ""}`);
  }
  readWebhook(): never {
    throw new Error("not used");
  }
  /** Milestone 32: the saved card works unless told otherwise. */
  declineCards = false;
  charges: SavedCardCharge[] = [];
  async chargeSavedCard(input: SavedCardCharge): Promise<SavedCardResult> {
    this.charges.push(input);
    this.moves.push(`charge ${input.cardId} ${input.amountCents}`);
    return this.declineCards
      ? { ok: false, reason: "Your card was declined." }
      : { ok: true, paymentId: `pi_card_${this.charges.length}` };
  }
  async forgetCard(cardId: string) {
    this.moves.push(`forget ${cardId}`);
  }
}

class Inbox implements Mailer {
  sent: EmailMessage[] = [];
  async send(message: EmailMessage) {
    this.sent.push(message);
  }
  take() {
    const all = this.sent.map((m) => `${m.to}: ${m.subject}`);
    this.sent = [];
    return all;
  }
}

let handle: DbHandle;
let club: Club;
let courseId: string;
let payments: RecordingPayments;
let mail: Inbox;

function ctx(at = now): PaymentContext {
  return { db: handle.db, payments, mailer: mail, site, now: at };
}

const date = perthDate(now);
function request(over: Partial<TeeBookingRequest> = {}): TeeBookingRequest {
  return {
    club,
    courseId,
    date,
    time: "09:04",
    tee: 1,
    holes: 18,
    players: { adult: 2, senior: 1 },
    name: "Robin Lee",
    otherNames: "Kim, Lou",
    phone: "0412 345 678",
    email: "robin@example.com",
    ...over,
  };
}

async function freshClub(changes: Partial<typeof schema.clubs.$inferInsert> = {}) {
  await handle.db.update(schema.clubs).set(changes).where(eq(schema.clubs.id, club.id));
  club = (await clubBySlug(handle.db, SAMPLE_TEE_CLUB_SLUG))!;
}

/** The booking a checkout was for (the checkout belongs to one payment on it, Milestone 32). */
async function bookingOf(checkout: { bookingId: string }) {
  const payment = (await teePaymentById(handle.db, checkout.bookingId))!;
  return (await teeBookingById(handle.db, payment.bookingId))!;
}

async function paidBooking(over: Partial<TeeBookingRequest> = {}) {
  await startTeeCheckout(ctx(), request(over));
  const checkout = payments.opened.at(-1)!;
  return (await teePaymentPaid(ctx(), checkout.bookingId, `pi_${checkout.id}`))!;
}

beforeAll(async () => {
  handle = createDb("pglite:memory");
  await handle.migrate();
  await seedSampleTeeSheet(handle.db, now);
  club = (await clubBySlug(handle.db, SAMPLE_TEE_CLUB_SLUG))!;
  const [course] = await handle.db
    .select()
    .from(schema.courses)
    .where(eq(schema.courses.clubId, club.id));
  courseId = course!.id;
  await setClubPaymentAccount(handle.db, club.id, "acct_1Qsample", now);
  await setClubPaymentsReady(handle.db, "acct_1Qsample", true, now);
  await freshClub({ onlineBooking: true, contactEmail: "proshop@sample.test" });
});

afterAll(async () => {
  await handle.close();
});

beforeEach(async () => {
  payments = new RecordingPayments();
  mail = new Inbox();
  await handle.db.delete(schema.teeBookings).where(eq(schema.teeBookings.source, "online"));
  await freshClub({ onlineBooking: true, emailOnlineBookings: true, freeCancelHours: 24 });
});

describe("taking bookings", () => {
  it("needs online booking on and the club's payments ready", async () => {
    expect(clubTakesTeeBookings(ctx(), club)).toBe(true);
    await freshClub({ onlineBooking: false });
    expect(clubTakesTeeBookings(ctx(), club)).toBe(false);
    await expect(startTeeCheckout(ctx(), request())).rejects.toBeInstanceOf(BookingProblem);
  });

  it("prices each player from the club's list, with no BookOn fee, and holds the spots", async () => {
    const url = await startTeeCheckout(ctx(), request());
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    const checkout = payments.opened[0]!;
    expect(checkout.priceCents).toBe(2 * 3900 + 3200);
    expect(checkout.feeCents).toBe(0);
    expect(checkout.accountId).toBe("acct_1Qsample");
    expect(checkout.successUrl).toMatch(/^https:\/\/bookon\.test\/booking\/.+\?paid=1$/);

    const held = await bookingOf(checkout);
    expect(held.status).toBe("held");
    expect(held.priceLines).toEqual([
      { player: "adult", count: 2, unitCents: 3900 },
      { player: "senior", count: 1, unitCents: 3200 },
    ]);
    // Held spots count: only one spot left at 9:04.
    await expect(startTeeCheckout(ctx(), request({ players: { adult: 2 } }))).rejects.toThrow(
      "Only 1 spot left at that time.",
    );
    // Once the hold runs out, the spots are free again on the sheet.
    const later = new Date(held.holdExpiresAt!.getTime() + 1000);
    const sheet = await teeBookingsForDay(handle.db, courseId, date, later);
    expect(sheet.find((b) => b.id === held.id)).toBeUndefined();
  });

  it("refuses a kind of player the club doesn't price then, too many players, and times too soon", async () => {
    await expect(startTeeCheckout(ctx(), request({ players: { student: 1 } }))).rejects.toThrow(
      "That kind of player can't be booked at this time.",
    );
    await expect(startTeeCheckout(ctx(), request({ players: { adult: 5 } }))).rejects.toThrow();
    await expect(startTeeCheckout(ctx(), request({ time: "07:04" }))).rejects.toThrow("too soon");
    // Further ahead than the sheet's 14 days.
    await expect(
      startTeeCheckout(ctx(), request({ date: addPerthDays(date, 14) })),
    ).rejects.toThrow("isn't open for online booking");
  });

  it("refuses a concession the club doesn't price that day", async () => {
    // Seniors are priced midweek only; Saturday 26 December isn't.
    await expect(
      startTeeCheckout(ctx(), request({ players: { senior: 1 }, date: addPerthDays(date, 5) })),
    ).rejects.toThrow("can't be booked at this time");
  });
});

describe("paying", () => {
  it("puts the booking on the sheet and emails the golfer and the club, once", async () => {
    const booking = await paidBooking();
    expect(booking.status).toBe("booked");
    expect(booking.paidCents).toBe(11000);
    expect(mail.take()).toEqual([
      expect.stringMatching(
        /^robin@example\.com: You're booked: Sample Park Golf Course, Mon 21 Dec, 9:04\s?am$/,
      ),
      expect.stringMatching(
        /^proshop@sample\.test: Online booking: Mon 21 Dec, 9:04\s?am, 3 players$/,
      ),
    ]);
    // A repeated webhook does nothing more.
    const [payment] = await teePaymentsFor(handle.db, booking.id);
    expect(await teePaymentPaid(ctx(), payment!.id, booking.paymentId!)).toBeNull();
    expect(mail.take()).toEqual([]);
  });

  it("doesn't email the club when it turned that off", async () => {
    await freshClub({ emailOnlineBookings: false });
    await paidBooking();
    expect(mail.take()).toHaveLength(1);
  });

  it("is told by Stripe's webhook, or by checking on the way back", async () => {
    await startTeeCheckout(ctx(), request());
    const first = payments.opened[0]!;
    await handlePaymentEvent(ctx(), {
      type: "checkout.complete",
      checkoutId: first.id,
      paymentId: "pi_1",
    });
    expect((await bookingOf(first)).status).toBe("booked");

    await startTeeCheckout(ctx(), request({ time: "10:08" }));
    const second = payments.opened[1]!;
    payments.states.set(second.id, { status: "complete", paymentId: "pi_2" });
    const back = await checkTeeCheckout(ctx(), await bookingOf(second));
    expect(back.status).toBe("booked");
  });

  it("frees the spots when the golfer leaves, closing the checkout", async () => {
    await startTeeCheckout(ctx(), request());
    const checkout = payments.opened[0]!;
    await abandonTeeCheckout(ctx(), await bookingOf(checkout));
    expect(payments.moves).toEqual([`expire ${checkout.id}`]);
    expect((await bookingOf(checkout)).status).toBe("abandoned");
    // The time is free again.
    await startTeeCheckout(ctx(), request({ players: { adult: 4 } }));
  });

  it("lets go of holds that ran out", async () => {
    await startTeeCheckout(ctx(), request());
    const checkout = payments.opened[0]!;
    expect((await tidyTeeBookings(ctx())).released).toBe(0);
    const later = new Date(now.getTime() + 31 * 60_000);
    expect((await tidyTeeBookings(ctx(later))).released).toBe(1);
    expect((await bookingOf(checkout)).status).toBe("abandoned");
  });

  it("books a late payment if there's still room, and refunds it if not", async () => {
    const later = new Date(now.getTime() + 31 * 60_000);
    await startTeeCheckout(ctx(), request());
    const first = payments.opened[0]!;
    await tidyTeeBookings(ctx(later));
    expect((await teePaymentPaid(ctx(later), first.bookingId, "pi_late1"))!.status).toBe("booked");

    await startTeeCheckout(ctx(), request({ time: "10:08", players: { adult: 4 } }));
    const second = payments.opened[1]!;
    await tidyTeeBookings(ctx(later));
    // Someone else takes 10:08 meanwhile.
    await paidBooking({ time: "10:08", players: { adult: 4 }, email: "other@example.com" });
    mail.take();
    expect(await teePaymentPaid(ctx(later), second.bookingId, "pi_late2")).toBeNull();
    expect(payments.moves.at(-1)).toBe(
      `refund pi_late2 15600 tee-refund-${second.bookingId}-0-15600`,
    );
    const gone = await bookingOf(second);
    expect([gone.status, gone.paidCents, gone.refundCents]).toEqual(["abandoned", 15600, 15600]);
    expect(mail.take()).toEqual(
      ["robin@example.com: We couldn't book Mon 21 Dec, 10:08 am: you've been refunded"].map((s) =>
        expect.stringMatching(s.replace(" am", "\\s?am")),
      ),
    );
  });
});

describe("cancelling and refunds", () => {
  it("gives the golfer a full refund inside the free window, and tells the club", async () => {
    const booking = await paidBooking({ date: addPerthDays(date, 3) });
    mail.take();
    const cancelled = (await cancelTeeBookingByGolfer(ctx(), booking))!;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.refundCents).toBe(booking.paidCents);
    const [payment] = await teePaymentsFor(handle.db, booking.id);
    expect(payments.moves).toEqual([
      `refund ${booking.paymentId} ${booking.paidCents} tee-refund-${payment!.id}-0-${booking.paidCents}`,
    ]);
    expect(mail.take()).toHaveLength(2);
    expect((await teeRefundsFor(handle.db, booking.id)).map((r) => r.by)).toEqual(["golfer"]);
  });

  it("won't refund the golfer after the free window", async () => {
    const booking = await paidBooking();
    // 9:04 today is less than 24 hours away.
    await expect(cancelTeeBookingByGolfer(ctx(), booking)).rejects.toThrow("has passed");
    expect(payments.moves).toEqual([]);
  });

  it("lets the club cancel with a full refund or none", async () => {
    const one = await paidBooking();
    const refunded = (await cancelTeeBookingByClub(ctx(), one, {
      refund: true,
      by: "pat@sample.test",
      reason: "Course closed for rain",
    }))!;
    expect([refunded.status, refunded.refundCents]).toEqual(["cancelled", one.paidCents]);

    const two = await paidBooking({ time: "10:08" });
    payments.moves = [];
    const kept = (await cancelTeeBookingByClub(ctx(), two, {
      refund: false,
      by: "pat@sample.test",
      reason: "",
    }))!;
    expect([kept.status, kept.refundCents]).toEqual(["cancelled", 0]);
    expect(payments.moves).toEqual([]);
  });

  it("records part refunds with a reason, and never more than was paid", async () => {
    const booking = await paidBooking();
    mail.take();
    await expect(
      partRefundTeeBooking(ctx(), booking, { amountCents: 1000, reason: " ", by: "pat" }),
    ).rejects.toThrow("Say why");
    const after = (await partRefundTeeBooking(ctx(), booking, {
      amountCents: 1500,
      reason: "Back nine closed",
      by: "pat@sample.test",
    }))!;
    expect([after.status, after.refundCents]).toEqual(["booked", 1500]);
    await expect(
      partRefundTeeBooking(ctx(), after, { amountCents: 20000, reason: "Oops", by: "pat" }),
    ).rejects.toThrow("refund up to $95 on");
    // The same refund pressed twice from an old page doesn't go through twice.
    expect(
      await partRefundTeeBooking(ctx(), booking, {
        amountCents: 1500,
        reason: "Back nine closed",
        by: "pat@sample.test",
      }),
    ).toBeNull();
    expect(
      (await teeRefundsFor(handle.db, booking.id)).map((r) => [r.amountCents, r.reason]),
    ).toEqual([[1500, "Back nine closed"]]);
    expect(mail.take()).toEqual(["robin@example.com: Refund from Sample Park Golf Club: $15"]);
  });
});

describe("splitting the green fees (Milestone 32)", () => {
  // Three days ahead, so the deadline (24 hours before) is two days off.
  const day = addPerthDays(date, 3);
  const deadline = perthToUtc(addPerthDays(date, 2), "09:04");
  const card = { customerId: "cus_robin", cardId: "pm_robin" };
  const split = (over: Partial<TeeBookingRequest> = {}) =>
    request({
      date: day,
      payChoice: "share",
      bookerType: "adult",
      partnerEmails: ["kim@example.com", "Lou@Example.com", "robin@example.com"],
      ...over,
    });

  async function reserved(over: Partial<TeeBookingRequest> = {}) {
    await startTeeCheckout(ctx(), split(over));
    const checkout = payments.opened.at(-1)!;
    return (await teePaymentPaid(ctx(), checkout.bookingId, `pi_${checkout.id}`, card))!;
  }

  async function partnerPays(
    booking: Awaited<ReturnType<typeof reserved>>,
    choice: Parameters<typeof startSharePayment>[2]["choice"],
    who = "kim",
    at = now,
  ) {
    await startSharePayment(ctx(at), booking, {
      choice,
      name: who,
      email: `${who}@example.com`,
    });
    const checkout = payments.opened.at(-1)!;
    return teePaymentPaid(ctx(at), checkout.bookingId, `pi_${checkout.id}`);
  }

  it("charges the booker their share now, agreeing to the rest on their card later", async () => {
    await startTeeCheckout(ctx(), split());
    const checkout = payments.opened[0]!;
    expect(checkout.priceCents).toBe(3900);
    expect(checkout.saveCard).toBe(
      "If your playing partners haven't paid by Wed 23 Dec, 9:04 am, we'll charge the rest ($71) to this card.",
    );
    const booking = (await teePaymentPaid(ctx(), checkout.bookingId, "pi_b", card))!;
    expect(booking).toMatchObject({
      status: "booked",
      payBy: deadline,
      paidCents: 3900,
      appliedCents: 3900,
      cardId: "pm_robin",
      partnerEmails: ["kim@example.com", "lou@example.com"],
    });
    expect(mail.take()).toEqual([
      expect.stringMatching(/^robin@example\.com: Reserved: Sample Park Golf Course, Thu 24 Dec/),
      expect.stringMatching(
        /^kim@example\.com: Robin Lee booked golf: pay your share by Wed 23 Dec/,
      ),
      expect.stringMatching(
        /^lou@example\.com: Robin Lee booked golf: pay your share by Wed 23 Dec/,
      ),
      expect.stringMatching(/^proshop@sample\.test: Online booking: Thu 24 Dec/),
    ]);
  });

  it("takes a custom amount, and a full one without keeping the card", async () => {
    await expect(
      startTeeCheckout(ctx(), split({ payChoice: "custom", customCents: 50 })),
    ).rejects.toThrow("Pay at least $1.");
    await startTeeCheckout(ctx(), split({ payChoice: "custom", customCents: 11000 }));
    const all = payments.opened.at(-1)!;
    expect([all.priceCents, all.saveCard]).toEqual([11000, undefined]);
    const booking = (await teePaymentPaid(ctx(), all.bookingId, "pi_all"))!;
    expect([booking.payBy, booking.confirmedAt]).toEqual([null, now]);
  });

  it("makes bookings inside the deadline pay in full", async () => {
    // 9:04 today: the free cancellation time has already passed.
    await expect(startTeeCheckout(ctx(), split({ date }))).rejects.toThrow(
      "too close to the tee time to split",
    );
  });

  it("lets partners pay shares by link until it's paid, then confirms and lets go of the card", async () => {
    const booking = await reserved();
    mail.take();
    const afterKim = (await partnerPays(booking, { kind: "shares", player: "adult", count: 1 }))!;
    expect(payments.opened.at(-1)!.successUrl).toBe(
      `${site}/pay/${booking.shareToken}?paid=${payments.opened.at(-1)!.bookingId}`,
    );
    expect([afterKim.appliedCents, afterKim.payBy]).toEqual([7800, deadline]);
    const afterLou = (await partnerPays(afterKim, { kind: "rest" }, "lou"))!;
    expect(afterLou).toMatchObject({ payBy: null, confirmedAt: now, cardId: null });
    expect(afterLou.appliedCents).toBe(11000);
    expect(payments.moves).toEqual(["forget pm_robin"]);
    expect(mail.take()).toEqual([
      "kim@example.com: Paid: $39 towards golf at Sample Park Golf Course",
      "lou@example.com: Paid: $32 towards golf at Sample Park Golf Course",
      expect.stringMatching(/^robin@example\.com: Confirmed: Sample Park Golf Course/),
    ]);
    await expect(
      startSharePayment(ctx(), afterLou, {
        choice: { kind: "rest" },
        name: "Lou",
        email: "lou@example.com",
      }),
    ).rejects.toThrow("doesn't need any more payments");
  });

  it("gives back straight away anything paid over the total", async () => {
    const booking = await reserved();
    // Two partners open the page at once, each paying the rest.
    await startSharePayment(ctx(), booking, {
      choice: { kind: "rest" },
      name: "Kim",
      email: "kim@example.com",
    });
    const kim = payments.opened.at(-1)!;
    await startSharePayment(ctx(), booking, {
      choice: { kind: "rest" },
      name: "Lou",
      email: "lou@example.com",
    });
    const lou = payments.opened.at(-1)!;
    await teePaymentPaid(ctx(), kim.bookingId, "pi_kim");
    const after = (await teePaymentPaid(ctx(), lou.bookingId, "pi_lou"))!;
    expect(payments.moves).toEqual([
      "forget pm_robin",
      `refund pi_lou 7100 tee-refund-${lou.bookingId}-0-7100`,
    ]);
    expect([after.paidCents, after.refundCents, after.appliedCents]).toEqual([18100, 7100, 11000]);
    expect((await teeRefundsFor(handle.db, booking.id)).map((r) => r.reason)).toEqual([
      "Paid more than was owing",
    ]);
  });

  it("reminds everyone the day before, then charges the rest to the booker's card", async () => {
    const booking = await reserved();
    await partnerPays(booking, { kind: "shares", player: "senior", count: 1 }, "lou");
    mail.take();
    const dayBefore = new Date(deadline.getTime() - 23 * 3_600_000);
    expect(await settleSplitTeeBookings(ctx(dayBefore))).toMatchObject({ reminded: 1, charged: 0 });
    // Lou has paid, so only Robin and Kim hear.
    expect(mail.take()).toEqual(
      [
        "robin@example.com: $39 to pay by Wed 23 Dec, 9:04 am: golf at Sample Park Golf Course",
        "kim@example.com: $39 to pay by Wed 23 Dec, 9:04 am: golf at Sample Park Golf Course",
      ].map((s) => expect.stringMatching(s.replace(/[$.]/g, "\\$&").replace(" am", "\\s?am"))),
    );
    expect((await settleSplitTeeBookings(ctx(dayBefore))).reminded).toBe(0);

    const at = new Date(deadline.getTime() + 60_000);
    expect(await settleSplitTeeBookings(ctx(at))).toMatchObject({ charged: 1 });
    expect(payments.charges[0]).toMatchObject({
      customerId: "cus_robin",
      cardId: "pm_robin",
      amountCents: 3900,
      accountId: "acct_1Qsample",
    });
    expect(payments.moves).toEqual(["charge pm_robin 3900", "forget pm_robin"]);
    const done = (await teeBookingById(handle.db, booking.id))!;
    expect(done).toMatchObject({ payBy: null, appliedCents: 11000, cardId: null });
    expect(
      (await teePaymentsFor(handle.db, booking.id)).map((p) => [p.role, p.amountCents]),
    ).toEqual([
      ["booker", 3900],
      ["partner", 3200],
      ["card", 3900],
    ]);
    expect(mail.take()).toEqual([
      expect.stringMatching(/^robin@example\.com: Confirmed: Sample Park Golf Course/),
    ]);
    expect((await settleSplitTeeBookings(ctx(at))).charged).toBe(0);
  });

  it("gives the booker 12 hours when the card is declined, then cancels and refunds everyone", async () => {
    const booking = await reserved();
    await partnerPays(booking, { kind: "shares", player: "adult", count: 1 });
    mail.take();
    payments.declineCards = true;
    const at = new Date(deadline.getTime() + 60_000);
    expect(await settleSplitTeeBookings(ctx(at))).toMatchObject({ declined: 1 });
    const owing = (await teeBookingById(handle.db, booking.id))!;
    expect(owing).toMatchObject({ status: "booked", cardDeclinedAt: at });
    expect(owing.payBy).toEqual(new Date(at.getTime() + 12 * 3_600_000));
    expect(mail.take()).toEqual([
      "robin@example.com: Action needed: $32 to pay for golf at Sample Park Golf Course",
      expect.stringMatching(/^proshop@sample\.test: Card declined: \$32 owing/),
    ]);
    // Still not paid 12 hours later.
    const later = new Date(at.getTime() + 12 * 3_600_000 + 60_000);
    expect(await settleSplitTeeBookings(ctx(later))).toMatchObject({ cancelled: 1 });
    const gone = (await teeBookingById(handle.db, booking.id))!;
    expect([gone.status, gone.refundCents, gone.cardId]).toEqual(["cancelled", 7800, null]);
    expect(payments.moves.filter((m) => m.startsWith("refund"))).toHaveLength(2);
    expect(mail.take()).toEqual([
      expect.stringMatching(/^robin@example\.com: Booking cancelled/),
      expect.stringMatching(/^kim@example\.com: Booking cancelled/),
      expect.stringMatching(/^proshop@sample\.test: Cancelled, not paid/),
    ]);
  });

  it("lets the booker pay the rest after a decline, which confirms it", async () => {
    const booking = await reserved();
    payments.declineCards = true;
    const at = new Date(deadline.getTime() + 60_000);
    await settleSplitTeeBookings(ctx(at));
    const owing = (await teeBookingById(handle.db, booking.id))!;
    const paid = (await partnerPays(owing, { kind: "rest" }, "robin", at))!;
    expect(paid).toMatchObject({ payBy: null, appliedCents: 11000 });
    expect(
      (await settleSplitTeeBookings(ctx(new Date(at.getTime() + 13 * 3_600_000)))).cancelled,
    ).toBe(0);
  });

  it("refunds everyone when the booker cancels in time, and forgets the card", async () => {
    const booking = await reserved();
    await partnerPays(booking, { kind: "custom", cents: 2000 });
    mail.take();
    payments.moves = [];
    const cancelled = (await cancelTeeBookingByGolfer(
      ctx(),
      (await teeBookingById(handle.db, booking.id))!,
    ))!;
    expect([cancelled.status, cancelled.refundCents, cancelled.cardId]).toEqual([
      "cancelled",
      5900,
      null,
    ]);
    expect(payments.moves.filter((m) => m.startsWith("refund"))).toHaveLength(2);
    expect(payments.moves.at(-1)).toBe("forget pm_robin");
    expect(mail.take()).toEqual([
      expect.stringMatching(/^robin@example\.com: Booking cancelled/),
      expect.stringMatching(/^kim@example\.com: Booking cancelled/),
      expect.stringMatching(/^proshop@sample\.test: Cancelled online/),
    ]);
  });

  it("confirms a reserved booking the club marks paid at the counter", async () => {
    const booking = await reserved();
    const done = (await teeBookingPaidAtCounter(ctx(), booking, true, {
      email: "pat@sample.test",
      role: "club",
    }))!;
    expect(done).toMatchObject({ payBy: null, cardId: null });
    expect(payments.moves).toEqual(["forget pm_robin"]);
    expect((await settleSplitTeeBookings(ctx(new Date(deadline.getTime() + 60_000)))).charged).toBe(
      0,
    );
  });

  it("refunds a club's part refund from the latest payments first", async () => {
    const booking = await reserved();
    await partnerPays(booking, { kind: "rest" }, "kim", new Date(now.getTime() + 60_000));
    payments.moves = [];
    const fresh = (await teeBookingById(handle.db, booking.id))!;
    await partRefundTeeBooking(ctx(), fresh, {
      amountCents: 8000,
      reason: "Rained off",
      by: "pat",
    });
    const [kimPayment] = (await teePaymentsFor(handle.db, booking.id)).filter(
      (p) => p.role === "partner",
    );
    expect(payments.moves).toEqual([
      `refund pi_${payments.opened.at(-1)!.id} 7100 tee-refund-${kimPayment!.id}-0-7100`,
      expect.stringMatching(/^refund pi_cs_t\d+ 900 tee-refund-/),
    ]);
  });

  it("counts each payment in the club's takings on the day it was paid", async () => {
    const booking = await reserved();
    const tomorrow = new Date(now.getTime() + 24 * 3_600_000);
    await partnerPays(booking, { kind: "rest" }, "kim", tomorrow);
    const days = await onlineTakings(handle.db, club.id, date, addPerthDays(date, 1));
    expect(days.map((d) => [d.date, d.bookings, d.paidCents])).toEqual([
      [date, 1, 3900],
      [addPerthDays(date, 1), 0, 7100],
    ]);
  });
});
