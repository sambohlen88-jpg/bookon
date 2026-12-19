import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { cookies } from "next/headers";
import {
  createPasskeyChallenge,
  PASSKEY_CHALLENGE_TTL_MS,
  passkeyByCredentialId,
  takePasskeyChallenge,
  type Passkey,
  type PasskeyPurpose,
  type User,
} from "@bookon/db";
import { getDb } from "./db";
import { siteOrigin } from "./site";

/**
 * Passkeys (Milestone 31): the device keeps a private key and proves it has it, so there's no
 * password to steal or reuse. The passkey belongs to the site's domain (bookon.au), so it only
 * works there.
 */

const CHALLENGE_COOKIE = "bookon_passkey";

async function relyingParty(): Promise<{ origin: string; rpID: string }> {
  const origin = await siteOrigin();
  return { origin, rpID: new URL(origin).hostname };
}

async function rememberChallenge(
  challenge: string,
  userId: string | null,
  purpose: PasskeyPurpose,
): Promise<void> {
  const id = await createPasskeyChallenge(getDb(), { challenge, userId, purpose }, new Date());
  (await cookies()).set(CHALLENGE_COOKIE, id, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: PASSKEY_CHALLENGE_TTL_MS / 1000,
    path: "/",
  });
}

async function takeChallenge(
  purpose: PasskeyPurpose,
): Promise<{ challenge: string; userId: string | null } | null> {
  const jar = await cookies();
  const id = jar.get(CHALLENGE_COOKIE)?.value;
  jar.delete(CHALLENGE_COOKIE);
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  return takePasskeyChallenge(getDb(), id, purpose, new Date());
}

/** Options for the device to make a new passkey for this account. */
export async function addPasskeyOptions(
  user: User,
  existing: Passkey[],
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const { rpID } = await relyingParty();
  const options = await generateRegistrationOptions({
    rpName: "BookOn",
    rpID,
    userName: user.email,
    userDisplayName: user.name ?? user.email,
    userID: isoBase64URL.toBuffer(isoBase64URL.fromUTF8String(user.id)),
    attestationType: "none",
    // Don't make a second passkey on a device that already has one for this account.
    excludeCredentials: existing.map((p) => ({
      id: p.credentialId,
      transports: (p.transports ?? undefined) as AuthenticatorTransport[] | undefined,
    })),
    // A passkey that can sign in without typing the email first.
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  await rememberChallenge(options.challenge, user.id, "add");
  return options;
}

/** Check the new passkey the device made. Returns what to store, or null. */
export async function verifyNewPasskey(
  user: User,
  response: RegistrationResponseJSON,
): Promise<{
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string[] | null;
} | null> {
  const stored = await takeChallenge("add");
  if (!stored || stored.userId !== user.id) return null;
  const { origin, rpID } = await relyingParty();
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: stored.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: false,
  }).catch(() => null);
  if (!result?.verified) return null;
  const { credential } = result.registrationInfo;
  return {
    credentialId: credential.id,
    publicKey: isoBase64URL.fromBuffer(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ?? null,
  };
}

/**
 * Options to sign in or confirm it's them. Signing in lets the device offer any BookOn passkey;
 * a check only accepts this account's passkeys.
 */
export async function passkeySignInOptions(
  purpose: "sign-in" | "check",
  user: User | null,
  theirs: Passkey[],
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const { rpID } = await relyingParty();
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "preferred",
    allowCredentials:
      purpose === "check"
        ? theirs.map((p) => ({
            id: p.credentialId,
            transports: (p.transports ?? undefined) as AuthenticatorTransport[] | undefined,
          }))
        : [],
  });
  await rememberChallenge(options.challenge, user?.id ?? null, purpose);
  return options;
}

/** Check the device's answer. Returns the passkey's owner and new counter, or null. */
export async function verifyPasskeyUse(
  purpose: "sign-in" | "check",
  response: AuthenticationResponseJSON,
): Promise<{ user: User; passkey: Passkey; newCounter: number } | null> {
  const stored = await takeChallenge(purpose);
  if (!stored) return null;
  const found = await passkeyByCredentialId(getDb(), response.id);
  if (!found) return null;
  if (purpose === "check" && stored.userId !== found.user.id) return null;
  const { origin, rpID } = await relyingParty();
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: stored.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: {
      id: found.passkey.credentialId,
      publicKey: isoBase64URL.toBuffer(found.passkey.publicKey),
      counter: found.passkey.counter,
      transports: (found.passkey.transports ?? undefined) as AuthenticatorTransport[] | undefined,
    },
    requireUserVerification: false,
  }).catch(() => null);
  if (!result?.verified) return null;
  return {
    user: found.user,
    passkey: found.passkey,
    newCounter: result.authenticationInfo.newCounter,
  };
}
