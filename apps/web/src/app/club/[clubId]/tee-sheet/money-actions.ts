"use server";

import { notFound, redirect } from "next/navigation";
import { confirmReservedTeeBooking, setCounterPaid, teeBookingById } from "@bookon/db";
import {
  BookingProblem,
  PaymentError,
  cancelTeeBookingByClub,
  partRefundTeeBooking,
  teeBookingPaidAtCounter,
} from "@bookon/payments";
import type { FormProblem } from "@/components/tee-sheet/action-form";
import { recentlyChecked, requireClub } from "@/lib/access";
import { clubSheetHref } from "@/lib/club-sheet";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";

/**
 * Money on the tee sheet (Milestone 31): refunds and cancelling paid online bookings, and the
 * "Paid at the counter" tick. Refunds and paid cancellations ask the person to confirm it's them
 * first. Each decision has its own action.
 */

const field = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

async function teamBooking(form: FormData) {
  const clubId = field(form, "clubId");
  const access = await requireClub(clubId, `/club/${clubId}/tee-sheet`);
  const booking = await teeBookingById(getDb(), field(form, "bookingId"));
  if (!booking || booking.clubId !== access.club.id) notFound();
  const page = `/club/${access.club.id}/tee-sheet/bookings/${booking!.id}`;
  return { ...access, booking: booking!, page };
}

/** Money needs a recent "Confirm it's you"; send them there and back to this booking. */
async function moneyContext(
  page: string,
): Promise<
  { ctx: NonNullable<Awaited<ReturnType<typeof paymentContext>>> } | { result: FormProblem }
> {
  if (!(await recentlyChecked()))
    return { result: { problem: null, goTo: `/signin/check?next=${encodeURIComponent(page)}` } };
  const ctx = await paymentContext();
  if (!ctx) return { result: { problem: "Payments aren't available right now." } };
  return { ctx };
}

function problemOf(error: unknown): FormProblem {
  if (error instanceof BookingProblem || error instanceof PaymentError)
    return { problem: error.message };
  throw error;
}

async function cancelPaid(form: FormData, refund: boolean): Promise<FormProblem> {
  const { club, booking, page, actor } = await teamBooking(form);
  if (form.get("confirm") !== "1") return { problem: "Tick the box to confirm." };
  const money = await moneyContext(page);
  if ("result" in money) return money.result;
  try {
    const done = await cancelTeeBookingByClub(money.ctx, booking, {
      refund,
      by: actor.email,
      reason: field(form, "reason").slice(0, 300),
    });
    if (!done) return { problem: "That booking was already cancelled." };
  } catch (error) {
    return problemOf(error);
  }
  return {
    problem: null,
    goTo: clubSheetHref(club.id, booking.courseId, booking.playDate, { cancelled: "1" }, booking),
  };
}

export async function cancelAndRefund(_: FormProblem, form: FormData): Promise<FormProblem> {
  return cancelPaid(form, true);
}

export async function cancelNoRefund(_: FormProblem, form: FormData): Promise<FormProblem> {
  return cancelPaid(form, false);
}

/** "$12.50" or "12.5" as 1250 cents, or NaN. */
function dollarsToCents(text: string): number {
  const clean = text.replace(/[$,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : NaN;
}

export async function refundPart(_: FormProblem, form: FormData): Promise<FormProblem> {
  const { booking, page, actor } = await teamBooking(form);
  const amountCents = dollarsToCents(field(form, "amount"));
  if (!Number.isFinite(amountCents)) return { problem: "Enter the amount in dollars, like 12.50." };
  const money = await moneyContext(page);
  if ("result" in money) return money.result;
  try {
    const done = await partRefundTeeBooking(money.ctx, booking, {
      amountCents,
      reason: field(form, "reason"),
      by: actor.email,
    });
    if (!done)
      return { problem: "Someone else just changed this booking. Check it and try again." };
  } catch (error) {
    return problemOf(error);
  }
  return { problem: null, goTo: `${page}?refunded=1` };
}

/** A phone booking or walk-in paid at the pro shop. No money moves in BookOn. */
export async function markCounterPaid(form: FormData) {
  const { booking, page, actor } = await teamBooking(form);
  await setCounterPaid(getDb(), booking.id, true, actor, new Date());
  redirect(page);
}

export async function undoCounterPaid(form: FormData) {
  const { booking, page, actor } = await teamBooking(form);
  await setCounterPaid(getDb(), booking.id, false, actor, new Date());
  redirect(page);
}

/**
 * A reserved split booking (Milestone 32): the golfer paid what was owing at the pro shop. That
 * confirms it, and the saved card is let go. No money moves in BookOn.
 */
export async function markRestPaidAtCounter(form: FormData) {
  const { booking, page, actor } = await teamBooking(form);
  const ctx = await paymentContext();
  if (ctx) await teeBookingPaidAtCounter(ctx, booking, true, actor);
  else {
    await setCounterPaid(getDb(), booking.id, true, actor, new Date());
    await confirmReservedTeeBooking(getDb(), booking.id, new Date());
  }
  redirect(page);
}
