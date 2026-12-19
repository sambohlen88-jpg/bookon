"use server";

import { redirect } from "next/navigation";
import { endAllSessions, endDeviceSession, saveProfile } from "@bookon/db";
import { clearAuthCookie, currentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

/** Milestone 31: the details that fill in bookings, and the devices signed in. */

const SETTINGS = "/account?tab=settings";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function signedIn() {
  const user = await currentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(SETTINGS)}`);
  return user!;
}

export async function saveMyDetails(formData: FormData) {
  const user = await signedIn();
  const result = await saveProfile(getDb(), user.id, {
    name: String(formData.get("name") ?? ""),
    phone: String(formData.get("phone") ?? ""),
  });
  redirect(
    "problem" in result
      ? `${SETTINGS}&details=${encodeURIComponent(result.problem)}#details`
      : `${SETTINGS}&details=saved#details`,
  );
}

export async function signOutDevice(formData: FormData) {
  const user = await signedIn();
  const id = String(formData.get("id") ?? "");
  if (UUID.test(id)) await endDeviceSession(getDb(), user.id, id);
  redirect(`${SETTINGS}#devices`);
}

/** Every device, this one too: for a lost phone or a shared computer. */
export async function signOutEverywhere() {
  const user = await signedIn();
  await endAllSessions(getDb(), user.id);
  await clearAuthCookie();
  redirect("/signin?signedout=everywhere");
}
