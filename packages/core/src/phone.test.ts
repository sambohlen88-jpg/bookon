import { describe, expect, it } from "vitest";
import { formatAuPhone, normaliseAuPhone } from "./phone";

describe("Australian phone numbers", () => {
  it("reads and writes them", () => {
    expect(normaliseAuPhone("0491 570 156")).toBe("+61491570156");
    expect(normaliseAuPhone("+61 491 570 156")).toBe("+61491570156");
    expect(normaliseAuPhone("(08) 9123 4567")).toBe("+61891234567");
    expect(normaliseAuPhone("12345")).toBeNull();
    expect(formatAuPhone("+61491570156")).toBe("0491 570 156");
    expect(formatAuPhone("+61891234567")).toBe("(08) 9123 4567");
  });
});
