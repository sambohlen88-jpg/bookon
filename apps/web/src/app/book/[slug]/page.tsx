import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  ONLINE_MAX_PLAYERS,
  PLAYER_TYPE_NAME,
  addPerthDays,
  formatAuPhone,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  perthDate,
  perthToUtc,
} from "@bookon/core";
import { teeBookingByToken } from "@bookon/db";
import { abandonTeeCheckout, clubPhone } from "@bookon/payments";
import { SiteHeader } from "@/components/site-header";
import { Notice } from "@/components/ui";
import { getDb } from "@/lib/db";
import { bookHref, bookingClub, openTimes, readBookingSearch } from "@/lib/online-booking";
import { paymentContext } from "@/lib/payments";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const found = await bookingClub((await params).slug);
  return {
    title: found ? `Book a tee time · ${found.club.name}` : "Book a tee time · BookOn",
    // Not in search engines or BookOn's directory yet: clubs link to it from their own sites.
    robots: { index: false },
  };
}

const pill = (on: boolean) =>
  `flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap ${on ? "border-brand bg-brand text-brand-foreground" : "border-border"}`;

// Plain links, not next/link: in Next 15.5 a second tap while the first page is still loading
// could leave the golfer on the old page with the new address (Milestone 31). A full page load
// is quick here and always lands.
/**
 * A club's own booking page (Milestone 31): pick a day, players and holes, then a time. Golfers
 * pay the club through Stripe on the next step, with no BookOn fee.
 */
export default async function BookAtClub({
  params,
  searchParams,
}: Params & { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const found = await bookingClub(slug);
  if (!found) notFound();
  const { club, courses, taking } = found!;
  const now = new Date();
  const phone = clubPhone(club);

  // Back from the checkout without paying: let the spots go now, not in 30 minutes.
  const left = typeof query.left === "string" ? query.left : null;
  if (left) {
    const ctx = await paymentContext();
    const held = await teeBookingByToken(getDb(), left);
    if (ctx && held && held.clubId === club.id) await abandonTeeCheckout(ctx, held);
  }

  const search = taking ? readBookingSearch(courses, query, now) : null;
  const times = search ? await openTimes(club, search, now) : [];
  const keep = search
    ? {
        course: search.course.slug,
        date: search.date,
        players: search.players,
        holes: search.holes,
      }
    : null;
  const today = perthDate(now);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 pb-16 pt-6 md:px-6 md:pt-10">
        <p className="text-sm font-medium text-brand">{club.name}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">Book a tee time</h1>
        {left && (
          <div className="mt-4">
            <Notice tone="info">No payment was taken, and the time is free again.</Notice>
          </div>
        )}
        {!taking || !search || !keep ? (
          <div className="mt-6">
            <Notice tone="info">
              {club.name} isn&apos;t taking bookings online right now.
              {phone
                ? ` Call the club on ${formatAuPhone(phone)} to book.`
                : " Contact the club to book."}
            </Notice>
          </div>
        ) : (
          <>
            {courses.length > 1 && (
              <nav aria-label="Course" className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1">
                {courses.map((c) => (
                  <a
                    key={c.id}
                    href={bookHref(slug, { ...keep, course: c.slug })}
                    aria-current={c.id === search.course.id ? "page" : undefined}
                    className={pill(c.id === search.course.id)}
                  >
                    {c.name}
                  </a>
                ))}
              </nav>
            )}
            <h2 className="mt-6 text-sm font-semibold">Day</h2>
            <nav aria-label="Day" className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
              {search.dates.map((d) => (
                <a
                  key={d}
                  href={bookHref(slug, { ...keep, date: d })}
                  aria-current={d === search.date ? "page" : undefined}
                  className={pill(d === search.date)}
                >
                  {d === today
                    ? "Today"
                    : d === addPerthDays(today, 1)
                      ? "Tomorrow"
                      : formatPerthDay(d)}
                </a>
              ))}
            </nav>
            <div className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
              <div>
                <h2 className="text-sm font-semibold">Players</h2>
                <div className="mt-2 flex gap-2">
                  {Array.from({ length: ONLINE_MAX_PLAYERS }, (_, i) => i + 1).map((n) => (
                    <a
                      key={n}
                      href={bookHref(slug, { ...keep, players: n })}
                      aria-current={n === search.players ? "true" : undefined}
                      aria-label={`${n} ${n === 1 ? "player" : "players"}`}
                      className={`${pill(n === search.players)} min-w-11 justify-center`}
                    >
                      {n}
                    </a>
                  ))}
                </div>
              </div>
              <div>
                <h2 className="text-sm font-semibold">Holes</h2>
                <div className="mt-2 flex gap-2">
                  {[18, 9].map((h) => (
                    <a
                      key={h}
                      href={bookHref(slug, { ...keep, holes: h })}
                      aria-current={h === search.holes ? "true" : undefined}
                      className={pill(h === search.holes)}
                    >
                      {h} holes
                    </a>
                  ))}
                </div>
              </div>
            </div>

            <h2 className="mt-8 text-lg font-semibold">
              {formatPerthDay(search.date)} · {search.course.name}
            </h2>
            {times.length === 0 ? (
              <p className="mt-2 text-muted">
                No times left for {search.players} {search.players === 1 ? "player" : "players"} on
                this day. Try another day, or fewer players.
              </p>
            ) : (
              <ul className="mt-3 rounded-xl border border-border">
                {times.map((t) => {
                  const at = formatPerthTime(perthToUtc(search.date, t.slot.time));
                  return (
                    <li
                      key={`${t.slot.time}-${t.slot.tee}`}
                      className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 first:border-t-0"
                    >
                      <span>
                        <span className="block font-semibold tabular-nums">
                          {at}
                          {t.slot.tee === 10 && (
                            <span className="font-normal text-muted"> · {t.tee}</span>
                          )}
                        </span>
                        <span className="block text-sm text-muted">
                          {t.prices
                            ? t.prices
                                .map(
                                  (p) =>
                                    `${formatPrice(p.cents)} ${PLAYER_TYPE_NAME[p.player].toLowerCase()}`,
                                )
                                .join(" · ")
                            : "Call the club to book"}
                          {" · "}
                          {t.free} {t.free === 1 ? "spot" : "spots"} left
                        </span>
                      </span>
                      {t.prices ? (
                        <a
                          href={bookHref(
                            slug,
                            keep,
                            { time: t.slot.time, tee: String(t.slot.tee) },
                            "/time",
                          )}
                          className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-brand-foreground"
                          aria-label={`Book ${at}`}
                        >
                          Book
                        </a>
                      ) : phone ? (
                        <a
                          href={`tel:${phone}`}
                          className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-border px-4 text-sm font-medium"
                        >
                          Call
                        </a>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-4 text-sm text-muted">
              You pay {club.name} directly, by card, Apple Pay or Google Pay. BookOn adds no fee.
              {club.freeCancelHours > 0 &&
                ` Free cancellation up to ${club.freeCancelHours} hours before your time.`}
            </p>
          </>
        )}
      </main>
    </>
  );
}
