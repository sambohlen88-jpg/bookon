import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, count, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { normaliseAuPhone, type ClickSource } from "@bookon/core";
import type { Database } from "./client";
import { subscribeNewsletter, unsubscribeNewsletter } from "./newsletter";
import {
  clickEvents,
  courses,
  favourites,
  passkeyChallenges,
  signInTokens,
  users,
  userSessions,
} from "./schema";

/** How long an emailed sign-in link works. */
export const SIGN_IN_LINK_TTL_MS = 15 * 60 * 1000;
/** Most sign-in emails one address can be sent in an hour, so nobody can flood an inbox. */
export const SIGN_IN_LINKS_PER_HOUR = 5;
/** How long a device stays signed in. */
export const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export type User = typeof users.$inferSelect;

/** Lower case and trimmed, or null when it doesn't look like an email address. */
export function normaliseEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Only follow `next` to a path on this site, never another site. */
export function safeNextPath(next: string | null | undefined): string | null {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

/** Wrong codes allowed on one email before that code stops working. */
export const CODE_ATTEMPTS = 5;
/** Refunds and payment settings ask them to prove it's them again after this long (Milestone 31). */
export const CHECK_TTL_MS = 15 * 60 * 1000;

function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function codeHash(email: string, code: string): string {
  return hashToken(`${email}:${code}`);
}

/** Six digits, ignoring spaces, or null. */
export function cleanCode(input: string): string | null {
  const code = input.replace(/\s/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}

/**
 * Create a one-use sign-in link and its 6-digit code (Milestone 31), or refuse if too many were
 * sent this hour. Either one signs in, once.
 */
export async function createSignInToken(
  db: Database,
  email: string,
  next: string | null,
  now: Date,
  /** They ticked "Send me BookOn news" (Milestone 27); recorded once they use the link. */
  newsletter = false,
  purpose: "sign-in" | "check" = "sign-in",
): Promise<{ token: string; code: string } | { error: "rate-limited" }> {
  const [recent] = await db
    .select({ n: count() })
    .from(signInTokens)
    .where(
      and(
        eq(signInTokens.email, email),
        gt(signInTokens.createdAt, new Date(now.getTime() - 60 * 60 * 1000)),
      ),
    );
  if ((recent?.n ?? 0) >= SIGN_IN_LINKS_PER_HOUR) return { error: "rate-limited" };

  const token = newToken();
  const code = newCode();
  await db.insert(signInTokens).values({
    email,
    tokenHash: hashToken(token),
    codeHash: codeHash(email, code),
    purpose,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SIGN_IN_LINK_TTL_MS),
    next: safeNextPath(next),
    newsletter,
  });
  return { token, code };
}

export interface SignInResult {
  sessionToken: string;
  user: User;
  next: string | null;
}

type SignInMethod = "link" | "code" | "passkey";
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Start a device session for a proven email: creates the account on first sign-in. */
async function startSession(
  tx: Tx | Database,
  email: string,
  method: SignInMethod,
  device: string | null,
  anonymousSessionId: string | null,
  now: Date,
): Promise<{ sessionToken: string; user: User }> {
  const [user] = await tx
    .insert(users)
    .values({ email, createdAt: now, lastSignInAt: now })
    .onConflictDoUpdate({ target: users.email, set: { lastSignInAt: now } })
    .returning();
  const sessionToken = newToken();
  await tx.insert(userSessions).values({
    userId: user!.id,
    tokenHash: hashToken(sessionToken),
    createdAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    device,
    method,
    checkedAt: now,
  });
  if (anonymousSessionId) {
    await tx
      .update(clickEvents)
      .set({ userId: user!.id })
      .where(
        and(eq(clickEvents.anonymousSessionId, anonymousSessionId), isNull(clickEvents.userId)),
      );
  }
  return { sessionToken, user: user! };
}

async function afterSignIn(
  db: Database,
  result: { sessionToken: string; user: User; next: string | null; newsletter: boolean } | null,
  now: Date,
): Promise<SignInResult | null> {
  if (!result) return null;
  // Only now is the email address proven theirs, so only now are they added to the newsletter.
  if (result.newsletter)
    await subscribeNewsletter(db, { email: result.user.email, source: "signin", now });
  return { sessionToken: result.sessionToken, user: result.user, next: result.next };
}

/**
 * Use a sign-in link: creates the account on first sign-in, starts a device
 * session, and adds this device's earlier clicks to the golfer's visits.
 */
export async function consumeSignInToken(
  db: Database,
  token: string,
  anonymousSessionId: string | null,
  now: Date,
  device: string | null = null,
): Promise<SignInResult | null> {
  const result = await db.transaction(async (tx) => {
    const [link] = await tx
      .select()
      .from(signInTokens)
      .where(
        and(
          eq(signInTokens.tokenHash, hashToken(token)),
          eq(signInTokens.purpose, "sign-in"),
          isNull(signInTokens.usedAt),
          gt(signInTokens.expiresAt, now),
        ),
      );
    if (!link) return null;
    await tx.update(signInTokens).set({ usedAt: now }).where(eq(signInTokens.id, link.id));
    const started = await startSession(tx, link.email, "link", device, anonymousSessionId, now);
    return { ...started, next: link.next, newsletter: link.newsletter };
  });
  return afterSignIn(db, result, now);
}

/**
 * Find a live code for this email and use it, or count a wrong try. Codes from any unused email
 * sent in the last 15 minutes work, as people often open an older email.
 */
async function takeCode(
  tx: Tx,
  email: string,
  code: string,
  purpose: "sign-in" | "check",
  now: Date,
): Promise<typeof signInTokens.$inferSelect | null> {
  const live = await tx
    .select()
    .from(signInTokens)
    .where(
      and(
        eq(signInTokens.email, email),
        eq(signInTokens.purpose, purpose),
        isNull(signInTokens.usedAt),
        gt(signInTokens.expiresAt, now),
        lt(signInTokens.attempts, CODE_ATTEMPTS),
      ),
    )
    .for("update");
  const hash = codeHash(email, code);
  const match = live.find((t) => t.codeHash === hash);
  if (!match) {
    if (live.length > 0)
      await tx
        .update(signInTokens)
        .set({ attempts: sql`${signInTokens.attempts} + 1` })
        .where(
          inArray(
            signInTokens.id,
            live.map((t) => t.id),
          ),
        );
    return null;
  }
  await tx.update(signInTokens).set({ usedAt: now }).where(eq(signInTokens.id, match.id));
  return match;
}

/** Sign in with the 6-digit code from the email (Milestone 31). Null when it's wrong or used. */
export async function consumeSignInCode(
  db: Database,
  email: string,
  code: string,
  anonymousSessionId: string | null,
  now: Date,
  device: string | null = null,
): Promise<SignInResult | null> {
  const result = await db.transaction(async (tx) => {
    const link = await takeCode(tx, email, code, "sign-in", now);
    if (!link) return null;
    const started = await startSession(tx, email, "code", device, anonymousSessionId, now);
    return { ...started, next: link.next, newsletter: link.newsletter };
  });
  return afterSignIn(db, result, now);
}

/** Sign in after a passkey was verified (Milestone 31). */
export async function startPasskeySession(
  db: Database,
  user: User,
  device: string | null,
  anonymousSessionId: string | null,
  now: Date,
): Promise<SignInResult> {
  const started = await db.transaction((tx) =>
    startSession(tx, user.email, "passkey", device, anonymousSessionId, now),
  );
  return { ...started, next: null };
}

/** Confirm it's still them with a code sent to their email (Milestone 31). */
export async function confirmCheckCode(
  db: Database,
  sessionToken: string,
  code: string,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: userSessions.id, email: users.email })
      .from(userSessions)
      .innerJoin(users, eq(users.id, userSessions.userId))
      .where(
        and(eq(userSessions.tokenHash, hashToken(sessionToken)), gt(userSessions.expiresAt, now)),
      );
    if (!row) return false;
    if (!(await takeCode(tx, row.email, code, "check", now))) return false;
    await tx.update(userSessions).set({ checkedAt: now }).where(eq(userSessions.id, row.id));
    return true;
  });
}

