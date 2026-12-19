"use server";

import { redirect } from "next/navigation";
import { clubBySlug } from "@bookon/db";
import { BookingProblem, PaymentError, startTeeCheckout } from "@bookon/payments";
import { currentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";

export interface BookState {
  problem: string | null;
}

/**
 * Hold the time and open the checkout (Milestone 31). Prices come from the club's price list on
 * the server, never from the form.
 */
export async function startBooking(_state: BookState, formData: FormData): Promise<BookState> {
  const field = (name: string) => String(formData.get(name) ?? "");
  const club = await clubBySlug(getDb(), field("club"));
  const ctx = await paymentContext();
  if (!club || !ctx) return { problem: "Online booking isn't available right now. Call the club." };
  const players: Record<string, number> = {};
  for (const type of formData.getAll("type")) {
    const t = String(type);
    players[t] = (players[t] ?? 0) + 1;
  }
  const others = formData
    .getAll("other")
    .map((n) => String(n).trim())
    .filter(Boolean)
    .join(", ");
  const user = await currentUser();
  let url: string;
  try {
    url = await startTeeCheckout(ctx, {
      club,
      courseId: field("courseId"),
      date: field("date"),
      time: field("time"),
      tee: field("tee") === "10" ? 10 : 1,
      holes: field("holes") === "9" ? 9 : 18,
      players,
      name: field("name"),
      otherNames: others || null,
      phone: field("phone"),
      email: field("email"),
      userId: user?.id ?? null,
    });
  } catch (error) {
    if (error instanceof BookingProblem || error instanceof PaymentError)
      return { problem: error.message };
    throw error;
  }
  redirect(url);
}
