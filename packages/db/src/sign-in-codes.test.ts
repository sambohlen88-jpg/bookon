import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CHECK_TTL_MS,
  CODE_ATTEMPTS,
  cleanCode,
  consumeSignInCode,
  consumeSignInToken,
  createSignInToken,
  deviceLabel,
  endAllSessions,
  endDeviceSession,
  listSignedInDevices,
  saveProfile,
  sessionForToken,
  startPasskeySession,
  tidySignIns,
  confirmCheckCode,
} from "./accounts";
import { createDb, type DbHandle } from "./client";
import {
  addPasskey,
  createPasskeyChallenge,
  hasPasskey,
  listPasskeys,
  passkeyByCredentialId,
  removePasskey,
  takePasskeyChallenge,
} from "./passkeys";
import { passkeyChallenges, signInTokens, users } from "./schema";

/** Milestone 31: sign-in codes, "Confirm it's you", devices, details and passkeys. */

const now = new Date("2026-12-19T01:00:00Z");
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

let handle: DbHandle;

beforeAll(async () => {
  handle = createDb("pglite:memory");
  await handle.migrate();
});

afterAll(async () => {
  await handle.close();
});

beforeEach(async () => {
  await handle.db.delete(signInTokens);
  await handle.db.delete(passkeyChallenges);
  await handle.db.delete(users);
});

async function emailed(
  email = "sam@example.com",
  at = now,
  purpose: "sign-in" | "check" = "sign-in",
) {
  const sent = await createSignInToken(handle.db, email, "/book/x", at, false, purpose);
  if (!("token" in sent)) throw new Error("rate limited");
  return sent;
}

function wrong(code: string): string {
  return String((Number(code) + 1) % 1_000_000).padStart(6, "0");
}

describe("cleanCode", () => {
  it("takes six digits, with or without a space", () => {
    expect(cleanCode("123456")).toBe("123456");
    expect(cleanCode(" 123 456 ")).toBe("123456");
    expect(cleanCode("12345")).toBeNull();
    expect(cleanCode("12345a")).toBeNull();
  });
});

describe("sign-in codes", () => {
  it("signs in once with the code, keeping where they were going", async () => {
    const { code } = await emailed();
    expect(code).toMatch(/^\d{6}$/);
    const result = await consumeSignInCode(
      handle.db,
      "sam@example.com",
      code,
      null,
      minutes(1),
      "iPhone · Safari",
    );
    expect(result?.user.email).toBe("sam@example.com");
    expect(result?.next).toBe("/book/x");
    expect(
      await consumeSignInCode(handle.db, "sam@example.com", code, null, minutes(2)),
    ).toBeNull();
  });

  it("uses up the link too once the code is used, and the other way round", async () => {
    const first = await emailed();
    await consumeSignInCode(handle.db, "sam@example.com", first.code, null, minutes(1));
    expect(await consumeSignInToken(handle.db, first.token, null, minutes(1))).toBeNull();
    const second = await emailed();
    expect(await consumeSignInToken(handle.db, second.token, null, minutes(1))).not.toBeNull();
    expect(
      await consumeSignInCode(handle.db, "sam@example.com", second.code, null, minutes(1)),
    ).toBeNull();
  });

  it("only works for the email it was sent to, and expires after 15 minutes", async () => {
    const { code } = await emailed();
    expect(
      await consumeSignInCode(handle.db, "other@example.com", code, null, minutes(1)),
    ).toBeNull();
    expect(
      await consumeSignInCode(handle.db, "sam@example.com", code, null, minutes(16)),
    ).toBeNull();
  });

  it("stops working after a few wrong tries", async () => {
    const { code } = await emailed();
    for (let i = 0; i < CODE_ATTEMPTS; i++)
      expect(
        await consumeSignInCode(handle.db, "sam@example.com", wrong(code), null, minutes(1)),
      ).toBeNull();
    expect(
      await consumeSignInCode(handle.db, "sam@example.com", code, null, minutes(1)),
    ).toBeNull();
  });

  it("accepts the code from an older email that's still live", async () => {
    const older = await emailed("sam@example.com", now);
    await emailed("sam@example.com", minutes(2));
    expect(
      await consumeSignInCode(handle.db, "sam@example.com", older.code, null, minutes(3)),
    ).not.toBeNull();
  });

  it("won't sign in with a check code", async () => {
    const { code, token } = await emailed("sam@example.com", now, "check");
    expect(
      await consumeSignInCode(handle.db, "sam@example.com", code, null, minutes(1)),
    ).toBeNull();
    expect(await consumeSignInToken(handle.db, token, null, minutes(1))).toBeNull();
  });
});

describe("confirm it's you", () => {
  it("starts checked at sign-in, and a check code renews it", async () => {
    const { code } = await emailed();
    const signedIn = (await consumeSignInCode(
      handle.db,
      "sam@example.com",
      code,
      null,
      minutes(1),
    ))!;
    const session = await sessionForToken(handle.db, signedIn.sessionToken, minutes(2));
    expect(session?.checkedAt).toEqual(minutes(1));

    const later = 60;
    expect(minutes(later).getTime() - session!.checkedAt.getTime()).toBeGreaterThan(CHECK_TTL_MS);
    const check = await emailed("sam@example.com", minutes(later), "check");
    expect(
      await confirmCheckCode(handle.db, signedIn.sessionToken, wrong(check.code), minutes(later)),
    ).toBe(false);
    expect(
      await confirmCheckCode(handle.db, signedIn.sessionToken, check.code, minutes(later)),
    ).toBe(true);
    expect(
      (await sessionForToken(handle.db, signedIn.sessionToken, minutes(later)))?.checkedAt,
    ).toEqual(minutes(later));
  });

  it("won't accept another account's code", async () => {
    const sam = await emailed("sam@example.com");
    const signedIn = (await consumeSignInCode(
      handle.db,
      "sam@example.com",
      sam.code,
      null,
      minutes(1),
    ))!;
    const other = await emailed("jo@example.com", minutes(2), "check");
    expect(await confirmCheckCode(handle.db, signedIn.sessionToken, other.code, minutes(2))).toBe(
      false,
    );
  });
});