/** Record that this device just proved it's them (a passkey check). */
export async function markSessionChecked(
  db: Database,
  sessionToken: string,
  now: Date,
): Promise<void> {
  await db
    .update(userSessions)
    .set({ checkedAt: now })
    .where(eq(userSessions.tokenHash, hashToken(sessionToken)));
}

/** The signed-in golfer for a device cookie, or null. */
export async function userForSession(
  db: Database,
  sessionToken: string,
  now: Date,
): Promise<User | null> {
  const [row] = await db
    .select({ user: users })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(
      and(eq(userSessions.tokenHash, hashToken(sessionToken)), gt(userSessions.expiresAt, now)),
    );
  return row?.user ?? null;
}

export interface DeviceSession {
  user: User;
  /** When this device signed in. */
  startedAt: Date;
  /** When they last proved it was them on this device. */
  checkedAt: Date;
}

/** The signed-in golfer and when this device signed in, or null. */
export async function sessionForToken(
  db: Database,
  sessionToken: string,
  now: Date,
): Promise<DeviceSession | null> {
  const [row] = await db
    .select({
      user: users,
      startedAt: userSessions.createdAt,
      checkedAt: userSessions.checkedAt,
    })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(
      and(eq(userSessions.tokenHash, hashToken(sessionToken)), gt(userSessions.expiresAt, now)),
    );
  return row ? { ...row, checkedAt: row.checkedAt ?? row.startedAt } : null;
}

export async function endSession(db: Database, sessionToken: string): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.tokenHash, hashToken(sessionToken)));
}

export interface SignedInDevice {
  id: string;
  device: string | null;
  method: SignInMethod | null;
  startedAt: Date;
  /** The device asking. */
  current: boolean;
}

