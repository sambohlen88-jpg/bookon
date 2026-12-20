"use server";

import { notFound, redirect } from "next/navigation";
import { clubById, entryById, mpEntryById, teeBookingById, teePaymentById } from "@bookon/db";
import {
  PRACTICE_CARD,
  PRACTICE_DECLINED_CARD,
  PRACTICE_PREFIX,
  entryManageLink,
  entryPaid,
  mpEntryPaid,
  mpManageLink,
  teeManageLink,
  teePaymentPaid,
  teeShareLink,
} from "@bookon/payments";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";

async function practiceContext() {
  const ctx = await paymentContext();
  if (ctx?.payments.kind !== "practice") notFound();
  return ctx!;
}

/** Practice only: pretend the card was charged (events, match play and tee times), as Stripe would. */
export async function practicePay(formData: FormData) {
  const ctx = await practiceContext();
  const id = String(formData.get("id") ?? "");
  const entry = await entryById(getDb(), id);
  if (entry?.provider === "practice") {
    if (entry.status === "checkout" && entry.checkoutExpiresAt > ctx.now)
      await entryPaid(ctx, entry.id, `${PRACTICE_PREFIX}pi_${entry.id}`);
    redirect(`${entryManageLink(ctx.site, entry)}?paid=1`);
  }
  // A payment towards a tee booking (Milestones 31 and 32).
  const payment = await teePaymentById(getDb(), id);
  if (payment?.provider === "practice") {
    const tee = (await teeBookingById(getDb(), payment.bookingId))!;
    if (payment.status === "checkout" && payment.expiresAt && payment.expiresAt > ctx.now) {
      // A split booking keeps the booker's card: one that works at the deadline, or one that's declined.
      const card =
        payment.role === "booker" && tee.payBy
          ? {
              customerId: `${PRACTICE_PREFIX}cus_${tee.id}`,
              cardId: formData.get("card") === "declined" ? PRACTICE_DECLINED_CARD : PRACTICE_CARD,
            }
          : null;
      await teePaymentPaid(ctx, payment.id, `${PRACTICE_PREFIX}pi_${payment.id}`, card);
    }
    redirect(
      payment.role === "partner"
        ? `${teeShareLink(ctx.site, tee)}?paid=${payment.id}`
        : `${teeManageLink(ctx.site, tee)}?paid=1`,
    );
  }
  const mp = await mpEntryById(getDb(), id);
  if (mp?.provider !== "practice") notFound();
  if (mp!.status === "checkout" && mp!.checkoutExpiresAt && mp!.checkoutExpiresAt > ctx.now)
    await mpEntryPaid(ctx, mp!.id, `${PRACTICE_PREFIX}pi_${mp!.id}`);
  redirect(`${mpManageLink(ctx.site, mp!)}?paid=1`);
}

/** Practice only: leave the checkout, as Stripe's back link does. */
export async function practiceLeave(formData: FormData) {
  await practiceContext();
  const db = getDb();
  const id = String(formData.get("id") ?? "");
  const entry = await entryById(db, id);
  if (entry?.provider === "practice")
    redirect(`/competitions/${entry.eventId}?cancelled=${entry.id}`);
  const payment = await teePaymentById(db, id);
  if (payment?.provider === "practice") {
    const tee = (await teeBookingById(db, payment.bookingId))!;
    if (payment.role === "partner") redirect(`/pay/${tee.shareToken}`);
    const club = await clubById(db, tee.clubId);
    redirect(`/book/${club?.slug ?? ""}?left=${tee.manageToken}`);
  }
  const mp = await mpEntryById(db, id);
  if (mp?.provider !== "practice") notFound();
  redirect(`/matchplay/${mp!.compId}?cancelled=${mp!.id}`);
}
