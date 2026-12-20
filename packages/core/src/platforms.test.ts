import { describe, expect, it } from "vitest";
import { PAUSED_PLATFORMS, hasLiveTimes, mayReadTimes, showsLiveTimes } from "./platforms";

describe("live platforms", () => {
  it("keeps MiClub paused", () => {
    expect(PAUSED_PLATFORMS).toContain("miclub");
    expect(hasLiveTimes("miclub")).toBe(false);
  });

  it("shows live times only for platforms BookOn reads", () => {
    expect(hasLiveTimes("quick18")).toBe(true);
    expect(hasLiveTimes("ygb")).toBe(true);
    expect(hasLiveTimes("manual")).toBe(false);
    expect(hasLiveTimes("chronogolf")).toBe(false);
  });
});

describe("course switches (Milestone 32)", () => {
  const off = { readTimes: false, bookonBooking: false };

  it("reads a club's times only with its permission", () => {
    expect(mayReadTimes({ platform: "quick18", ...off })).toBe(false);
    expect(mayReadTimes({ platform: "quick18", ...off, readTimes: true })).toBe(true);
    expect(showsLiveTimes({ platform: "quick18", ...off })).toBe(false);
  });

  it("never reads a paused platform, even with permission", () => {
    const miclub = { platform: "miclub" as const, ...off, readTimes: true };
    expect(mayReadTimes(miclub)).toBe(false);
    expect(showsLiveTimes(miclub)).toBe(false);
  });

  it("takes a BookOn club's times from BookOn, never from its old site", () => {
    const moved = { platform: "miclub" as const, readTimes: true, bookonBooking: true };
    expect(mayReadTimes(moved)).toBe(false);
    expect(showsLiveTimes(moved)).toBe(true);
    expect(showsLiveTimes({ platform: "manual", ...off, bookonBooking: true })).toBe(true);
  });
});
