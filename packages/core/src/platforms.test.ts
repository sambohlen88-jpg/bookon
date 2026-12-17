import { describe, expect, it } from "vitest";
import { PAUSED_PLATFORMS, hasLiveTimes } from "./platforms";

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
