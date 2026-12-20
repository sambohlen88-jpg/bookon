import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  laterChargeNote,
  perthDate,
} from "@bookon/core";
import {
  compById,
  entryById,
  entryTotalCents,
  eventById,
  mpEntryById,
  teeBookingById,
  teeBookingTotal,
  teePaymentById,
} from "@bookon/db";
import { practicePay, practiceLeave } from "@/app/dev/practice-pay/[id]/actions";
import { SiteHeader } from "@/components/site-header";
import { Notice, primaryButton, secondaryButton } from "@/components/ui";
import { getDb } from "@/lib/db";
import { bookingPayments } from "@/lib/payments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Practice checkout · BookOn", robots: { index: false } };

/**
 * Stands in for Stripe's checkout page on a local database with no Stripe
 * keys, so entering a competition or match play can be tried without moving money.
 */
export default async function PracticePayPage({ params }: { params: Promise<{ id: string }> }) {
  if ((await bookingPayments())?.kind !== "practice") notFound();
  const db = getDb();
  const { id } = await params;
  const now = new Date();
  const checkout = await practiceCheckout(db, id);
  if (!checkout) notFound();
  const open =
    checkout.status === "checkout" && checkout.expiresAt !== null && checkout.expiresAt > now;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-md px-4 pb-24 pt-6 md:pt-10">
        <p className="inline-block rounded-full bg-warning-bg px-3 py-1 text-sm font-semibold text-warning-fg">
          Practice: no money moves
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">Checkout</h1>
        <p className="mt-2 text-muted">
          On the real site this is Stripe&apos;s secure page, where the golfer enters their card or
          uses Apple Pay or Google Pay.
        </p>
        <div className="mt-6 rounded-xl border border-border p-4">
          <p className="font-semibold">{checkout.title}</p>
          {checkout.startTime && (
            <p className="mt-1 text-sm">
              {formatPerthDay(perthDate(checkout.startTime))}, {formatPerthTime(checkout.startTime)}
            </p>
          )}
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 text-sm tabular-nums">
            <dt>{checkout.item}</dt>
            <dd>{formatPrice(checkout.itemCents)}</dd>
            {checkout.feeCents > 0 && (
              <>
                <dt>BookOn booking fee</dt>
                <dd>{formatPrice(checkout.feeCents)}</dd>
              </>
            )}
            <dt className="font-semibold">Total</dt>
            <dd className="font-semibold">{formatPrice(checkout.totalCents)}</dd>
          </dl>
        </div>
        {open ? (
          <div className="mt-6 flex flex-col gap-3">
            {checkout.saveCardNote && (
              <p className="rounded-xl border border-brand p-4 text-sm font-medium">
                {checkout.saveCardNote}
              </p>
            )}
            <form action={practicePay}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="card" value="ok" />
              <button type="submit" className={`${primaryButton} w-full`}>
                Pay {formatPrice(checkout.totalCents)} (practice)
              </button>
            </form>
            {checkout.saveCardNote && (
              // Milestone 32: try what happens when the card is declined at the deadline.
              <form action={practicePay}>
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="card" value="declined" />
                <button type="submit" className={`${secondaryButton} w-full`}>
                  Pay with a card that&apos;s declined later (practice)
                </button>
              </form>
            )}
            <form action={practiceLeave}>
              <input type="hidden" name="id" value={id} />
              <button type="submit" className={`${secondaryButton} w-full`}>
                Back, without paying
              </button>
            </form>
          </div>
        ) : (
          <div className="mt-6">
            <Notice tone="info">This checkout has closed.</Notice>
          </div>
        )}
      </main>
    </>
  );
}

/** An event or match play entry, or a tee booking, at checkout, as the practice page shows it. */
async function practiceCheckout(
  db: ReturnType<typeof getDb>,
  id: string,
): Promise<{
  title: string;
  startTime: Date | null;
  item: string;
  itemCents: number;
  feeCents: number;
  totalCents: number;
  status: string;
  expiresAt: Date | null;
  /** Milestone 32: the booker agreeing to the rest going on their card later. */
  saveCardNote?: string | null;
} | null> {
  const entry = await entryById(db, id);
  if (entry) {
    const event = await eventById(db, entry.eventId);
    if (!event) return null;
    return {
      title: event.title,
      startTime: event.firstStart,
      item: `Entry fees, ${entry.playerCount} ${entry.playerCount === 1 ? "player" : "players"}`,
      itemCents: entry.feesCents,
      feeCents: entry.bookingFeeCents,
      totalCents: entryTotalCents(entry),
      status: entry.status,
      expiresAt: entry.checkoutExpiresAt,
    };
  }
  // A payment towards a tee time on a club's own page (Milestones 31 and 32): green fees only.
  const payment = await teePaymentById(db, id);
  const booking = payment ? await teeBookingById(db, payment.bookingId) : null;
  if (payment && booking) {
    const total = teeBookingTotal(booking);
    const split = payment.role === "booker" && booking.payBy !== null;
    return {
      title: payment.role === "partner" ? `Tee time booked by ${booking.name}` : "Tee time",
      startTime: booking.startTime,
      item:
        payment.role === "partner"
          ? "Your share of the green fees"
          : split
            ? `Green fees, your part of ${formatPrice(total)}`
            : `Green fees, ${booking.players} ${booking.players === 1 ? "player" : "players"}`,
      itemCents: payment.amountCents,
      feeCents: 0,
      totalCents: payment.amountCents,
      status: payment.status,
      expiresAt: payment.expiresAt,
      saveCardNote: split ? laterChargeNote(booking.payBy!, total - payment.amountCents) : null,
    };
  }
  const tee = await teeBookingById(db, id);
  if (tee?.source === "online") {
    const total = teeBookingTotal(tee);
    return {
      title: "Tee time",
      startTime: tee.startTime,
      item: `Green fees, ${tee.players} ${tee.players === 1 ? "player" : "players"}`,
      itemCents: total,
      feeCents: 0,
      totalCents: total,
      status: tee.status === "held" ? "checkout" : tee.status,
      expiresAt: tee.holdExpiresAt,
    };
  }
  const mp = await mpEntryById(db, id);
  if (mp) {
    const comp = await compById(db, mp.compId);
    if (!comp) return null;
    return {
      title: comp.title,
      startTime: null,
      item: `Entry fees, ${mp.players.length} ${mp.players.length === 1 ? "player" : "players"}`,
      itemCents: mp.feesCents,
      feeCents: mp.bookingFeeCents,
      totalCents: mp.feesCents + mp.bookingFeeCents,
      status: mp.status,
      expiresAt: mp.checkoutExpiresAt,
    };
  }
  return null;
}
