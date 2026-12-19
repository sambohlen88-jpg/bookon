import {
  eachPerthDate,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  perthDate,
  perthToUtc,
} from "@bookon/core";
import type { AlertMatch, SearchParams } from "@bookon/db";
import type { EmailMessage } from "./mailer";

/** The sender details every BookOn email ends with (Spam Act 2003: identify the sender). */
export const SENDER = "BookOn · Perth, Western Australia · info@bookon.au";

export function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function layout(body: string, footer: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f3f6f4;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#14211a">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
<p style="font-size:20px;font-weight:700;color:#1f6f43;margin:0 0 16px">BookOn</p>
<div style="background:#fff;border-radius:12px;padding:20px">${body}</div>
<p style="font-size:12px;color:#5b6b62;line-height:1.5;margin:16px 4px">${footer}</p>
</div></body></html>`;
}

export function button(href: string, label: string): string {
  return `<a href="${escape(href)}" style="display:inline-block;background:#1f6f43;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${escape(label)}</a>`;
}

/** "123 456", easier to read and type. */
function spacedCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** The sign-in email: a link, and a 6-digit code for when the link opens in another browser (Milestone 31). */
export function signInEmail(to: string, link: string, code: string): EmailMessage {
  const note =
    "The link and code work once and expire in 15 minutes. If you didn't ask for them, you can ignore this email.";
  return {
    to,
    subject: `${spacedCode(code)} is your BookOn sign-in code`,
    text: [
      "Here's your link to sign in to BookOn:",
      "",
      link,
      "",
      `Or type this code on the sign-in page: ${spacedCode(code)}`,
      "",
      note,
      "",
      SENDER,
    ].join("\n"),
    html: layout(
      `<p style="margin:0 0 16px">Here's your link to sign in to BookOn.</p>
<p style="margin:0 0 16px">${button(link, "Sign in to BookOn")}</p>
<p style="margin:0 0 4px">Or type this code on the sign-in page:</p>
<p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:4px">${spacedCode(code)}</p>
<p style="margin:0;font-size:14px;color:#5b6b62">${escape(note)}</p>`,
      escape(SENDER),
    ),
  };
}

/** A code to confirm it's them before a refund or a payment setting (Milestone 31). */
export function checkCodeEmail(to: string, code: string): EmailMessage {
  const note =
    "It works once and expires in 15 minutes. If you didn't ask for it, someone may be using your BookOn account: sign out everywhere from your account page.";
  return {
    to,
    subject: `${spacedCode(code)} is your BookOn confirmation code`,
    text: [`Type this code to confirm it's you: ${spacedCode(code)}`, "", note, "", SENDER].join(
      "\n",
    ),
    html: layout(
      `<p style="margin:0 0 4px">Type this code to confirm it's you:</p>
<p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:4px">${spacedCode(code)}</p>
<p style="margin:0;font-size:14px;color:#5b6b62">${escape(note)}</p>`,
      escape(SENDER),
    ),
  };
}

/** "Sun 18 Oct · 6:00 am to 12:00 pm · 2 players · 18 holes". */
export function describeSearch(params: SearchParams): string {
  const days =
    params.dateFrom === params.dateTo
      ? formatPerthDay(params.dateFrom)
      : `${formatPerthDay(params.dateFrom)} to ${formatPerthDay(params.dateTo)}`;
  const anyTime = params.timeFrom === "05:00" && params.timeTo === "20:00";
  const time = anyTime
    ? "any time"
    : `${formatPerthTime(perthToUtc("2026-01-01", params.timeFrom))} to ${formatPerthTime(perthToUtc("2026-01-01", params.timeTo))}`;
  const players = `${params.players} ${params.players === 1 ? "player" : "players"}`;
  const holes = params.holes ? `${params.holes} holes` : "9 or 18 holes";
  const where = params.near ? ` · within ${params.near.withinKm} km of you` : "";
  return `${days} · ${time} · ${players} · ${holes}${where}`;
}

/** Slots listed in one email. The rest are behind "see all". */
const MAX_LISTED = 20;

export interface AlertEmailInput {
  to: string;
  filters: SearchParams;
  /** Each match with its tracked /go link. */
  matches: (AlertMatch & { href: string })[];
  searchUrl: string;
  manageUrl: string;
}

