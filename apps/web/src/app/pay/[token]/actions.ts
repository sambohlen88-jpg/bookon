"use server";

import { redirect } from "next/navigation";
import { parseAmountCents } from "@bookon/core";
import { teeBookingByShareToken } from "@bookon/db";
import {
  BookingProblem,
  PaymentError,
  startSharePayment,
  type ShareChoice,
} from "@bookon/payments";
import { currentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";

/**
 * A playing partner pays towards a split booking (Milestone 32): shares, the rest, or an amount
 * they choose. The amount is worked out on the server from the booking, never taken from the page.
 */
export async function payShare(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const page = `/pay/${encodeURIComponent(token)}`;
  const booking = await teeBookingByShareToken(getDb(), token);
  if (!booking) redirect(page);
  const ctx = await paymentContext();
  if (!ctx)
    redirect(`${page}?problem=${encodeURIComponent("Paying online isn't available right now.")}`);
  const picked = String(formData.get("choice") ?? "");
  let choice: ShareChoice;
  if (picked === "rest") choice = { kind: "rest" };
  else if (picked === "custom")
    choice = { kind: "custom", cents: parseAmountCents(String(formData.get("amount") ?? "")) };
  else if (picked.startsWith("share:")) {
    const player = picked.slice("share:".length);
    choice = { kind: "shares", player, count: Number(formData.get(`count-${player}`) ?? 1) };
  } else redirect(`${page}?problem=${encodeURIComponent("Choose how much to pay.")}`);
  const user = await currentUser();
  let url: string;
  try {
    url = await startSharePayment(ctx!, booking!, {
      choice: choice!,
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      userId: user?.id ?? null,
    });
  } catch (error) {
    if (error instanceof BookingProblem || error instanceof PaymentError)
      redirect(`${page}?problem=${encodeURIComponent(error.message)}`);
    throw error;
  }
  redirect(url);
}
