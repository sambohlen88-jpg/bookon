import { and, asc, eq, gt } from "drizzle-orm";
import type { Database } from "./client";
import { passkeyChallenges, passkeys, users } from "./schema";

/**
 * Passkeys (Milestone 31). The web app checks the device's answer with @simplewebauthn/server;
 * this file only stores the public keys and the one-use challenges.
 */

/** How long the device has to answer a passkey prompt. */
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** Most passkeys on one account, so the list stays readable. */
export const MAX_PASSKEYS = 10;

export type Passkey = typeof passkeys.$inferSelect;
export type PasskeyPurpose = "add" | "sign-in" | "check";

export async function listPasskeys(db: Database, userId: string): Promise<Passkey[]> {
  return db
    .select()
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt));
}

export async function hasPasskey(db: Database, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: passkeys.id })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .limit(1);
  return Boolean(row);
}

/** A passkey and its owner, by the credential ID the device sent. */
export async function passkeyByCredentialId(
  db: Database,
  credentialId: string,
): Promise<{ passkey: Passkey; user: typeof users.$inferSelect } | null> {
  const [row] = await db
    .select({ passkey: passkeys, user: users })
    .from(passkeys)
    .innerJoin(users, eq(users.id, passkeys.userId))
    .where(eq(passkeys.credentialId, credentialId));
  return row ?? null;
}

export async function addPasskey(
  db: Database,
  input: {
    userId: string;
    credentialId: string;
    publicKey: string;
    counter: number;
    transports: string[] | null;
    name: string;
  },
  now: Date,
): Promise<Passkey> {
  const [row] = await db
    .insert(passkeys)
    .values({ ...input, name: input.name.slice(0, 60), createdAt: now })
    .returning();
  return row!;
}

/** After a sign-in or check: the device's new signature counter, and when it was used. */
export async function passkeyUsed(
  db: Database,
  id: string,
  counter: number,
  now: Date,
): Promise<void> {
  await db.update(passkeys).set({ counter, lastUsedAt: now }).where(eq(passkeys.id, id));
}

export async function removePasskey(db: Database, userId: string, id: string): Promise<void> {
  await db.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)));
}

/** Store a challenge for the device to sign. Returns its ID, kept in a cookie until the answer. */
export async function createPasskeyChallenge(
  db: Database,
  input: { challenge: string; userId: string | null; purpose: PasskeyPurpose },
  now: Date,
): Promise<string> {
  const [row] = await db
    .insert(passkeyChallenges)
    .values({
      ...input,
      createdAt: now,
      expiresAt: new Date(now.getTime() + PASSKEY_CHALLENGE_TTL_MS),
    })
    .returning({ id: passkeyChallenges.id });
  return row!.id;
}

/** Use up a challenge: it works once, for the purpose it was made for, before it expires. */
export async function takePasskeyChallenge(
  db: Database,
  id: string,
  purpose: PasskeyPurpose,
  now: Date,
): Promise<{ challenge: string; userId: string | null } | null> {
  const [row] = await db
    .delete(passkeyChallenges)
    .where(
      and(
        eq(passkeyChallenges.id, id),
        eq(passkeyChallenges.purpose, purpose),
        gt(passkeyChallenges.expiresAt, now),
      ),
    )
    .returning({ challenge: passkeyChallenges.challenge, userId: passkeyChallenges.userId });
  return row ?? null;
}
