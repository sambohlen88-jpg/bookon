"use server";

import { redirect } from "next/navigation";
import { saveOnlineBookingSettings } from "@bookon/db";
import { clubTakesTeeBookings } from "@bookon/payments";
import { requireClub, requireRecentCheck } from "@/lib/access";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";

/** The club's online booking settings (Milestone 31). Only the owner changes them. */
export async function saveOnlineBooking(formData: FormData) {
  const clubId = String(formData.get("clubId") ?? "");
  const page = `/club/${clubId}/online-booking`;
  const { club, role, actor } = await requireClub(clubId, page);
  const back = (query: Record<string, string>): never =>
    redirect(`${page}?${new URLSearchParams(query)}`);
  if (role !== "owner") back({ problem: "Only the club's owner can change online booking." });
  await requireRecentCheck(page);
  const on = formData.get("online") === "yes";
  const ctx = await paymentContext();
  if (
    on &&
    !(ctx && club.paymentsReady && clubTakesTeeBookings(ctx, { ...club, onlineBooking: true }))
  )
    back({ problem: "Set up payments first, then turn on online booking." });
  const result = await saveOnlineBookingSettings(
    getDb(),
    club.id,
    {
      onlineBooking: on,
      freeCancelHours: Number(formData.get("freeCancelHours")),
      emailOnlineBookings: formData.get("emailClub") === "yes",
    },
    actor,
  );
  if ("problem" in result) back({ problem: result.problem });
  back({ saved: "1" });
}
