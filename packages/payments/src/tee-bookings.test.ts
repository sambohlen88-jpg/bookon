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
  teeBookingById,
  teeBookingsForDay,
  teeRefundsFor,
  type Club,
  type DbHandle,
} from "@bookon/db";
import type { EmailMessage, Mailer } from "@bookon/email";
import { BookingProblem, type PaymentContext } from "./context";
import { handlePaymentEvent } from "./events";
import type { CheckoutInput, CheckoutState, PaymentProvider, RefundOptions } from "./provider";
import {
  abandonTeeCheckout,
  cancelTeeBookingByClub,
  cancelTeeBookingByGolfer,
  checkTeeCheckout,
  clubTakesTeeBookings,
  partRefundTeeBooking,
  startTeeCheckout,
  teeBookingPaid,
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

async function paidBooking(over: Partial<TeeBookingRequest> = {}) {
  await startTeeCheckout(ctx(), request(over));
  const checkout = payments.opened.at(-1)!;
  return (await teeBookingPaid(ctx(), checkout.bookingId, `pi_${checkout.id}`))!;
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

    const held = (await teeBookingById(handle.db, checkout.bookingId))!;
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
    expect(await teeBookingPaid(ctx(), booking.id, booking.paymentId!)).toBeNull();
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
    expect((await teeBookingById(handle.db, first.bookingId))!.status).toBe("booked");

    await startTeeCheckout(ctx(), request({ time: "10:08" }));
    const second = payments.opened[1]!;
    payments.states.set(second.id, { status: "complete", paymentId: "pi_2" });
    const back = await checkTeeCheckout(
      ctx(),
      (await teeBookingById(handle.db, second.bookingId))!,
    );
    expect(back.status).toBe("booked");
  });

  it("frees the spots when the golfer leaves, closing the checkout", async () => {
    await startTeeCheckout(ctx(), request());
    const checkout = payments.opened[0]!;
    await abandonTeeCheckout(ctx(), (await teeBookingById(handle.db, checkout.bookingId))!);
    expect(payments.moves).toEqual([`expire ${checkout.id}`]);
    expect((await teeBookingById(handle.db, checkout.bookingId))!.status).toBe("abandoned");
    // The time is free again.
    await startTeeCheckout(ctx(), request({ players: { adult: 4 } }));
  });

  it("lets go of holds that ran out", async () => {
    await startTeeCheckout(ctx(), request());
    const checkout = payments.opened[0]!;
    expect((await tidyTeeBookings(ctx())).released).toBe(0);
    const later = new Date(now.getTime() + 31 * 60_000);
    expect((await tidyTeeBookings(ctx(later))).released).toBe(1);
    expect((await teeBookingById(handle.db, checkout.bookingId))!.status).toBe("abandoned");
  });

  it("books a late payment if there's still room, and refunds it if not", async () => {
    const later = new Date(now.getTime() + 31 * 60_000);
    await startTeeCheckout(ctx(), request());
    const first = payments.opened[0]!;
    await tidyTeeBookings(ctx(later));
    expect((await teeBookingPaid(ctx(later), first.bookingId, "pi_late1"))!.status).toBe("booked");

    await startTeeCheckout(ctx(), request({ time: "10:08", players: { adult: 4 } }));
    const second = payments.opened[1]!;
    await tidyTeeBookings(ctx(later));
    // Someone else takes 10:08 meanwhile.
    await paidBooking({ time: "10:08", players: { adult: 4 }, email: "other@example.com" });
    mail.take();
    expect(await teeBookingPaid(ctx(later), second.bookingId, "pi_late2")).toBeNull();
    expect(payments.moves.at(-1)).toBe(`refund pi_late2 15600 tee-late-${second.bookingId}`);
    const gone = (await teeBookingById(handle.db, second.bookingId))!;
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
    expect(payments.moves).toEqual([
      `refund ${booking.paymentId} ${booking.paidCents} tee-refund-${booking.id}-0-${booking.paidCents}`,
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
