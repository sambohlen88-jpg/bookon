import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  PLAYER_TYPE_NAME,
  formatAuPhone,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  perthDate,
} from "@bookon/core";
import {
  clubById,
  isReserved,
  teeBookingByShareToken,
  teeBookingTotal,
  teeOwingCents,
  teePaymentsFor,
  teeSheetCourses,
} from "@bookon/db";
import { teePlace } from "@bookon/email";
import { checkSharePayment, clubPhone } from "@bookon/payments";
import { SiteHeader } from "@/components/site-header";
import { Notice, primaryButton, textInput } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";
import { payShare } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay your share · BookOn", robots: { index: false } };

function when(d: Date): string {
  return `${formatPerthDay(perthDate(d))}, ${formatPerthTime(d)}`;
}

/**
 * Playing partners pay their share of a split booking (Milestone 32), from the link the booker
 * sent or emailed. Anyone with the link can pay; nobody can change or cancel the booking here.
 */
export default async function PayShare({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const db = getDb();
  const ctx = await paymentContext();
  // Back from paying: the webhook may not have arrived yet, so ask Stripe.
  const justPaid = query.paid && ctx ? await checkSharePayment(ctx, query.paid) : null;
  const found = await teeBookingByShareToken(db, token);
  if (!found || found.source !== "online") notFound();
  const b = found!;
  const club = await clubById(db, b.clubId);
  if (!club) notFound();
  const course = (await teeSheetCourses(db, club!.id)).find((c) => c.id === b.courseId);
  const phone = clubPhone(club!);
  const where = { clubName: club!.name, courseName: course?.name ?? club!.name };
  const now = new Date();
  const owing = teeOwingCents(b);
  const total = teeBookingTotal(b);
  const open = isReserved(b) && owing > 0 && b.payBy !== null && b.payBy > now;
  const paid = (await teePaymentsFor(db, b.id)).filter((p) => p.status === "paid");
  const user = await currentUser();
  const lines = (b.priceLines ?? []).filter((l) => l.count > 0);
  const label = "mb-1.5 block text-sm font-medium";
  const option =
    "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-4 py-3 has-[:checked]:border-brand";

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-xl px-4 pb-16 pt-6 md:px-6 md:pt-10">
        <p className="text-sm font-medium text-brand">{club!.name}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">
          {open ? "Pay your share" : b.status === "cancelled" ? "Booking cancelled" : "All paid"}
        </h1>
        {query.problem && (
          <div className="mt-4">
            <Notice tone="warning">{query.problem}</Notice>
          </div>
        )}
        {justPaid?.bookingId === b.id && justPaid.status === "paid" && (
          <div className="mt-4">
            <Notice tone="info">
              Paid {formatPrice(justPaid.amountCents - justPaid.refundCents)}, thanks. We&apos;ve
              emailed your receipt to {justPaid.email}.
              {justPaid.refundCents > 0 &&
                ` It was already paid, so we've given back ${formatPrice(justPaid.refundCents)}.`}
            </Notice>
          </div>
        )}
        {justPaid?.bookingId === b.id && justPaid.status === "checkout" && (
          <div className="mt-4">
            <Notice tone="info">
              Your payment is coming through. This usually takes a few seconds.{" "}
              <a href={`/pay/${token}?paid=${justPaid.id}`} className="underline">
                Check again
              </a>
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
            <dt className="text-muted">Booked by</dt>
            <dd>{b.name}</dd>
            <dt className="text-muted">Green fees</dt>
            <dd>
              {lines
                .map(
                  (l) => `${l.count} × ${PLAYER_TYPE_NAME[l.player]} ${formatPrice(l.unitCents)}`,
                )
                .join(", ")}
            </dd>
            <dt className="text-muted">Total</dt>
            <dd>{formatPrice(total)}</dd>
            {paid.map((p) => (
              <div key={p.id} className="contents">
                <dt className="text-muted">Paid</dt>
                <dd>
                  {formatPrice(p.amountCents - p.refundCents)} by{" "}
                  {p.role === "partner" ? p.name : b.name}
                </dd>
              </div>
            ))}
            {open && (
              <>
                <dt className="font-semibold">Still to pay</dt>
                <dd className="font-semibold">{formatPrice(owing)}</dd>
              </>
            )}
          </dl>
        </div>

        {open ? (
          <form action={payShare} className="mt-6 flex flex-col gap-5">
            <input type="hidden" name="token" value={token} />
            <p className="text-sm">
              Pay by {when(b.payBy!)}. After that, whatever&apos;s left goes on {b.name}&apos;s
              card.
            </p>
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-lg font-semibold">How much</legend>
              {lines.map((l, i) => (
                <div key={l.player} className={option}>
                  <input
                    id={`share-${l.player}`}
                    type="radio"
                    name="choice"
                    value={`share:${l.player}`}
                    defaultChecked={i === 0}
                    className="size-5 shrink-0 accent-brand"
                  />
                  <label htmlFor={`share-${l.player}`} className="flex-1 font-medium">
                    {PLAYER_TYPE_NAME[l.player]} share, {formatPrice(l.unitCents)} each
                  </label>
                  {l.count > 1 && (
                    <select
                      name={`count-${l.player}`}
                      aria-label={`How many ${PLAYER_TYPE_NAME[l.player].toLowerCase()} shares`}
                      defaultValue="1"
                      className="min-h-11 rounded-lg border border-border bg-background px-2"
                    >
                      {Array.from({ length: l.count }, (_, n) => (
                        <option key={n} value={n + 1}>
                          {n + 1}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
              <label className={option}>
                <input
                  type="radio"
                  name="choice"
                  value="rest"
                  className="size-5 shrink-0 accent-brand"
                />
                <span className="flex-1 font-medium">Everything left</span>
                <span className="text-sm tabular-nums text-muted">{formatPrice(owing)}</span>
              </label>
              <div className="flex flex-col gap-2 rounded-xl border border-border px-4 py-3 has-[:checked]:border-brand">
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input
                    type="radio"
                    name="choice"
                    value="custom"
                    className="size-5 shrink-0 accent-brand"
                  />
                  <span className="flex-1 font-medium">A custom amount</span>
                </label>
                <label htmlFor="amount" className="sr-only">
                  Amount
                </label>
                <input
                  id="amount"
                  name="amount"
                  inputMode="decimal"
                  placeholder="e.g. 20"
                  className={textInput}
                />
              </div>
            </fieldset>
            <fieldset className="flex flex-col gap-4">
              <legend className="mb-2 text-lg font-semibold">Your details</legend>
              <div>
                <label htmlFor="name" className={label}>
                  Your name
                </label>
                <input
                  id="name"
                  name="name"
                  required
                  maxLength={80}
                  autoComplete="name"
                  defaultValue={user?.name ?? ""}
                  className={textInput}
                />
                <p className="mt-1 text-sm text-muted">So the group knows who&apos;s paid.</p>
              </div>
              <div>
                <label htmlFor="email" className={label}>
                  Email
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  defaultValue={user?.email ?? ""}
                  className={textInput}
                />
                <p className="mt-1 text-sm text-muted">For your receipt.</p>
              </div>
            </fieldset>
            <button type="submit" className={primaryButton}>
              Pay
            </button>
            <p className="text-center text-xs text-muted">
              You pay {club!.name} directly, by card, Apple Pay or Google Pay, on Stripe&apos;s
              secure page. Anything paid over what&apos;s owing is given straight back. By paying
              you agree to BookOn&apos;s{" "}
              <a href="/terms" className="underline">
                terms
              </a>
              .
            </p>
          </form>
        ) : (
          <p className="mt-6 text-sm text-muted">
            {b.status === "cancelled"
              ? "This booking was cancelled. Anyone who paid has been refunded."
              : isReserved(b)
                ? "The time to pay a share has passed. Contact the person who booked."
                : "This booking is fully paid. Nothing more to pay."}
            {phone && ` Questions? Call ${club!.name} on ${formatAuPhone(phone)}.`}
          </p>
        )}
      </main>
    </>
  );
}
