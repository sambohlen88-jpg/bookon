import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  PLAYER_TYPE_NAME,
  formatAuPhone,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  googleCalendarEventLink,
  perthDate,
} from "@bookon/core";
import { clubById, teeBookingByToken, teeRefundsFor, teeSheetCourses } from "@bookon/db";
import { teeCalendarEvent, teePlace } from "@bookon/email";
import { checkTeeCheckout, clubPhone, freeToCancel } from "@bookon/payments";
import { Checkbox } from "@/components/form";
import { SiteHeader } from "@/components/site-header";
import { Notice, secondaryButton } from "@/components/ui";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";
import { cancelMyTeeBooking } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your tee time · BookOn", robots: { index: false } };

function when(d: Date): string {
  return `${formatPerthDay(perthDate(d))}, ${formatPerthTime(d)}`;
}

/** The golfer's own booking, from the link in their email (Milestone 31). */
export default async function MyTeeBooking({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const db = getDb();
  let booking = await teeBookingByToken(db, token);
  if (!booking) notFound();
  const now = new Date();
  // Back from paying: the webhook may not have arrived yet, so ask Stripe.
  const ctx = await paymentContext();
  if (ctx && booking!.status === "held") booking = await checkTeeCheckout(ctx, booking!);
  const b = booking!;
  const club = await clubById(db, b.clubId);
  if (!club) notFound();
  const course = (await teeSheetCourses(db, club!.id)).find((c) => c.id === b.courseId);
  const phone = clubPhone(club!);
  const where = { clubName: club!.name, courseName: course?.name ?? club!.name, clubPhone: phone };
  const link = `${ctx?.site ?? ""}/booking/${token}`;
  const refunds = b.refundCents > 0 ? await teeRefundsFor(db, b.id) : [];
  const canCancel = freeToCancel(b, now);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-xl px-4 pb-16 pt-6 md:px-6 md:pt-10">
        <p className="text-sm font-medium text-brand">{club!.name}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">
          {b.status === "booked"
            ? "You're booked"
            : b.status === "held"
              ? "Waiting for your payment"
              : b.status === "cancelled"
                ? "Booking cancelled"
                : "Not booked"}
        </h1>
        {query.problem && (
          <div className="mt-4">
            <Notice tone="warning">{query.problem}</Notice>
          </div>
        )}
        {b.status === "booked" && query.paid && (
          <div className="mt-4">
            <Notice tone="info">Paid, thanks. We&apos;ve emailed your booking to {b.email}.</Notice>
          </div>
        )}
        {b.status === "held" && (
          <div className="mt-4">
            <Notice tone="info">
              Your time is held while the payment comes through. This usually takes a few seconds.{" "}
              <a href={`/booking/${token}`} className="underline">
                Check again
              </a>
            </Notice>
          </div>
        )}
        {b.status === "abandoned" && (
          <div className="mt-4">
            <Notice tone="info">
              {b.paidCents > 0
                ? `Your payment came through after the time was taken, so we refunded ${formatPrice(b.paidCents)} in full.`
                : "This time wasn't paid for, so it wasn't booked."}{" "}
              <Link href={`/book/${club!.slug}`} className="underline">
                Find a time
              </Link>
            </Notice>
          </div>
        )}

        <div className="mt-6 rounded-xl border border-border p-4">
          <p className="text-lg font-semibold">{when(b.startTime)}</p>
          <p className="text-muted">
            {teePlace(where)} · {b.holes} holes
            {b.tee === 10 && " · 10th tee"}
          </p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Name</dt>
            <dd>{b.name}</dd>
            {b.otherNames && (
              <>
                <dt className="text-muted">With</dt>
                <dd>{b.otherNames}</dd>
              </>
            )}
            <dt className="text-muted">Green fees</dt>
            <dd>
              {(b.priceLines ?? [])
                .map(
                  (l) => `${l.count} × ${PLAYER_TYPE_NAME[l.player]} ${formatPrice(l.unitCents)}`,
                )
                .join(", ")}
            </dd>
            {b.paidCents > 0 && (
              <>
                <dt className="text-muted">Paid</dt>
                <dd>{formatPrice(b.paidCents)}</dd>
              </>
            )}
            {refunds.map((r) => (
              <div key={r.id} className="contents">
                <dt className="text-muted">Refunded</dt>
                <dd>
                  {formatPrice(r.amountCents)} on {formatPerthDay(perthDate(r.createdAt))}
                  {r.by !== "golfer" && r.by !== "bookon" && ` · ${r.reason}`}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        {b.status === "booked" && (
          <>
            <div className="mt-4 flex flex-wrap gap-3">
              <a href={`/booking/${token}/calendar.ics`} className={secondaryButton}>
                Add to Apple or Outlook calendar
              </a>
              <a
                href={googleCalendarEventLink(teeCalendarEvent(b, where, link))}
                className={secondaryButton}
                rel="noopener"
                target="_blank"
              >
                Add to Google Calendar
              </a>
            </div>
            <p className="mt-4 text-sm text-muted">
              Please arrive 15 minutes early and check in at the pro shop.
              {phone && ` Questions? Call ${club!.name} on ${formatAuPhone(phone)}.`}
            </p>
            {canCancel ? (
              <details className="mt-6 rounded-xl border border-border px-4">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">
                  Cancel this booking
                </summary>
                <form action={cancelMyTeeBooking} className="flex flex-col gap-3 pb-4">
                  <input type="hidden" name="token" value={token} />
                  <p className="text-sm">
                    You&apos;ll get {formatPrice(b.paidCents - b.refundCents)} back in full. Free
                    cancellation ends {when(b.freeCancelUntil!)}.
                  </p>
                  <Checkbox name="sure" value="yes">
                    Yes, cancel my tee time
                  </Checkbox>
                  <button type="submit" className={`${secondaryButton} self-start`}>
                    Cancel and refund
                  </button>
                </form>
              </details>
            ) : (
              <p className="mt-6 text-sm text-muted">
                The free cancellation time has passed. To change or cancel, contact the club
                {phone ? ` on ${formatAuPhone(phone)}` : ""}.
              </p>
            )}
          </>
        )}
        {b.status === "cancelled" && query.cancelled && (
          <p className="mt-4 text-sm text-muted">
            We&apos;ve emailed you to confirm. Refunds usually show within 5 to 10 business days.
          </p>
        )}
      </main>
    </>
  );
}