describe("signed-in devices", () => {
  it("lists devices with the current one marked, and signs them out", async () => {
    const a = await emailed();
    const phone = (await consumeSignInCode(
      handle.db,
      "sam@example.com",
      a.code,
      null,
      minutes(1),
      "iPhone · Safari",
    ))!;
    const b = await emailed("sam@example.com", minutes(2));
    const laptop = (await consumeSignInToken(
      handle.db,
      b.token,
      null,
      minutes(3),
      "Mac · Chrome",
    ))!;

    const devices = await listSignedInDevices(
      handle.db,
      phone.user.id,
      laptop.sessionToken,
      minutes(4),
    );
    expect(devices.map((d) => [d.device, d.method, d.current])).toEqual([
      ["Mac · Chrome", "link", true],
      ["iPhone · Safari", "code", false],
    ]);

    await endDeviceSession(handle.db, phone.user.id, devices[1]!.id);
    expect(await sessionForToken(handle.db, phone.sessionToken, minutes(5))).toBeNull();
    expect(await sessionForToken(handle.db, laptop.sessionToken, minutes(5))).not.toBeNull();

    await endAllSessions(handle.db, phone.user.id);
    expect(await sessionForToken(handle.db, laptop.sessionToken, minutes(5))).toBeNull();
  });

  it("names devices from the browser", () => {
    expect(
      deviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("iPhone · Safari");
    expect(
      deviceLabel(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      ),
    ).toBe("Windows · Edge");
    expect(deviceLabel(null)).toBeNull();
  });
});

describe("your details", () => {
  it("saves a name and an Australian mobile, and refuses other numbers", async () => {
    const { code } = await emailed();
    const { user } = (await consumeSignInCode(
      handle.db,
      "sam@example.com",
      code,
      null,
      minutes(1),
    ))!;
    expect(
      await saveProfile(handle.db, user.id, { name: " Sam  Smith ", phone: "0412 345 678" }),
    ).toEqual({ ok: true });
    const [saved] = await handle.db.select().from(users);
    expect([saved!.name, saved!.phone]).toEqual(["Sam Smith", "+61412345678"]);
    expect(await saveProfile(handle.db, user.id, { name: "Sam", phone: "12345" })).toHaveProperty(
      "problem",
    );
    expect(await saveProfile(handle.db, user.id, { name: "", phone: "" })).toEqual({ ok: true });
    const [cleared] = await handle.db.select().from(users);
    expect([cleared!.name, cleared!.phone]).toEqual([null, null]);
  });
});

describe("passkeys", () => {
  it("stores public keys per account and signs in with one", async () => {
    const { code } = await emailed();
    const { user } = (await consumeSignInCode(
      handle.db,
      "sam@example.com",
      code,
      null,
      minutes(1),
    ))!;
    expect(await hasPasskey(handle.db, user.id)).toBe(false);
    const key = await addPasskey(
      handle.db,
      {
        userId: user.id,
        credentialId: "cred-1",
        publicKey: "pk",
        counter: 0,
        transports: ["internal"],
        name: "iPhone · Safari",
      },
      minutes(2),
    );
    expect(await hasPasskey(handle.db, user.id)).toBe(true);
    expect((await passkeyByCredentialId(handle.db, "cred-1"))?.user.id).toBe(user.id);

    const session = await startPasskeySession(handle.db, user, "iPhone · Safari", null, minutes(3));
    expect((await sessionForToken(handle.db, session.sessionToken, minutes(3)))?.user.id).toBe(
      user.id,
    );

    await removePasskey(handle.db, "00000000-0000-0000-0000-000000000000", key.id);
    expect(await listPasskeys(handle.db, user.id)).toHaveLength(1);
    await removePasskey(handle.db, user.id, key.id);
    expect(await listPasskeys(handle.db, user.id)).toHaveLength(0);
  });

  it("uses each challenge once, for its purpose, before it expires", async () => {
    const id = await createPasskeyChallenge(
      handle.db,
      { challenge: "abc", userId: null, purpose: "sign-in" },
      now,
    );
    expect(await takePasskeyChallenge(handle.db, id, "check", minutes(1))).toBeNull();
    expect(await takePasskeyChallenge(handle.db, id, "sign-in", minutes(1))).toEqual({
      challenge: "abc",
      userId: null,
    });
    expect(await takePasskeyChallenge(handle.db, id, "sign-in", minutes(1))).toBeNull();
    const late = await createPasskeyChallenge(
      handle.db,
      { challenge: "def", userId: null, purpose: "sign-in" },
      now,
    );
    expect(await takePasskeyChallenge(handle.db, late, "sign-in", minutes(6))).toBeNull();
  });
});

describe("tidySignIns", () => {
  it("deletes sign-in emails and challenges a day after they expire", async () => {
    await emailed();
    await createPasskeyChallenge(
      handle.db,
      { challenge: "a", userId: null, purpose: "sign-in" },
      now,
    );
    expect(await tidySignIns(handle.db, minutes(60))).toBe(0);
    expect(await tidySignIns(handle.db, minutes(25 * 60))).toBe(2);
  });
});
