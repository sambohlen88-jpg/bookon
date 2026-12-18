import { describe, expect, it } from "vitest";
import { checkTeeSheetSettings, DEFAULT_TEE_SHEET } from "@bookon/core";
import {
  clubSheetHref,
  readBlockForm,
  readBookingForm,
  readWeekForm,
  sheetDate,
  slotAnchor,
} from "./club-sheet";

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("club tee sheet forms", () => {
  it("reads a weekly pattern with closed days and a two-tee weekend", () => {
    const entries: Record<string, string> = {};
    for (const d of [1, 2, 3, 4, 5, 6]) {
      entries[`d${d}-open`] = "1";
      entries[`d${d}-t1-from`] = "06:00";
      entries[`d${d}-t1-to`] = "16:00";
      entries[`d${d}-t1-holes`] = "either";
      // The 10th tee's times are always in the form, but only count when ticked.
      entries[`d${d}-t10-from`] = "06:00";
      entries[`d${d}-t10-to`] = "08:00";
      entries[`d${d}-t10-holes`] = "18";
    }
    entries["d6-t10"] = "1";
    const week = readWeekForm(form(entries));
    expect(week["1"]).toEqual([{ tee: 1, from: "06:00", to: "16:00", holes: "either" }]);
    expect(week["6"]).toHaveLength(2);
    expect(week["6"]![1]).toEqual({ tee: 10, from: "06:00", to: "08:00", holes: "18" });
    expect(week["7"]).toEqual([]);
    const checked = checkTeeSheetSettings({ ...DEFAULT_TEE_SHEET, week });
    expect("settings" in checked).toBe(true);
  });

  it("reads a booking, defaulting odd tees to the 1st", () => {
    const b = readBookingForm(
      form({
        date: "2026-12-19",
        time: "07:04",
        tee: "7",
        holes: "18",
        players: "3",
        name: " Sam ",
        phone: "0400 000 000",
      }),
    );
    expect(b).toMatchObject({ tee: 1, holes: 18, players: 3, name: "Sam", email: "" });
    expect(readBookingForm(form({ tee: "10" })).tee).toBe(10);
  });

  it("ignores typed times on a whole-day block", () => {
    const whole = readBlockForm(
      form({ kind: "closed", dateFrom: "2026-12-25", wholeDay: "1", timeFrom: "06:00", tee: "" }),
    );
    expect(whole).toMatchObject({ timeFrom: null, timeTo: null, tee: null, dateTo: null });
    const part = readBlockForm(
      form({ kind: "competition", dateFrom: "2026-12-19", timeFrom: "06:30", tee: "10" }),
    );
    expect(part).toMatchObject({ timeFrom: "06:30", timeTo: null, tee: 10 });
  });

  it("links to a row on the day sheet", () => {
    expect(slotAnchor("07:04", 10)).toBe("t0704-10");
    expect(
      clubSheetHref("c1", "k1", "2026-12-19", { booked: "1" }, { time: "07:04", tee: 1 }),
    ).toBe("/club/c1/tee-sheet?course=k1&date=2026-12-19&booked=1&at=t0704-1");
    expect(sheetDate("nonsense", "2026-12-18")).toBe("2026-12-18");
    expect(sheetDate("2026-12-20", "2026-12-18")).toBe("2026-12-20");
  });
});
