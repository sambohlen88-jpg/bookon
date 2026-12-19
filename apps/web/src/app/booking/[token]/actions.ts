"use server";

import { redirect } from "next/navigation";
import { teeBookingByToken } from "@bookon/db";
import { BookingProblem, PaymentError, cancelTeeBookingByGolfer } from "@bookon/payments";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";

/** The golfer cancels inside the free window, for a full refund (Milestone 31). */
export async function cancelMyTeeBooking(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const booking = await teeBookingByToken(getDb(), token);
  const page = `/booking/${encodeURIComponent(token)}`;
  if (!booking) redirect(page);
  if (formData.get("sure") !== "yes")
    redirect(`${page}?problem=${encodeURIComponent("Tick the box to confirm.")}`);
  const ctx = await paymentContext();
  if (!ctx)
    redirect(
      `${page}?problem=${encodeURIComponent("Cancelling online isn't available right now. Contact the club.")}`,
    );
  try {
    await cancelTeeBookingByGolfer(ctx!, booking!);
  } catch (error) {
    if (error instanceof BookingProblem || error instanceof PaymentError)
      redirect(`${page}?problem=${encodeURIComponent(error.message)}`);
    throw error;
  }
  redirect(`${page}?cancelled=1`);
}