/** Devices signed in to this account, newest first (Milestone 31). */
export async function listSignedInDevices(
  db: Database,
  userId: string,
  currentToken: string | null,
  now: Date,
): Promise<SignedInDevice[]> {
  const rows = await db
    .select()
    .from(userSessions)
    .where(and(eq(userSessions.userId, userId), gt(userSessions.expiresAt, now)))
    .orderBy(desc(userSessions.createdAt));
  const mine = currentToken ? hashToken(currentToken) : null;
  return rows.map((r) => ({
    id: r.id,
    device: r.device,
    method: r.method,
    startedAt: r.createdAt,
    current: r.tokenHash === mine,
  }));
}

/** Sign one of their devices out. */
export async function endDeviceSession(db: Database, userId: string, id: string): Promise<void> {
  await db
    .delete(userSessions)
    .where(and(eq(userSessions.id, id), eq(userSessions.userId, userId)));
}

/** Sign out everywhere: every device on the account, this one included. */
export async function endAllSessions(db: Database, userId: string): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.userId, userId));
}

/** Save the name and phone that fill in bookings (Milestone 31). Empty clears them. */
export async function saveProfile(
  db: Database,
  userId: string,
  input: { name: string; phone: string },
): Promise<{ ok: true } | { problem: string }> {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length > 80) return { problem: "That name is a bit long. Keep it under 80 characters." };
  const phoneText = input.phone.trim();
  const phone = phoneText ? normaliseAuPhone(phoneText) : null;
  if (phoneText && !phone)
    return { problem: "That doesn't look like an Australian phone number. Try 04xx xxx xxx." };
  await db
    .update(users)
    .set({ name: name || null, phone })
    .where(eq(users.id, userId));
  return { ok: true };
}

/** A short label for a browser, from its user agent: "iPhone · Safari". */
export function deviceLabel(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent;
  const system = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /CrOS/.test(ua)
              ? "Chromebook"
              : /Linux/.test(ua)
                ? "Linux"
                : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /SamsungBrowser/.test(ua)
      ? "Samsung Internet"
      : /Firefox\/|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const label = [system, browser].filter(Boolean).join(" · ");
  return label || null;
}

/**
 * Delete sign-in emails, passkey challenges and devices that expired more than a day ago
 * (Milestone 31). Run by the worker, so these tables don't grow forever.
 */
export async function tidySignIns(db: Database, now: Date): Promise<number> {
  const before = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const tokens = await db
    .delete(signInTokens)
    .where(lt(signInTokens.expiresAt, before))
    .returning({ id: signInTokens.id });
  const challenges = await db
    .delete(passkeyChallenges)
    .where(lt(passkeyChallenges.expiresAt, before))
    .returning({ id: passkeyChallenges.id });
  const sessions = await db
    .delete(userSessions)
    .where(lt(userSessions.expiresAt, before))
    .returning({ id: userSessions.id });
  return tokens.length + challenges.length + sessions.length;
}

/**
 * Delete an account and everything tied to it: devices, favourites, alerts
 * and their notifications. Clicks stay in club reports, but no longer point to the golfer.
 */
export async function deleteUser(db: Database, userId: string): Promise<void> {
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  await db.delete(users).where(eq(users.id, userId));
  // Off the newsletter too (Milestone 27). The address stays as unsubscribed so it isn't re-added.
  if (user)
    await unsubscribeNewsletter(db, { email: user.email, via: "account-deleted", now: new Date() });
}

export interface FavouriteCourse {
  id: string;
  slug: string;
  name: string;
  suburb: string;
  kind: "course" | "simulator" | "range";
}

export async function listFavourites(db: Database, userId: string): Promise<FavouriteCourse[]> {
  return db
    .select({
      id: courses.id,
      slug: courses.slug,
      name: courses.name,
      suburb: courses.suburb,
      kind: courses.kind,
    })
    .from(favourites)
    .innerJoin(courses, eq(courses.id, favourites.courseId))
    .where(eq(favourites.userId, userId))
    .orderBy(courses.name);
}

export async function setFavourite(
  db: Database,
  userId: string,
  courseId: string,
  on: boolean,
  now: Date,
) {
  if (on) {
    await db.insert(favourites).values({ userId, courseId, createdAt: now }).onConflictDoNothing();
  } else {
    await db
      .delete(favourites)
      .where(and(eq(favourites.userId, userId), eq(favourites.courseId, courseId)));
  }
}

export interface Visit {
  clickedAt: Date;
  startTime: Date | null;
  courseSlug: string;
  courseName: string;
  source: ClickSource;
}

/** Tee times the golfer clicked through to, newest first. */
export async function listVisits(db: Database, userId: string, limit = 50): Promise<Visit[]> {
  return db
    .select({
      clickedAt: clickEvents.createdAt,
      startTime: clickEvents.startTime,
      courseSlug: courses.slug,
      courseName: courses.name,
      source: clickEvents.source,
    })
    .from(clickEvents)
    .innerJoin(courses, eq(courses.id, clickEvents.courseId))
    .where(eq(clickEvents.userId, userId))
    .orderBy(desc(clickEvents.createdAt))
    .limit(limit);
}

/** Forget the golfer's visits. The clicks stay in club reports, unlinked from them. */
export async function clearVisits(db: Database, userId: string): Promise<void> {
  await db.update(clickEvents).set({ userId: null }).where(eq(clickEvents.userId, userId));
}
