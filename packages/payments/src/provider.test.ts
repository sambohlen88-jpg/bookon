import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import {
  PRACTICE_CARD,
  PRACTICE_DECLINED_CARD,
  PaymentError,
  PracticePayments,
  StripePayments,
  usableAccount,
} from "./provider";

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/stripe/${name}.json`, import.meta.url), "utf8");

interface Call {
  method: string;
  path: string;
  body: URLSearchParams;
  idempotencyKey: string | null;
}

/** Answers Stripe's API from saved responses, keyed by "METHOD /path", and records each request. */
function fakeStripe(responses: Record<string, string | { status: number; body: string }>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    calls.push({
      method,
      path: url.pathname,
      body: new URLSearchParams(typeof init?.body === "string" ? init.body : ""),
      idempotencyKey: headers.get("idempotency-key"),
    });
    const answer = responses[`${method} ${url.pathname}`];
    if (answer === undefined) throw new Error(`No saved response for ${method} ${url.pathname}`);
    const { status, body } = typeof answer === "string" ? { status: 200, body: answer } : answer;
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, stripe: new StripePayments("sk_test_123", "whsec_test", fetchImpl) };
}

describe("StripePayments", () => {
  it("opens a checkout that charges the card, pays the club and keeps the fee", async () => {
    const { calls, stripe } = fakeStripe({
      "POST /v1/checkout/sessions": fixture("checkout-session-open"),
    });
    const expiresAt = new Date("2026-10-18T02:30:00Z");
    const result = await stripe.createCheckout({
      bookingId: "booking-id",
      description: "Spring Ambrose at Collier Park, Sat 24 Oct, 9:00 am (4 players)",
      priceCents: 9000,
      feeCents: 250,
      accountId: "acct_1QclubCollier",
      email: "golfer@example.com",
      successUrl: "http://localhost:3000/entries/abc?paid=1",
      cancelUrl: "http://localhost:3000/competitions/spring-ambrose",
      expiresAt,
    });
    expect(result).toEqual({
      id: "cs_test_a1entry",
      url: "https://checkout.stripe.com/c/pay/cs_test_a1entry",
    });
    const { body, idempotencyKey } = calls[0]!;
    expect(body.get("mode")).toBe("payment");
    expect(body.get("payment_intent_data[capture_method]")).toBe("automatic");
    expect(body.get("payment_intent_data[application_fee_amount]")).toBe("250");
    expect(body.get("payment_intent_data[transfer_data][destination]")).toBe("acct_1QclubCollier");
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("9000");
    expect(body.get("line_items[0][price_data][currency]")).toBe("aud");
    expect(body.get("line_items[1][price_data][unit_amount]")).toBe("250");
    expect(body.get("line_items[1][price_data][product_data][name]")).toBe("BookOn booking fee");
    expect(body.get("expires_at")).toBe(String(expiresAt.getTime() / 1000));
    expect(body.get("customer_email")).toBe("golfer@example.com");
    expect(idempotencyKey).toBe("checkout-booking-id");
  });

  it("reads whether a checkout was paid", async () => {
    const open = fakeStripe({
      "GET /v1/checkout/sessions/cs_test_a1entry": fixture("checkout-session-open"),
    });
    expect(await open.stripe.checkout("cs_test_a1entry")).toEqual({
      status: "open",
      paymentId: null,
      card: null,
    });
    const paid = fakeStripe({
      "GET /v1/checkout/sessions/cs_test_a1entry": fixture("checkout-session-complete"),
    });
    expect(await paid.stripe.checkout("cs_test_a1entry")).toEqual({
      status: "complete",
      paymentId: "pi_3Qentry",
      card: null,
    });
  });

  it("keeps the booker's card when a split checkout asks it to (Milestone 32)", async () => {
    const { calls, stripe } = fakeStripe({
      "POST /v1/checkout/sessions": fixture("checkout-session-open"),
      "GET /v1/checkout/sessions/cs_test_b1split": fixture("checkout-session-saved-card"),
    });
    const note =
      "If your playing partners haven't paid by Wed 23 Dec, 9:04 am, we'll charge the rest ($71) to this card.";
    await stripe.createCheckout({
      bookingId: "payment-row-id",
      description: "Green fees at Sample Park, your part",
      priceCents: 3900,
      feeCents: 0,
      accountId: "acct_1Qsample",
      email: "robin@example.com",
      successUrl: "http://localhost:3000/booking/abc?paid=1",
      cancelUrl: "http://localhost:3000/book/sample-park",
      expiresAt: new Date("2026-12-20T02:30:00Z"),
      saveCard: note,
    });
    const { body } = calls[0]!;
    expect(body.get("customer_creation")).toBe("always");
    expect(body.get("payment_intent_data[setup_future_usage]")).toBe("off_session");
    expect(body.get("custom_text[submit][message]")).toBe(note);
    expect(body.get("payment_intent_data[application_fee_amount]")).toBeNull();

    expect(await stripe.checkout("cs_test_b1split")).toEqual({
      status: "complete",
      paymentId: "pi_3Qbooker",
      card: { customerId: "cus_Qrobin", cardId: "pm_1Qrobincard" },
    });
    expect(calls[1]!.path).toBe("/v1/checkout/sessions/cs_test_b1split");
  });

  it("charges a saved card with the golfer away, and hears a decline as an answer", async () => {
    const charge = {
      customerId: "cus_Qrobin",
      cardId: "pm_1Qrobincard",
      amountCents: 7100,
      accountId: "acct_1Qsample",
      description: "The rest of the green fees",
      reference: "card-payment-row-id",
      key: "tee-card-b1-3900",
    };
    const ok = fakeStripe({ "POST /v1/payment_intents": fixture("payment-intent-off-session") });
    expect(await ok.stripe.chargeSavedCard(charge)).toEqual({
      ok: true,
      paymentId: "pi_3Qcardrest",
    });
    const { body, idempotencyKey } = ok.calls[0]!;
    expect(body.get("off_session")).toBe("true");
    expect(body.get("confirm")).toBe("true");
    expect(body.get("customer")).toBe("cus_Qrobin");
    expect(body.get("payment_method")).toBe("pm_1Qrobincard");
    expect(body.get("amount")).toBe("7100");
    expect(body.get("transfer_data[destination]")).toBe("acct_1Qsample");
    expect(body.get("application_fee_amount")).toBeNull();
    expect(idempotencyKey).toBe("tee-card-b1-3900");

    const declined = fakeStripe({
      "POST /v1/payment_intents": { status: 402, body: fixture("error-card-declined") },
    });
    expect(await declined.stripe.chargeSavedCard(charge)).toEqual({
      ok: false,
      reason: "Your card has insufficient funds.",
    });
  });

  it("removes a saved card, and doesn't mind if it's already gone", async () => {
    const { calls, stripe } = fakeStripe({
      "POST /v1/payment_methods/pm_1Qrobincard/detach": fixture("payment-method-detached"),
    });
    await stripe.forgetCard("pm_1Qrobincard");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v1/payment_methods/pm_1Qrobincard/detach",
    ]);
    const gone = fakeStripe({
      "POST /v1/payment_methods/pm_1Qrobincard/detach": {
        status: 400,
        body: fixture("error-payment-method-gone"),
      },
    });
    await expect(gone.stripe.forgetCard("pm_1Qrobincard")).resolves.toBeUndefined();
  });

  it("practice cards work, or are declined, as the practice checkout chose", async () => {
    const practice = new PracticePayments("http://localhost:3000");
    const charge = {
      customerId: "practice_cus",
      amountCents: 7100,
      accountId: "practice_acct",
      description: "Rest",
      reference: "row",
      key: "k",
    };
    expect(await practice.chargeSavedCard({ ...charge, cardId: PRACTICE_CARD })).toMatchObject({
      ok: true,
    });
    expect(await practice.chargeSavedCard({ ...charge, cardId: PRACTICE_DECLINED_CARD })).toEqual({
      ok: false,
      reason: "Your card was declined.",
    });
  });

  it("charges, releases and refunds in full", async () => {
    const { calls, stripe } = fakeStripe({
      "POST /v1/payment_intents/pi_3Qentry/capture": fixture("payment-intent-captured"),
      "GET /v1/payment_intents/pi_3Qentry": fixture("payment-intent-held"),
      "POST /v1/payment_intents/pi_3Qentry/cancel": fixture("payment-intent-canceled"),
      "POST /v1/refunds": fixture("refund"),
    });
    await stripe.capture("pi_3Qentry");
    await stripe.release("pi_3Qentry");
    await stripe.refund("pi_3Qentry");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v1/payment_intents/pi_3Qentry/capture",
      "GET /v1/payment_intents/pi_3Qentry",
      "POST /v1/payment_intents/pi_3Qentry/cancel",
      "POST /v1/refunds",
    ]);
    const refund = calls[3]!.body;
    expect(refund.get("payment_intent")).toBe("pi_3Qentry");
    expect(refund.get("reverse_transfer")).toBe("true");
    expect(refund.get("refund_application_fee")).toBe("true");
  });

  it("refunds part of a payment by amount, with its own key and no fee refund", async () => {
    const { calls, stripe } = fakeStripe({ "POST /v1/refunds": fixture("refund") });
    await stripe.refund("pi_3Qentry", { amountCents: 2500, key: "tee-refund-b1-0-2500" });
    const { body, idempotencyKey } = calls[0]!;
    expect(body.get("amount")).toBe("2500");
    expect(body.get("reverse_transfer")).toBe("true");
    expect(body.get("refund_application_fee")).toBeNull();
    expect(idempotencyKey).toBe("tee-refund-b1-0-2500");
  });

  it("doesn't release a hold that's already gone", async () => {
    const { calls, stripe } = fakeStripe({
      "GET /v1/payment_intents/pi_3Qentry": fixture("payment-intent-canceled"),
    });
    await stripe.release("pi_3Qentry");
    expect(calls).toHaveLength(1);
  });

  it("turns Stripe's errors into a message people can read", async () => {
    const { stripe } = fakeStripe({
      "POST /v1/payment_intents/pi_3Qentry/capture": {
        status: 400,
        body: fixture("error-capture-canceled"),
      },
    });
    const error = await stripe.capture("pi_3Qentry").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaymentError);
    expect((error as Error).message).toBe(
      "Stripe couldn't charge the card. Please try again in a minute.",
    );
  });

  it("sets up Express accounts in Australia and reads when they're ready", async () => {
    const { calls, stripe } = fakeStripe({
      "POST /v1/accounts": fixture("account-new"),
      "POST /v1/account_links": fixture("account-link"),
      "GET /v1/accounts/acct_1QclubCollier": fixture("account-ready"),
    });
    expect(await stripe.createAccount({ email: "pro@club.test", name: "Collier Park" })).toBe(
      "acct_1QclubCollier",
    );
    expect(calls[0]!.body.get("type")).toBe("express");
    expect(calls[0]!.body.get("country")).toBe("AU");
    expect(calls[0]!.body.get("capabilities[transfers][requested]")).toBe("true");
    expect(
      await stripe.onboardingLink("acct_1QclubCollier", {
        returnUrl: "http://localhost:3000/club/abc/payments",
        refreshUrl: "http://localhost:3000/club/abc/payments?again=1",
      }),
    ).toBe("https://connect.stripe.com/setup/e/acct_1QclubCollier/abc123");
    expect(calls[1]!.body.get("type")).toBe("account_onboarding");
    expect(await stripe.accountReady("acct_1QclubCollier")).toBe(true);
  });

  it("only believes webhooks signed with BookOn's secret", () => {
    const { stripe } = fakeStripe({});
    const payload = JSON.stringify({
      id: "evt_1",
      object: "event",
      type: "checkout.session.completed",
      data: { object: JSON.parse(fixture("checkout-session-complete")) },
    });
    const signed = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test" });
    expect(stripe.readWebhook(payload, signed)).toEqual({
      type: "checkout.complete",
      checkoutId: "cs_test_a1entry",
      paymentId: "pi_3Qentry",
    });
    const forged = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_other" });
    expect(() => stripe.readWebhook(payload, forged)).toThrow();
    expect(() => stripe.readWebhook(payload, null)).toThrow(PaymentError);

    const account = JSON.stringify({
      id: "evt_2",
      object: "event",
      type: "account.updated",
      data: { object: JSON.parse(fixture("account-ready")) },
    });
    expect(
      stripe.readWebhook(
        account,
        Stripe.webhooks.generateTestHeaderString({ payload: account, secret: "whsec_test" }),
      ),
    ).toEqual({ type: "account.updated", accountId: "acct_1QclubCollier", ready: true });
  });
});

describe("usableAccount", () => {
  it("never mixes practice accounts with real Stripe", () => {
    const practice = new PracticePayments("http://localhost:3000");
    const { stripe } = fakeStripe({});
    expect(usableAccount(practice, "practice_acct_mia")).toBe(true);
    expect(usableAccount(practice, "acct_1QclubCollier")).toBe(false);
    expect(usableAccount(stripe, "practice_acct_mia")).toBe(false);
    expect(usableAccount(stripe, "acct_1QclubCollier")).toBe(true);
    expect(usableAccount(stripe, null)).toBe(false);
  });
});
