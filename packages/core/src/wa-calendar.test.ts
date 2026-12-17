import { describe, expect, it } from "vitest";
import {
  DEFAULT_WA_CALENDAR,
  dayKind,
  formatPublicHolidays,
  formatSchoolHolidays,
  parsePublicHolidays,
  parseSchoolHolidays,
} from "./wa-calendar";

const cal = DEFAULT_WA_CALENDAR;

describe("dayKind", () => {
  it("knows WA public holidays, weekends and school holidays", () => {
    expect(dayKind("2026-12-25", cal)).toEqual({
      publicHoliday: "Christmas Day",
      weekend: false,
      schoolHoliday: "Summer school holidays",
    });
    expect(dayKind("2026-10-24", cal)).toEqual({
      publicHoliday: null,
      weekend: true,
      schoolHoliday: null,
    });
    expect(dayKind("2026-10-21", cal)).toEqual({
      publicHoliday: null,
      weekend: false,
      schoolHoliday: null,
    });
  });
});

describe("editing the calendar as text", () => {
  it("round-trips, and points out lines it can't read", () => {
    expect(parsePublicHolidays(formatPublicHolidays(cal.publicHolidays)).list).toEqual(
      cal.publicHolidays,
    );
    expect(parseSchoolHolidays(formatSchoolHolidays(cal.schoolHolidays)).list).toEqual(
      cal.schoolHolidays,
    );
    const read = parsePublicHolidays("2028-01-01 New Year's Day\n2028-02-30 Not a day\nrubbish");
    expect(read.list).toEqual([{ date: "2028-01-01", name: "New Year's Day" }]);
    expect(read.bad).toEqual(["2028-02-30 Not a day", "rubbish"]);
    expect(parseSchoolHolidays("2028-04-20 to 2028-04-10 Backwards").bad).toHaveLength(1);
  });
});
