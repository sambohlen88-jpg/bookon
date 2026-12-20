import type { Metadata } from "next";
import Link from "next/link";
import {
  addPerthDays,
  areaName,
  distanceKm,
  formatAgo,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  perthDate,
  perthToUtc,
  cheapestCents,
  isSortChoice,
  sortCourses,
  summariseWeather,
  type SortChoice,
  type WeatherSummary,
} from "@bookon/core";
import { cookies, headers } from "next/headers";
import {
  approvedCoursePhotos,
  courseIdsForSlugs,
  ratingSummaries,
  forecastsFor,
  listFavourites,
  listPushSubscriptions,
  listSearchableCourses,
  logSearch,
  searchTeeTimes,
  type Database,
  type SearchParams,
  type SearchResult,
} from "@bookon/db";
import { createAlertFromSearch } from "@/app/actions";
import { RememberSearch } from "@/components/recent-searches";
import { RefreshBar } from "@/components/refresh-bar";
import { CourseResults, NoMatchList } from "@/components/results";
import { SearchForm } from "@/components/search-form";
import { SiteHeader } from "@/components/site-header";
import { SortBar } from "@/components/sort-bar";
import { PushToggle } from "@/components/push-toggle";
import { ShareButton } from "@/components/share-button";
import { Notice, primaryButton } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { isBot } from "@/lib/bots";
import { bookLink } from "@/lib/click-token";
import { getDb } from "@/lib/db";
import { pushPublicKey } from "@/lib/push";
import { SESSION_COOKIE, validSessionId } from "@/lib/session";
import {
  EARLIEST_TIME,
  SESSION_OPTIONS,
  formatFormTime,
  latestTime,
  parseNear,
  parseSearchForm,
  searchHref,
  toSearchParams,
  type SearchForm as SearchFormValues,
} from "@/lib/search-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Tee times · BookOn" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const now = new Date();
  const db = getDb();
  const courses = await listSearchableCourses(db);
  const query = await searchParams;
  const user = await currentUser();
  const favourites = user ? await listFavourites(db, user.id) : [];
  const favouriteIds = new Set(favourites.map((c) => c.id));
  const parsed = parseSearchForm(
    query,
    now,
    courses.map((c) => c.slug),
    Object.fromEntries(courses.map((c) => [c.slug, c.area])),
    Object.fromEntries(courses.map((c) => [c.slug, c.kind])),
  );
  const bays = parsed.play === "bays";
  // "My courses only" swaps in the golfer's favourites.
  const mine = query.mine === "1" && favourites.length > 0;
  const form = mine ? { ...parsed, courses: favourites.map((c) => c.slug), area: null } : parsed;
  const params = toSearchParams(form, now);
  // Near me: only once courses have locations. Not part of `here`, so alerts and shares never keep it.
  const near = courses.some((c) => c.latitude !== null) ? parseNear(query) : null;
  const distances = new Map(
    near
      ? courses
          .filter((c) => c.latitude !== null && c.longitude !== null)
          .map((c) => [c.id, distanceKm(near, { latitude: c.latitude!, longitude: c.longitude! })])
      : [],
  );
  if (near?.within) {
    const close = courses.filter((c) => (distances.get(c.id) ?? Infinity) <= near.within!);
    const chosen = params.courseSlugs;
    params.courseSlugs = close
      .map((c) => c.slug)
      .filter((slug) => !chosen || chosen.includes(slug));
  }
  const here = searchHref(form);
  const alertStatus = typeof query.alert === "string" ? query.alert : undefined;
  // Just set an alert, with no device getting notifications yet: offer them.
  const hasDevices =
    alertStatus === "created" && user
      ? (await listPushSubscriptions(db, user.id)).length > 0
      : false;
  const offerPush = alertStatus === "created" && user && !hasDevices ? await pushPublicKey() : null;
  const result =
    params.courseSlugs?.length === 0
      ? { courses: [], totalTeeTimes: 0, bookWithClub: [] }
      : await searchTeeTimes(db, params, now);
  // Sorting (Milestone 20). Courses with nothing free stay at the bottom whatever the sort.
  const sortChoices: SortChoice[] = [
    "soonest",
    "price",
    "available",
    "rating",
    ...(near ? (["near"] as const) : []),
  ];
  const defaultSort: SortChoice = near ? "near" : "soonest";
  const asked = Array.isArray(query.sort) ? query.sort[0] : query.sort;
  const sort = isSortChoice(asked) && sortChoices.includes(asked) ? asked : defaultSort;
  const ratings = await ratingSummaries(db);
  result.courses = sortCourses(
    result.courses,
    sort,
    (r) => ({
      name: r.course.name,
      firstStart: r.teeTimes.length
        ? Math.min(...r.teeTimes.map((t) => t.startTime.getTime()))
        : null,
      cheapestCents: cheapestCents(r.teeTimes),
      freeTimes: r.teeTimes.length,
      rating: ratings.get(r.course.id),
      km: distances.get(r.course.id) ?? null,
    }),
    { freeFirst: true },
  );
  /** This page with another sort, keeping everything else in the address. */
  const sortHref = (choice: SortChoice) => {
    const p = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (key === "sort" || key === "alert") continue;
      for (const v of [value].flat()) if (v !== undefined) p.append(key, v);
    }
    if (choice !== defaultSort) p.set("sort", choice);
    return `/search?${p}`;
  };
  const multiDayNote = (start: Date) =>
    params.dateFrom !== params.dateTo ? ` ${formatPerthDay(perthDate(start))}` : "";
  const keptSort = sort !== defaultSort ? sort : undefined;
  /** On the card, why a course is where it is, for sorts the first times shown don't explain. */
  const sortNote = (r: (typeof result.courses)[number]): string | null => {
    if (r.teeTimes.length === 0) return null;
    if (sort === "available")
      return `${r.teeTimes.length} ${bays ? "start" : "tee"} ${r.teeTimes.length === 1 ? "time" : "times"} free`;
    if (sort !== "price") return null;
    const cents = cheapestCents(r.teeTimes);
    if (cents === null) return "Price at club";
    const first = r.teeTimes.find((t) => t.priceCents === cents)!;
    const when = multiDayNote(first.startTime);
    return `Cheapest ${formatPrice(cents)}${bays ? " an hour" : ""} at ${formatPerthTime(first.startTime)}${when}`;
  };
  const photos = await approvedCoursePhotos(db);
  const forecasts = await forecastsFor(
    db,
    result.courses.map((c) => c.course.id),
  );
  const kinds = new Map(courses.map((c) => [c.id, c.kind]));
  const weatherFor = (courseId: string): Map<string, WeatherSummary> => {
    // Simulators are indoors.
    const hours = kinds.get(courseId) === "simulator" ? undefined : forecasts.get(courseId);
    const days = new Map<string, WeatherSummary>();
    if (!hours) return days;
    for (let d = params.dateFrom; d <= params.dateTo; d = addPerthDays(d, 1)) {
      const w = summariseWeather(
        hours,
        perthToUtc(d, params.timeFrom),
        perthToUtc(d, params.timeTo),
      );
      if (w) days.set(d, w);
    }
    return days;
  };
  await recordSearch(
    db,
    params,
    result,
    now,
    // A bays search across every venue isn't a search of every golf course.
    bays && !params.courseSlugs
      ? courses.filter((c) => c.kind !== "course").map((c) => c.id)
      : null,
  );
  const multiDay = params.dateFrom !== params.dateTo;
  const withTimes = result.courses.filter((c) => c.teeTimes.length > 0).length;
  // A handful of courses each get a card, so their notices show. Beyond that, courses with
  // nothing matching fold into one list.
  // Courses we couldn't check recently. If that's every course, say so rather than "no times".
  const unchecked = result.courses.filter(
    (c) =>
      c.teeTimes.length === 0 &&
      c.notices.some((n) => n.kind === "stale" || n.kind === "not-checked"),
  );
  const notOpenOnly = (c: (typeof result.courses)[number]) =>
    c.notices.length > 0 && c.notices.every((n) => n.kind === "not-open");
  const nothingChecked =
    result.totalTeeTimes === 0 &&
    unchecked.length > 0 &&
    result.courses.every((c) => unchecked.includes(c) || notOpenOnly(c));
  const lastChecked = unchecked
    .flatMap((c) => c.notices.map((n) => (n.kind === "stale" ? n.lastSuccessAt : null)))
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  // Only paused courses matched (Milestone 29): there are no times to show, just the clubs.
  const clubsOnly = result.courses.length === 0 && result.bookWithClub.length > 0;
  const fold = result.courses.length > 3;
  const cards = fold ? result.courses.filter((c) => c.teeTimes.length > 0) : result.courses;
  const folded = fold ? result.courses.filter((c) => c.teeTimes.length === 0) : [];

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-md px-4 pb-12 pt-4 lg:grid lg:max-w-6xl lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start lg:gap-10 lg:px-6 lg:pt-8">
        {/* Desktop: the search stays open beside the results. */}
        <aside
          aria-label="Your search"
          className="hidden lg:sticky lg:top-[calc(var(--header-height)+1.5rem)] lg:block"
        >
          {/* Taller than the window? It scrolls inside, with the button always in view. */}
          <div className="max-h-[calc(100vh-8rem)] overflow-y-auto overflow-x-hidden rounded-2xl border border-border p-5">
            <h2 className="mb-4 text-lg font-semibold">Your search</h2>
            <SearchForm
              values={form}
              courses={courses}
              now={now}
              favourites={favourites.length}
              mine={mine}
              idPrefix="d-"
              near={near}
              sort={keptSort}
              pinButton
            />
          </div>
        </aside>
        <div>
          <details className="rounded-xl bg-surface lg:hidden">
            <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-3">
              <span className="text-sm">
                {summarise(form, params.dateTo)}
                {near ? (near.within ? ` · within ${near.within} km` : " · near you") : ""}
              </span>
              <span className="shrink-0 text-sm font-semibold text-brand">Change</span>
            </summary>
            <div className="px-4 pb-4">
              <SearchForm
                values={form}
                courses={courses}
                now={now}
                favourites={favourites.length}
                mine={mine}
                near={near}
                sort={keptSort}
              />
            </div>
          </details>

          <div className="mt-6 flex items-start justify-between gap-3 lg:mt-0">
            <h1 className="text-2xl font-bold tracking-tight lg:text-3xl" aria-live="polite">
              {clubsOnly
                ? "Check these courses with the club"
                : nothingChecked
                  ? "We can't show times right now"
                  : result.totalTeeTimes === 0
                    ? bays
                      ? "No bays free"
                      : "No tee times match"
                    : bays
                      ? `${result.totalTeeTimes.toLocaleString("en-AU")} start ${result.totalTeeTimes === 1 ? "time" : "times"} at ${withTimes} ${withTimes === 1 ? "venue" : "venues"}`
                      : `${result.totalTeeTimes.toLocaleString("en-AU")} tee ${result.totalTeeTimes === 1 ? "time" : "times"} at ${withTimes} ${withTimes === 1 ? "course" : "courses"}`}
            </h1>
            {result.totalTeeTimes > 0 && !bays && <ShareButton query={here} />}
          </div>

          {withTimes > 1 && <SortBar choices={sortChoices} current={sort} href={sortHref} />}

          {alertStatus === "created" && (
            <div className="mt-4">
              <Notice tone="info">
                Alert set. We&apos;ll{" "}
                {hasDevices ? "send a notification and an email" : `email ${user?.email ?? "you"}`}{" "}
                when a new time appears.{" "}
                <Link href="/account" className="underline">
                  Manage alerts
                </Link>
              </Notice>
              {offerPush && (
                <div className="mt-3 rounded-xl border border-border p-4">
                  <p className="mb-2 font-semibold">Want to hear even faster?</p>
                  <PushToggle publicKey={offerPush} />
                </div>
              )}
            </div>
          )}
          {alertStatus === "limit" && (
            <div className="mt-4">
              <Notice tone="warning">
                You already have 10 alerts. Delete one in{" "}
                <Link href="/account" className="underline">
                  My account
                </Link>{" "}
                to add another.
              </Notice>
            </div>
          )}

          {nothingChecked && (
            <div className="mt-4 flex flex-col gap-3">
              <Notice tone="warning">
                We haven&apos;t been able to check the clubs&apos; booking pages in the last 90
                minutes
                {lastChecked ? ` (last checked ${formatAgo(lastChecked, now)})` : ""}, so we&apos;re
                not showing times that may already be booked. Try again soon.
              </Notice>
              {process.env.NODE_ENV !== "production" && (
                <Notice tone="info">
                  Running BookOn on your computer? Times only show if the worker checked them in the
                  last 90 minutes. Keep it running in another terminal with{" "}
                  <code className="font-semibold">pnpm dev:worker</code>.
                </Notice>
              )}
            </div>
          )}
          {result.totalTeeTimes === 0 && !nothingChecked && !clubsOnly && (
            <EmptyState form={form} />
          )}
          {result.totalTeeTimes === 0 && alertStatus !== "created" && !bays && !clubsOnly && (
            <AlertCard here={here} signedIn={Boolean(user)} empty />
          )}

          <div className="mt-4 flex flex-col gap-4">
            {cards.map((r) => (
              <CourseResults
                key={r.course.id}
                result={r}
                multiDay={multiDay}
                oneCourse={result.courses.length === 1}
                now={now}
                favourite={user ? favouriteIds.has(r.course.id) : null}
                back={here}
                dayHref={(date) =>
                  searchHref({ ...form, date, days: 1, courses: [r.course.slug], area: null })
                }
                courseHref={searchHref({ ...form, courses: [r.course.slug], area: null })}
                photoId={photos.get(r.course.id)}
                shareQuery={bays ? undefined : here}
                distanceKm={distances.get(r.course.id) ?? null}
                rating={ratings.get(r.course.id) ?? null}
                sortNote={sortNote(r)}
                weather={weatherFor(r.course.id)}
                bookHref={(t) =>
                  bookLink({
                    courseId: r.course.id,
                    startTime: t.startTime.toISOString(),
                    url: t.bookingUrl,
                    source: "search",
                  })
                }
              />
            ))}
            {folded.length > 0 && (
              <NoMatchList
                results={folded}
                noun={bays ? "venue" : "course"}
                now={now}
                others={cards.length > 0}
                clubHref={(r) =>
                  bookLink({
                    courseId: r.course.id,
                    startTime: null,
                    url: r.course.bookingUrl,
                    source: "search",
                  })
                }
              />
            )}
          </div>

          {result.bookWithClub.length > 0 && (
            <BookWithClub
              courses={result.bookWithClub}
              clubsOnly={clubsOnly}
              clubHref={(c) =>
                bookLink({ courseId: c.id, startTime: null, url: c.bookingUrl, source: "search" })
              }
            />
          )}

          {result.totalTeeTimes > 0 && alertStatus !== "created" && !bays && (
            <div className="mt-6">
              <AlertCard here={here} signedIn={Boolean(user)} />
            </div>
          )}

          <p className="mt-8 pb-16 text-xs text-muted">
            {bays
              ? "Free bays and prices come from each venue's booking page and can change. You book and pay with the venue."
              : "Times and prices come from each club's booking page and can change. You book and pay with the club."}
            {forecasts.size > 0 && (
              <>
                {" "}
                Weather from{" "}
                <a href="https://www.met.no/en" className="underline">
                  MET Norway
                </a>
                .
              </>
            )}
          </p>
        </div>
        <RefreshBar renderedAt={now.toISOString()} />
        <RememberSearch
          href={here}
          label={`${summarise(form, params.dateTo)}${mine ? " · my courses" : ""}`}
          date={form.date}
        />
      </main>
    </>
  );
}

