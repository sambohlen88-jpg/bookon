"use server";

import { notFound, redirect } from "next/navigation";
import { clubById, entryById, mpEntryById, teeBookingById } from "@bookon/db";
import {
  PRACTICE_PREFIX,
  entryManageLink,
  entryPaid,
  mpEntryPaid,
  mpManageLink,
  teeBookingPaid,
  teeManageLink,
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
  const tee = await teeBookingById(getDb(), id);
  if (tee?.provider === "practice") {
    if (tee.status === "held" && tee.holdExpiresAt && tee.holdExpiresAt > ctx.now)
      await teeBookingPaid(ctx, tee.id, `${PRACTICE_PREFIX}pi_${tee.id}`);
    redirect(`${teeManageLink(ctx.site, tee)}?paid=1`);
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
  const tee = await teeBookingById(db, id);
  if (tee?.provider === "practice") {
    const club = await clubById(db, tee.clubId);
    redirect(`/book/${club?.slug ?? ""}?left=${tee.manageToken}`);
  }
  const mp = await mpEntryById(db, id);
  if (mp?.provider !== "practice") notFound();
  redirect(`/matchplay/${mp!.compId}?cancelled=${mp!.id}`);
}
