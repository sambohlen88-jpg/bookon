import { describe, expect, it } from "vitest";
import {
  bookerPayment,
  canSplit,
  laterChargeNote,
  parseAmountCents,
  partnerPayment,
} from "./split-pay";
import type { PriceLine } from "./tee-sheet";

const now = new Date("2026-12-20T01:00:00Z");
const lines: PriceLine[] = [
  { player: "adult", count: 3, unitCents: 3900 },
  { player: "senior", count: 1, unitCents: 3000 },
];

describe("split payments (Milestone 32)", () => {
  it("only splits a group with time before the deadline", () => {
    const tomorrow = new Date("2026-12-21T01:00:00Z");
    expect(canSplit(4, tomorrow, now)).toBe(true);
    expect(canSplit(1, tomorrow, now)).toBe(false);
    expect(canSplit(4, new Date("2026-12-20T02:00:00Z"), now)).toBe(false);
    expect(canSplit(4, new Date("2026-12-19T01:00:00Z"), now)).toBe(false);
  });

  it("works out what the booker pays now", () => {
    const input = { totalCents: 14700, bookerShareCents: 3900, customCents: null };
    expect(bookerPayment("full", input)).toEqual({ cents: 14700 });
    expect(bookerPayment("share", input)).toEqual({ cents: 3900 });
    expect(bookerPayment("custom", input)).toMatchObject({ problem: expect.any(String) });
    expect(bookerPayment("custom", { ...input, customCents: 50 })).toEqual({
      problem: "Pay at least $1.",
    });
    expect(bookerPayment("custom", { ...input, customCents: 20000 })).toEqual({
      problem: "The most you can pay is $147.",
    });
    expect(bookerPayment("custom", { ...input, customCents: 5000 })).toEqual({ cents: 5000 });
  });

  it("works out what a partner pays, never more than what's owing", () => {
    const booking = { lines, owingCents: 6900 };
    expect(partnerPayment({ kind: "rest" }, booking)).toEqual({ cents: 6900 });
    expect(partnerPayment({ kind: "shares", player: "adult", count: 1 }, booking)).toEqual({
      cents: 3900,
    });
    expect(partnerPayment({ kind: "shares", player: "adult", count: 2 }, booking)).toEqual({
      cents: 6900,
    });
    expect(partnerPayment({ kind: "shares", player: "junior", count: 1 }, booking)).toMatchObject({
      problem: expect.any(String),
    });
    expect(partnerPayment({ kind: "custom", cents: 7000 }, booking)).toEqual({
      problem: "There's only $69 left to pay.",
    });
    expect(partnerPayment({ kind: "custom", cents: 2000 }, booking)).toEqual({ cents: 2000 });
    expect(partnerPayment({ kind: "rest" }, { lines, owingCents: 0 })).toMatchObject({
      problem: "This booking is already paid.",
    });
  });

  it("reads amounts and words the later charge", () => {
    expect(parseAmountCents("$20.50")).toBe(2050);
    expect(parseAmountCents("20")).toBe(2000);
    expect(parseAmountCents("abc")).toBeNull();
    expect(laterChargeNote(new Date("2027-01-01T23:30:00Z"), 10800)).toBe(
      "If your playing partners haven't paid by Sat 2 Jan, 7:30 am, we'll charge the rest ($108) to this card.",
    );
  });
});
