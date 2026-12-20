import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  formatAuPhone,
  formatPerthDay,
  PLAYER_TYPE_NAME,
  formatPerthTime,
  canSplit,
  freeCancelUntil,
  perthDate,
  perthToUtc,
} from "@bookon/core";
import { clubPhone } from "@bookon/payments";
import { SiteHeader } from "@/components/site-header";
import { Notice } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { bookHref, bookingClub, openTimes, readBookingSearch } from "@/lib/online-booking";
import { BookingForm } from "./booking-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your booking · BookOn", robots: { index: false } };

/** The golfer's details, then on to pay (Milestone 31). */
export default async function BookTime({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const found = await bookingClub(slug);
  if (!found) notFound();
  const { club, courses, taking } = found!;
  const now = new Date();
  const search = taking ? readBookingSearch(courses, query, now) : null;
  const time = typeof query.time === "string" ? query.time : "";
  const tee = query.tee === "10" ? 10 : 1;
  const open = search
    ? (await openTimes(club, search, now)).find((t) => t.slot.time === time && t.slot.tee === tee)
    : undefined;
  const back = search
    ? bookHref(slug, {
        course: search.course.slug,
        date: search.date,
        players: search.players,
        holes: search.holes,
      })
    : `/book/${slug}`;

  const user = await currentUser();
  const start = search ? perthToUtc(search.date, time) : now;
  const until = freeCancelUntil(start, club.freeCancelHours);
  const phone = clubPhone(club);
  const cancelNote =
    club.freeCancelHours > 0 && until > now
      ? `Free cancellation until ${formatPerthDay(perthDate(until))}, ${formatPerthTime(until)}. After that, contact the club.`
      : "This time is too close to cancel for a refund online. To change it, contact the club.";

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-xl px-4 pb-16 pt-6 md:px-6 md:pt-10">
        <a href={back} className="text-sm text-brand underline">
          ← Other times
        </a>
        <p className="mt-4 text-sm font-medium text-brand">{club.name}</p>
        {!search || !open || !open.prices ? (
          <>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">That time has gone</h1>
            <div className="mt-4">
              <Notice tone="info">
                Someone may have just booked it, or it can&apos;t be booked online.{" "}
                <a href={back} className="underline">
                  Pick another time
                </a>
                {phone ? ` or call the club on ${formatAuPhone(phone)}.` : "."}
              </Notice>
            </div>
          </>
        ) : (
          <>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">
              {formatPerthDay(search.date)}, {formatPerthTime(start)}
            </h1>
            <p className="mt-1 text-muted">
              {search.course.name}
              {tee === 10 && ` · ${open.tee}`} · {search.holes} holes · {search.players}{" "}
              {search.players === 1 ? "player" : "players"}
            </p>
            <div className="mt-6">
              <BookingForm
                hidden={{
                  club: club.slug,
                  courseId: search.course.id,
                  date: search.date,
                  time,
                  tee: String(tee),
                  holes: String(search.holes),
                }}
                players={search.players}
                prices={open.prices.map((p) => ({ ...p, name: PLAYER_TYPE_NAME[p.player] }))}
                defaults={{
                  name: user?.name ?? "",
                  email: user?.email ?? "",
                  phone: user?.phone ? formatAuPhone(user.phone) : "",
                }}
                cancelNote={cancelNote}
                splitDeadline={canSplit(search.players, until, now) ? until.toISOString() : null}
              />
            </div>
            {!user && (
              <p className="mt-6 text-center text-sm text-muted">
                Have a BookOn account?{" "}
                <a
                  href={`/signin?next=${encodeURIComponent(`/book/${slug}/time?${new URLSearchParams(query as Record<string, string>)}`)}`}
                  className="text-brand underline"
                >
                  Sign in
                </a>{" "}
                to fill this in and see your bookings later. No account needed to book.
              </p>
            )}
          </>
        )}
      </main>
    </>
  );
}
