"use server";

import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  addPasskey,
  cleanCode,
  consumeSignInCode,
  createSignInToken,
  deviceLabel,
  listPasskeys,
  markSessionChecked,
  MAX_PASSKEYS,
  normaliseEmail,
  passkeyUsed,
  removePasskey,
  safeNextPath,
  startPasskeySession,
  confirmCheckCode,
} from "@bookon/db";
import { checkCodeEmail, createMailer } from "@bookon/email";
import { recentlyChecked } from "@/lib/access";
import { authToken, currentUser, keepNewSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  addPasskeyOptions,
  passkeySignInOptions,
  verifyNewPasskey,
  verifyPasskeyUse,
} from "@/lib/passkeys";
import { SESSION_COOKIE, validSessionId } from "@/lib/session";

/**
 * Milestone 31 sign-in: the 6-digit code from the email, passkeys, and "Confirm it's you" before
 * refunds and payment settings. The emailed link still works too (app/actions.ts).
 */

function nextOf(formData: FormData): string {
  return safeNextPath(String(formData.get("next") ?? "")) ?? "";
}

async function device(): Promise<string | null> {
  return deviceLabel((await headers()).get("user-agent"));
}

async function anonymousSession(): Promise<string | null> {
  return validSessionId((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function signInWithCode(formData: FormData) {
  const email = normaliseEmail(String(formData.get("email") ?? ""));
  const code = cleanCode(String(formData.get("code") ?? ""));
  const next = nextOf(formData);
  if (!email) redirect("/signin?error=email");
  const tryAgain = `/signin?sent=${encodeURIComponent(email!)}&error=code${next ? `&next=${encodeURIComponent(next)}` : ""}`;
  if (!code) redirect(tryAgain);
  const result = await consumeSignInCode(
    getDb(),
    email!,
    code!,
    await anonymousSession(),
    new Date(),
    await device(),
  );
  if (!result) redirect(tryAgain);
  await keepNewSession(result!.sessionToken);
  redirect(next || result!.next || "/account");
}

/** "Confirm it's you": email a code to the signed-in person. */
export async function sendCheckCode(formData: FormData) {
  const next = nextOf(formData) || "/account";
  const user = await currentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(next)}`);
  const db = getDb();
  const result = await createSignInToken(db, user!.email, null, new Date(), false, "check");
  const back = `/signin/check?next=${encodeURIComponent(next)}`;
  if ("error" in result) redirect(`${back}&error=limit`);
  await createMailer(db).send(checkCodeEmail(user!.email, (result as { code: string }).code));
  redirect(`${back}&sent=1`);
}

export async function confirmWithCode(formData: FormData) {
  const next = nextOf(formData) || "/account";
  const token = await authToken();
  if (!token) redirect(`/signin?next=${encodeURIComponent(next)}`);
  const code = cleanCode(String(formData.get("code") ?? ""));
  const ok = code ? await confirmCheckCode(getDb(), token!, code, new Date()) : false;
  if (!ok) redirect(`/signin/check?next=${encodeURIComponent(next)}&sent=1&error=code`);
  redirect(next);
}

export type PasskeyStart =
  | { kind: "add"; options: PublicKeyCredentialCreationOptionsJSON }
  | { kind: "use"; options: PublicKeyCredentialRequestOptionsJSON }
  | { problem: string };

export type PasskeyFinish = { problem: string } | { goTo: string | null };

const NOT_SIGNED_IN = "You're not signed in any more. Sign in again, then try that.";
// A stolen session mustn't be able to add its own passkey, so adding one needs a recent check.
const CHECK_FIRST = "For safety, confirm it's you first, then add the passkey.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIDNT_WORK = "That passkey didn't work. Try again, or use the emailed code instead.";

/** Start adding a passkey to the signed-in account. */
export async function startAddPasskey(): Promise<PasskeyStart> {
  const user = await currentUser();
  if (!user) return { problem: NOT_SIGNED_IN };
  if (!(await recentlyChecked())) return { problem: CHECK_FIRST };
  const existing = await listPasskeys(getDb(), user.id);
  if (existing.length >= MAX_PASSKEYS)
    return { problem: `You have ${MAX_PASSKEYS} passkeys already. Remove one first.` };
  return { kind: "add", options: await addPasskeyOptions(user, existing) };
}

export async function finishAddPasskey(response: RegistrationResponseJSON): Promise<PasskeyFinish> {
  const user = await currentUser();
  if (!user) return { problem: NOT_SIGNED_IN };
  if (!(await recentlyChecked())) return { problem: CHECK_FIRST };
  const stored = await verifyNewPasskey(user, response);
  if (!stored) return { problem: "We couldn't add that passkey. Try again." };
  const db = getDb();
  const exists = (await listPasskeys(db, user.id)).some(
    (p) => p.credentialId === stored.credentialId,
  );
  if (!exists)
    await addPasskey(
      db,
      { userId: user.id, ...stored, name: (await device()) ?? "Passkey" },
      new Date(),
    );
  return { goTo: null };
}

/** Start signing in with any BookOn passkey on this device. */
export async function startPasskeySignIn(): Promise<PasskeyStart> {
  return { kind: "use", options: await passkeySignInOptions("sign-in", null, []) };
}

export async function finishPasskeySignIn(
  response: AuthenticationResponseJSON,
  next: string,
): Promise<PasskeyFinish> {
  const used = await verifyPasskeyUse("sign-in", response);
  if (!used) return { problem: DIDNT_WORK };
  const db = getDb();
  const now = new Date();
  await passkeyUsed(db, used.passkey.id, used.newCounter, now);
  const result = await startPasskeySession(
    db,
    used.user,
    await device(),
    await anonymousSession(),
    now,
  );
  await keepNewSession(result.sessionToken);
  return { goTo: safeNextPath(next) ?? "/account" };
}

/** Start "Confirm it's you" with one of this account's passkeys. */
export async function startPasskeyCheck(): Promise<PasskeyStart> {
  const user = await currentUser();
  if (!user) return { problem: NOT_SIGNED_IN };
  const theirs = await listPasskeys(getDb(), user.id);
  if (theirs.length === 0) return { problem: "You don't have a passkey yet. Use a code instead." };
  return { kind: "use", options: await passkeySignInOptions("check", user, theirs) };
}

export async function finishPasskeyCheck(
  response: AuthenticationResponseJSON,
  next: string,
): Promise<PasskeyFinish> {
  const token = await authToken();
  if (!token) return { problem: NOT_SIGNED_IN };
  const used = await verifyPasskeyUse("check", response);
  const user = await currentUser();
  if (!used || !user || used.user.id !== user.id) return { problem: DIDNT_WORK };
  const now = new Date();
  await passkeyUsed(getDb(), used.passkey.id, used.newCounter, now);
  await markSessionChecked(getDb(), token, now);
  return { goTo: safeNextPath(next) ?? "/account" };
}

export async function removeMyPasskey(formData: FormData) {
  const user = await currentUser();
  if (!user) redirect("/signin?next=/account");
  const id = String(formData.get("id") ?? "");
  if (UUID.test(id)) await removePasskey(getDb(), user!.id, id);
  redirect("/account#security");
}
