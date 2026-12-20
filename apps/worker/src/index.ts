/**
 * BookOn background worker. Runs separately from the web app so slow club
 * fetches never slow the site (SPEC section 5).
 *
 *   poll [--course <slug>] [--days <n>]       one pass over enabled courses
 *   run                                       poll every POLL_INTERVAL_MINUTES
 *   record --course <slug> [--days <n>]       one pass, saving raw pages to recordings/
 *   alerts                                    email alert matches from data already stored
 *   weather                                   refresh course forecasts from MET Norway
 *   bookings                                  tidy club event and match play entries and online tee bookings
 *   analytics                                 delete old page views; Monday's summary email to the admin
 *   newsletter                                copy newsletter sign-ups and unsubscribes to Mailchimp
 *
 * poll and run email alert matches and tidy event and match play entries after each pass. run also
 * keeps the weather fresh.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PoliteHttpClient } from "@bookon/adapters";
import {
  LOCAL_DATABASE_URL,
  createDb,
  findCourseBySlug,
  listEnabledCourses,
  isLocalDatabaseUrl,
  seedIfEmpty,
  seedSampleArticles,
  type Database,
  type PollableCourse,
  tidySignIns,
} from "@bookon/db";
import {
  WebPushSender,
  createMailer,
  createMarketingList,
  siteUrl,
  vapidKeys,
} from "@bookon/email";
import {
  paymentProvider,
  settleSplitTeeBookings,
  tidyEvents,
  tidyMatchplay,
  tidyTeeBookings,
} from "@bookon/payments";
import { sendAlertNotifications } from "./alerts";
import { syncNewsletter } from "./newsletter";
import { analyticsUpkeep } from "./analytics";
import { loadConfig } from "./config";
import type { HttpClient } from "@bookon/core";
import { pollAll, type PollResult } from "./poll";
import { RecordingHttpClient } from "./record";
import { refreshWeather } from "./weather";

const { positionals, values } = parseArgs({
  // `pnpm poll -- --course x` passes the "--" through; drop it so the flags are read.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  allowPositionals: true,
  options: { course: { type: "string" }, days: { type: "string" } },
});
const command = positionals[0] ?? "poll";
const days = values.days ? Number(values.days) : undefined;

const config = loadConfig();
const handle = createDb(config.databaseUrl);
try {
  await handle.migrate();
} catch (error) {
  if (!refusedConnection(error)) throw error;
  console.error(
    config.databaseUrl === LOCAL_DATABASE_URL
      ? "[worker] Can't reach the local database. Start it in another window with `pnpm db:dev`, leave it running, then start the worker again."
      : "[worker] Can't reach the database in DATABASE_URL. Check it's running and the address is right.",
  );
  process.exit(1);
}
// A new database (say, after deleting the local one) gets the courses without `pnpm db:seed`.
if (await seedIfEmpty(handle.db)) console.log("[worker] New database: added the courses.");
// Example news articles (Milestone 24) on local databases; hosted ones add them from Admin, News.
if (isLocalDatabaseUrl(config.databaseUrl) && (await seedSampleArticles(handle.db, new Date())) > 0)
  console.log("[worker] Added the example news articles (local database only).");

/** Nothing listening at the database's address, anywhere in the error's causes. */
function refusedConnection(error: unknown): boolean {
  for (
    let e = error as { code?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (e.code === "ECONNREFUSED") return true;
  }
  return false;
}

const http = new PoliteHttpClient({
  userAgent: config.userAgent,
  minIntervalMs: config.minRequestIntervalMs,
  alsoObeyAgents: config.alsoObeyAgents,
});

async function coursesToPoll(db: Database): Promise<PollableCourse[]> {
  if (!values.course) return listEnabledCourses(db);
  const course = await findCourseBySlug(db, values.course);
  if (!course) throw new Error(`No course with slug "${values.course}"`);
  // An explicit --course runs even when disabled, for testing a course before switching it on.
  return [{ ...course, enabled: true }];
}

function report(results: PollResult[]) {
  // Courses not read (MiClub paused, or no permission yet, Milestone 32): one line per reason.
  const quiet = results.filter((r) => r.status === "skipped" && r.error);
  for (const r of results) {
    if (quiet.includes(r)) continue;
    const detail = r.status === "error" ? r.error : `${r.teeTimes} tee times`;
    console.log(`[worker] ${r.course}: ${r.status}${detail ? ` (${detail})` : ""}`);
  }
  for (const reason of new Set(quiet.map((r) => r.error!))) {
    const n = quiet.filter((r) => r.error === reason).length;
    console.log(`[worker] ${n} course${n === 1 ? "" : "s"} not read: ${reason}`);
  }
}

async function pollOnce(client: HttpClient) {
  const courses = await coursesToPoll(handle.db);
  console.log(`[worker] polling ${courses.length} course(s)`);
  report(await pollAll(handle.db, courses, client, { days, site: siteUrl() }));
}

/** Never stops the worker: a problem here is logged and tried again next pass. */
async function alertsOnce() {
  try {
    const keys = await vapidKeys(handle.db);
    if (!keys) console.error("[alerts] VAPID keys are not set, so push notifications are off");
    const result = await sendAlertNotifications(
      handle.db,
      {
        mailer: createMailer(handle.db),
        push: keys ? new WebPushSender(keys, `mailto:${config.contactEmail}`) : null,
      },
      { now: new Date(), site: siteUrl() },
    );
    console.log(
      `[alerts] ${result.sent} sent (${result.pushed} by push, ${result.emailed} by email), ${result.failed} failed, ${result.ended} ended`,
    );
  } catch (error) {
    console.error("[alerts] could not check alerts", error);
  }
}

/**
 * Club events (Milestone 21): tell clubs when entries
 * close, remind entrants the day before, and refund anyone on a cancelled
 * event. Match play (Milestone 22): let undisputed results stand, remind
 * players before play-by dates and tell clubs about overdue matches. Never
 * stops the worker either.
 */
async function bookingsOnce() {
  const payments = paymentProvider(process.env, {
    site: siteUrl(),
    localDatabase: isLocalDatabaseUrl(config.databaseUrl),
  });
  if (!payments) return;
  try {
    const ctx = {
      db: handle.db,
      payments,
      mailer: createMailer(handle.db),
      site: siteUrl(),
      now: new Date(),
    };
    const events = await tidyEvents(ctx);
    if (events.closed || events.notices || events.reminders || events.refunded)
      console.log(
        `[events] ${events.closed} checkouts closed, ${events.notices} clubs told entries closed, ${events.reminders} reminders, ${events.refunded} refunded`,
      );
    const mp = await tidyMatchplay(ctx);
    if (mp.closed || mp.decided || mp.reminders || mp.overdue || mp.refunded)
      console.log(
        `[matchplay] ${mp.decided} results stood, ${mp.reminders} reminders, ${mp.overdue} overdue, ${mp.closed} checkouts closed, ${mp.refunded} refunded`,
      );
    // Online tee bookings (Milestone 31): let go of spots held for golfers who didn't pay.
    const tee = await tidyTeeBookings(ctx);
    if (tee.released) console.log(`[tee] ${tee.released} unpaid holds let go`);
    // Split green fees (Milestone 32): reminders, the deadline charge, declined cards.
    const split = await settleSplitTeeBookings(ctx);
    if (split.reminded || split.charged || split.declined || split.cancelled)
      console.log(
        `[tee] split bookings: ${split.reminded} reminded, ${split.charged} charged, ${split.declined} cards declined, ${split.cancelled} cancelled unpaid`,
      );
  } catch (error) {
    console.error("[bookings] could not tidy event, match play and tee bookings", error);
  }
}

/**
 * Analytics (Milestone 23): delete page views older than 13 months, and email
 * the admin last week's summary on Monday morning. Never stops the worker either.
 */
async function analyticsOnce() {
  try {
    const result = await analyticsUpkeep({
      db: handle.db,
      mailer: createMailer(handle.db),
      site: siteUrl(),
      now: new Date(),
      adminEmail: process.env.BOOKON_ADMIN_EMAIL?.trim().toLowerCase() || null,
    });
    if (result.purged || result.sent)
      console.log(
        `[analytics] ${result.purged} old page views deleted${result.sent ? ", weekly summary sent" : ""}`,
      );
  } catch (error) {
    console.error("[analytics] could not tidy analytics", error);
  }
  // Expired sign-in emails, passkey prompts and devices (Milestone 31).
  try {
    const tidied = await tidySignIns(handle.db, new Date());
    if (tidied) console.log(`[accounts] ${tidied} expired sign-ins tidied`);
  } catch (error) {
    console.error("[accounts] could not tidy expired sign-ins", error);
  }
}

/** Newsletter (Milestone 27): copy changes to Mailchimp, once it's set up. Never stops the worker. */
async function newsletterOnce() {
  const list = createMarketingList();
  if (!list) return;
  try {
    const result = await syncNewsletter(handle.db, list);
    if (result.synced || result.pending || result.failed)
      console.log(
        `[newsletter] ${result.synced} sent to Mailchimp, ${result.pending} asked to confirm, ${result.failed} failed`,
      );
  } catch (error) {
    console.error("[newsletter] could not sync with Mailchimp", error);
  }
}

/** Never stops the worker either. Forecasts only need courses that have a location. */
async function weatherOnce() {
  try {
    const result = await refreshWeather(handle.db, await listEnabledCourses(handle.db), {
      userAgent: config.userAgent,
    });
    console.log(
      `[weather] ${result.fetched} updated, ${result.unchanged} unchanged, ${result.fresh} still fresh, ${result.noLocation} with no location, ${result.failed} failed`,
    );
  } catch (error) {
    console.error("[weather] could not refresh forecasts", error);
  }
}

try {
  if (command === "poll") {
    await pollOnce(http);
    await alertsOnce();
    await bookingsOnce();
  } else if (command === "alerts") {
    await alertsOnce();
  } else if (command === "bookings") {
    await bookingsOnce();
  } else if (command === "weather") {
    await weatherOnce();
  } else if (command === "analytics") {
    await analyticsOnce();
  } else if (command === "newsletter") {
    await newsletterOnce();
  } else if (command === "record") {
    if (!values.course) throw new Error("record needs --course <slug>");
    const directory = fileURLToPath(
      new URL(`../recordings/${values.course}-${Date.now()}`, import.meta.url),
    );
    await pollOnce(new RecordingHttpClient(http, directory));
    console.log(`[worker] pages saved to ${directory}`);
  } else if (command === "run") {
    const intervalMs = config.pollIntervalMinutes * 60_000;
    console.log(`[worker] polling every ${config.pollIntervalMinutes} minutes`);
    for (;;) {
      // Weather first: it's quick, so forecasts show without waiting for a full pass.
      await weatherOnce();
      await pollOnce(http);
      await alertsOnce();
      await bookingsOnce();
      await analyticsOnce();
      await newsletterOnce();
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } else {
    throw new Error(
      `Unknown command "${command}". Use poll, run, record, alerts, bookings, weather, analytics or newsletter.`,
    );
  }
} finally {
  await handle.close();
}
