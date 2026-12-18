import type { SessionHoles, Tee, TeeSession } from "@bookon/core";

/**
 * Helpers for the club's own tee sheet (Milestone 30): links between its
 * pages and reading its forms. Kept apart from `lib/tee-sheet.ts`, which is
 * the golfer's view of free times on bookon.au.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function sheetDate(text: string | undefined, today: string): string {
  return text && DATE.test(text) ? text : today;
}

/**
 * The day sheet for a course and date, opened at a time when given (`at`):
 * the sheet scrolls to that row and highlights it.
 */
export function clubSheetHref(
  clubId: string,
  courseId: string,
  date: string,
  extra: Record<string, string> = {},
  at?: { time: string; tee: number },
): string {
  const q = new URLSearchParams({
    course: courseId,
    date,
    ...extra,
    ...(at ? { at: slotAnchor(at.time, at.tee) } : {}),
  });
  return `/club/${clubId}/tee-sheet?${q}`;
}

/** The id of a row on the day sheet. */
export function slotAnchor(time: string, tee: number): string {
  return `t${time.replace(":", "")}-${tee}`;
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/** A staff booking form: when, how many and who. Checking happens in the database layer. */
export function readBookingForm(form: FormData) {
  return {
    date: text(form, "date"),
    time: text(form, "time"),
    tee: text(form, "tee") === "10" ? 10 : 1,
    holes: Number(text(form, "holes")),
    players: Number(text(form, "players")),
    name: text(form, "name"),
    otherNames: text(form, "otherNames"),
    phone: text(form, "phone"),
    email: text(form, "email"),
    notes: text(form, "notes"),
  };
}

function readHoles(value: string): SessionHoles {
  return value === "18" || value === "9" ? value : "either";
}

/** The weekly pattern from the setup form: d1 (Monday) to d7 (Sunday). */
export function readWeekForm(form: FormData): Record<string, TeeSession[]> {
  const week: Record<string, TeeSession[]> = {};
  for (let d = 1; d <= 7; d++) {
    const sessions: TeeSession[] = [];
    if (form.get(`d${d}-open`) === "1") {
      sessions.push({
        tee: 1 as Tee,
        from: text(form, `d${d}-t1-from`),
        to: text(form, `d${d}-t1-to`),
        holes: readHoles(text(form, `d${d}-t1-holes`)),
      });
      if (form.get(`d${d}-t10`) === "1")
        sessions.push({
          tee: 10 as Tee,
          from: text(form, `d${d}-t10-from`),
          to: text(form, `d${d}-t10-to`),
          holes: readHoles(text(form, `d${d}-t10-holes`)),
        });
    }
    week[String(d)] = sessions;
  }
  return week;
}

/** The block form. A whole-day block ignores any times typed. */
export function readBlockForm(form: FormData) {
  const wholeDay = form.get("wholeDay") === "1";
  const tee = text(form, "tee");
  return {
    dateFrom: text(form, "dateFrom"),
    dateTo: text(form, "dateTo") || null,
    timeFrom: wholeDay ? null : text(form, "timeFrom") || null,
    timeTo: wholeDay ? null : text(form, "timeTo") || null,
    tee: tee === "1" ? 1 : tee === "10" ? 10 : null,
    kind: text(form, "kind"),
    note: text(form, "note"),
  };
}