/**
 * Courses that match the search but whose times BookOn can't show right now
 * (MiClub is paused, Milestone 29). Golfers check and book on the club's own
 * page; the click still counts as a referral.
 */
function BookWithClub({
  courses,
  clubsOnly,
  clubHref,
}: {
  courses: SearchResult["bookWithClub"];
  clubsOnly: boolean;
  clubHref: (course: SearchResult["bookWithClub"][number]) => string;
}) {
  const SHOWN = 6;
  const row = (c: (typeof courses)[number]) => (
    <li
      key={c.id}
      className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 first:border-t-0"
    >
      <Link href={`/courses/${c.slug}`} className="min-w-0">
        <span className="block font-medium">{c.name}</span>
        <span className="block text-sm text-muted">
          {c.membersClub ? `${c.suburb} · Members' club, contact the club` : c.suburb}
        </span>
      </Link>
      <a
        href={clubHref(c)}
        target="_blank"
        rel="noopener"
        className="shrink-0 text-sm font-semibold text-brand"
        aria-label={`${c.membersClub ? "Contact" : "Check availability at"} ${c.name}`}
      >
        {c.membersClub ? "Contact the club" : "Check availability"}
      </a>
    </li>
  );
  return (
    <section aria-labelledby="book-with-club" className="mt-8">
      <h2 id="book-with-club" className="text-lg font-semibold">
        {clubsOnly ? "Book with the club" : "More courses: book with the club"}
      </h2>
      <p className="mt-1 text-sm text-muted">
        BookOn can&apos;t show live times for these courses. Check what&apos;s free on each
        club&apos;s own website or booking page.
      </p>
      <ul className="mt-3 rounded-xl border border-border">{courses.slice(0, SHOWN).map(row)}</ul>
      {courses.length > SHOWN && (
        <details className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand">
            Show {courses.length - SHOWN} more
          </summary>
          <ul className="mt-2 rounded-xl border border-border">{courses.slice(SHOWN).map(row)}</ul>
        </details>
      )}
    </section>
  );
}