export function alertEmail(input: AlertEmailInput): EmailMessage {
  const { matches } = input;
  const courseNames = [...new Set(matches.map((m) => m.course.name))];
  const subject =
    matches.length === 1
      ? `New tee time: ${courseNames[0]}, ${formatPerthDay(perthDate(matches[0]!.teeTime.startTime))} ${formatPerthTime(matches[0]!.teeTime.startTime)}`
      : `${matches.length} new tee times at ${courseNames.length === 1 ? courseNames[0] : `${courseNames.length} courses`}`;

  const listed = matches.slice(0, MAX_LISTED);
  const more = matches.length - listed.length;
  const line = (m: AlertMatch) => {
    const t = m.teeTime;
    const price = t.priceCents === null ? "price at club" : formatPrice(t.priceCents);
    return `${formatPerthDay(perthDate(t.startTime))} ${formatPerthTime(t.startTime)} · ${m.course.name} · ${t.holes} holes · ${t.spotsAvailable} ${t.spotsAvailable === 1 ? "spot" : "spots"} · ${price}`;
  };

  const footerText = [
    "You're getting this because you set up a BookOn alert for:",
    describeSearch(input.filters),
    `Pause or stop this alert: ${input.manageUrl}`,
    "",
    SENDER,
  ].join("\n");

  return {
    to: input.to,
    subject,
    text: [
      "New tee times match your alert. Book quickly: they go fast.",
      "",
      ...listed.flatMap((m) => [line(m), `Book: ${m.href}`, ""]),
      ...(more > 0
        ? [`And ${more} more: ${input.searchUrl}`, ""]
        : [`See them all: ${input.searchUrl}`, ""]),
      footerText,
    ].join("\n"),
    html: layout(
      `<p style="margin:0 0 16px">New tee times match your alert. Book quickly: they go fast.</p>
<table role="presentation" style="width:100%;border-collapse:collapse">
${listed
  .map(
    (
      m,
    ) => `<tr><td style="padding:10px 0;border-top:1px solid #d9e2dc;font-size:14px">${escape(line(m))}</td>
<td style="padding:10px 0 10px 12px;border-top:1px solid #d9e2dc;text-align:right"><a href="${escape(m.href)}" style="color:#1f6f43;font-weight:600">Book</a></td></tr>`,
  )
  .join("\n")}
</table>
<p style="margin:16px 0 0">${button(input.searchUrl, more > 0 ? `See all ${matches.length} times` : "See them on BookOn")}</p>`,
      `You're getting this because you set up a BookOn alert for ${escape(describeSearch(input.filters))}.<br>
<a href="${escape(input.manageUrl)}" style="color:#5b6b62">Pause or stop this alert</a><br>${escape(SENDER)}`,
    ),
    sender: "alerts",
  };
}

/** The /search link for an alert's filters, so "see all" opens the same search. */
export function searchUrlFor(site: string, params: SearchParams): string {
  const span = eachPerthDate(params.dateFrom, params.dateTo).length;
  const days = [1, 3, 7, 14].find((d) => d >= span) ?? 14;
  const query = new URLSearchParams({
    date: params.dateFrom,
    days: String(days),
    from: params.timeFrom,
    to: params.timeTo,
    players: String(params.players),
    holes: params.holes ? String(params.holes) : "any",
  });
  for (const slug of params.courseSlugs ?? []) query.append("course", slug);
  // Near me alerts (Milestone 28) open the search near the same place.
  if (params.near) {
    query.set("lat", String(params.near.latitude));
    query.set("lon", String(params.near.longitude));
    query.set("within", String(params.near.withinKm));
  }
  return `${site}/search?${query}`;
}

/**
 * An email with a greeting, paragraphs, a table of details and a button: the
 * shape most BookOn emails take (events, match play, news, the weekly summary).
 */
export function detailMessage(input: {
  to: string;
  subject: string;
  greeting: string;
  paragraphs: (string | null | undefined | false)[];
  details?: [string, string | null | undefined][];
  link?: { href: string; label: string };
  /** Smaller links under the button, such as "Add to calendar". */
  links?: { href: string; label: string }[];
  after?: (string | null | undefined | false)[];
}): EmailMessage {
  const clean = (list: (string | null | undefined | false)[] = []) =>
    list.filter((p): p is string => Boolean(p));
  const paragraphs = clean(input.paragraphs);
  const after = clean(input.after);
  const details = (input.details ?? []).filter((d): d is [string, string] => Boolean(d[1]));
  return {
    to: input.to,
    subject: input.subject,
    text: [
      input.greeting,
      "",
      ...paragraphs.flatMap((p) => [p, ""]),
      ...(details.length ? [...details.map(([k, v]) => `${k}: ${v}`), ""] : []),
      ...(input.link ? [`${input.link.label}: ${input.link.href}`, ""] : []),
      ...(input.links ?? []).flatMap((l) => [`${l.label}: ${l.href}`, ""]),
      ...after.flatMap((p) => [p, ""]),
      SENDER,
    ].join("\n"),
    html: layout(
      `<p style="margin:0 0 16px">${escape(input.greeting)}</p>
${paragraphs.map((p) => `<p style="margin:0 0 16px">${escape(p)}</p>`).join("\n")}
${
  details.length
    ? `<table style="margin:0 0 16px;border-collapse:collapse;font-size:15px">${details
        .map(
          ([k, v]) =>
            `<tr><td style="padding:2px 12px 2px 0;color:#5b6b62;vertical-align:top">${escape(k)}</td><td style="padding:2px 0">${escape(v)}</td></tr>`,
        )
        .join("")}</table>`
    : ""
}
${input.link ? `<p style="margin:0 0 16px">${button(input.link.href, input.link.label)}</p>` : ""}
${
  input.links?.length
    ? `<p style="margin:0 0 16px;font-size:15px">${input.links
        .map((l) => `<a href="${escape(l.href)}" style="color:#1f6f43">${escape(l.label)}</a>`)
        .join(" &middot; ")}</p>`
    : ""
}
${after.map((p) => `<p style="margin:0 0 16px;font-size:14px;color:#5b6b62">${escape(p)}</p>`).join("\n")}`,
      escape(SENDER),
    ),
  };
}

/** "Sat 24 Oct, 9:00 am", for when a booking or event starts. */
export function bookingWhen(start: Date): string {
  return `${formatPerthDay(perthDate(start))}, ${formatPerthTime(start)}`;
}