function summarise(form: SearchFormValues, dateTo: string): string {
  const days =
    dateTo === form.date
      ? formatPerthDay(form.date)
      : `${formatPerthDay(form.date)} to ${formatPerthDay(dateTo)}`;
  const time =
    form.from === EARLIEST_TIME && form.to === latestTime(form.play)
      ? "any time"
      : `${formatFormTime(form.from)} to ${formatFormTime(form.to)}`;
  const players = `${form.players} ${form.players === 1 ? "player" : "players"}`;
  const what =
    form.play === "bays"
      ? `${SESSION_OPTIONS.find((o) => o.value === form.minutes)?.label} bay`
      : form.holes === "any"
        ? "9 or 18 holes"
        : `${form.holes} holes`;
  const where = form.area ? ` · ${areaName(form.area)}` : "";
  return `${days} · ${time} · ${players} · ${what}${where}`;
}

function EmptyState({ form }: { form: SearchFormValues }) {
  const widen = [
    form.from !== EARLIEST_TIME || form.to !== latestTime(form.play)
      ? {
          label: "Any time of day",
          href: searchHref({ ...form, from: EARLIEST_TIME, to: latestTime(form.play) }),
        }
      : null,
    form.days < 7 ? { label: "The next 7 days", href: searchHref({ ...form, days: 7 }) } : null,
    form.play === "golf" && form.holes !== "any"
      ? { label: "9 or 18 holes", href: searchHref({ ...form, holes: "any" }) }
      : null,
    form.play === "bays" && form.minutes > 60
      ? { label: "1 hour", href: searchHref({ ...form, minutes: 60 }) }
      : null,
    form.courses.length > 0
      ? {
          label: form.area
            ? `Anywhere, not just ${areaName(form.area)}`
            : form.play === "bays"
              ? "All venues"
              : "All courses",
          href: searchHref({ ...form, courses: [], area: null }),
        }
      : null,
  ].filter((x): x is { label: string; href: string } => x !== null);

  return (
    <div className="mt-4 flex flex-col gap-4">
      {widen.length > 0 && (
        <div>
          <p className="text-muted">Try a wider search:</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {widen.map((w) => (
              <li key={w.label}>
                <Link
                  href={w.href}
                  prefetch={false}
                  className="flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium"
                >
                  {w.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Save this search as an alert, or sign in first and come back. */
function AlertCard({
  here,
  signedIn,
  empty = false,
}: {
  here: string;
  signedIn: boolean;
  empty?: boolean;
}) {
  return (
    <div className={`${empty ? "mt-4 " : ""}rounded-xl border border-border bg-surface p-4`}>
      <h2 className="font-semibold">
        {empty ? "Get told when a time opens up" : "Want something else?"}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {empty
          ? "We'll check for cancellations and new times, and email you when one matches this search."
          : "We'll email you when a new time matches this search, like a cancellation."}
      </p>
      {signedIn ? (
        <form action={createAlertFromSearch} className="mt-3">
          <input type="hidden" name="query" value={here.replace(/^\/search\?/, "")} />
          <button type="submit" className={primaryButton}>
            Tell me when a time opens up
          </button>
        </form>
      ) : (
        <Link href={`/signin?next=${encodeURIComponent(here)}`} className={`${primaryButton} mt-3`}>
          Sign in to set an alert
        </Link>
      )}
    </div>
  );
}

/** Log the search for club reports. Skips bots and prefetches, and never breaks the page. */
async function recordSearch(
  db: Database,
  params: SearchParams,
  result: SearchResult,
  now: Date,
  /** The venues a bays search covered, when it named none. */
  venueIds: string[] | null,
) {
  const requestHeaders = await headers();
  const sessionId = validSessionId((await cookies()).get(SESSION_COOKIE)?.value);
  if (!sessionId || isBot(requestHeaders.get("user-agent"))) return;
  if (requestHeaders.get("next-router-prefetch") || requestHeaders.get("purpose") === "prefetch")
    return;
  // A star or alert button re-renders the page; that isn't a new search.
  if (requestHeaders.get("next-action")) return;
  try {
    await logSearch(db, {
      sessionId,
      params,
      courseIds: venueIds ?? (await courseIdsForSlugs(db, params.courseSlugs ?? [])),
      resultCount: result.totalTeeTimes,
      shownCourseIds: result.courses.filter((c) => c.teeTimes.length > 0).map((c) => c.course.id),
      now,
    });
  } catch (error) {
    console.error("[search] could not log search", error);
  }
}
