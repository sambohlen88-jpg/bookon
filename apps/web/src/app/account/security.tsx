import { formatAuPhone, formatPerthDay, perthDate } from "@bookon/core";
import type { Passkey, SignedInDevice, User } from "@bookon/db";
import { removeMyPasskey } from "@/app/signin/actions";
import { PasskeyButton } from "@/components/passkey-button";
import { Notice, primaryButton, secondaryButton, textInput } from "@/components/ui";
import { saveMyDetails, signOutDevice, signOutEverywhere } from "./actions";

const heading = "text-lg font-semibold";
const card = "mt-3 rounded-xl border border-border";
const row =
  "flex items-center justify-between gap-3 border-t border-border px-4 py-3 first:border-t-0";

const METHOD = { link: "an emailed link", code: "an emailed code", passkey: "a passkey" } as const;

function day(date: Date): string {
  return formatPerthDay(perthDate(date));
}

/** Milestone 31: the account's details, passkeys and devices, under Settings. */
export function AccountSecurity({
  user,
  passkeys,
  devices,
  checked,
  detailsMessage,
}: {
  user: User;
  passkeys: Passkey[];
  devices: SignedInDevice[];
  /** Proved it's them in the last 15 minutes, so a passkey can be added. */
  checked: boolean;
  detailsMessage?: string;
}) {
  return (
    <>
      <section className="mt-6" aria-labelledby="details">
        <h2 id="details" className={heading}>
          Your details
        </h2>
        <p className="mt-2 text-sm text-muted">
          These fill in tee time bookings for you. The club sees them on bookings you make.
        </p>
        {detailsMessage && (
          <div className="mt-3">
            <Notice tone={detailsMessage === "saved" ? "info" : "warning"}>
              {detailsMessage === "saved" ? "Saved." : detailsMessage}
            </Notice>
          </div>
        )}
        <form action={saveMyDetails} className="mt-3 flex flex-col gap-3">
          <div>
            <label htmlFor="name" className="mb-1.5 block text-sm font-medium">
              Name
            </label>
            <input
              id="name"
              name="name"
              defaultValue={user.name ?? ""}
              autoComplete="name"
              maxLength={80}
              className={textInput}
            />
          </div>
          <div>
            <label htmlFor="phone" className="mb-1.5 block text-sm font-medium">
              Mobile
            </label>
            <input
              id="phone"
              name="phone"
              type="tel"
              defaultValue={user.phone ? formatAuPhone(user.phone) : ""}
              autoComplete="tel"
              inputMode="tel"
              placeholder="04xx xxx xxx"
              className={textInput}
            />
          </div>
          <button type="submit" className={`${secondaryButton} self-start`}>
            Save my details
          </button>
        </form>
      </section>

      <section className="mt-8" aria-labelledby="security">
        <h2 id="security" className={heading}>
          Passkeys
        </h2>
        <p className="mt-2 text-sm text-muted">
          Sign in with your face, fingerprint or phone PIN instead of waiting for an email. Your
          fingerprint never leaves your device.
        </p>
        {passkeys.length > 0 && (
          <ul className={card}>
            {passkeys.map((p) => (
              <li key={p.id} className={row}>
                <span>
                  <span className="block">{p.name}</span>
                  <span className="block text-sm text-muted">
                    Added {day(p.createdAt)}
                    {p.lastUsedAt ? ` · last used ${day(p.lastUsedAt)}` : ""}
                  </span>
                </span>
                <form action={removeMyPasskey}>
                  <input type="hidden" name="id" value={p.id} />
                  <button
                    type="submit"
                    className={secondaryButton}
                    aria-label={`Remove the passkey ${p.name}`}
                  >
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3">
          {checked ? (
            <PasskeyButton mode="add" className={primaryButton}>
              {passkeys.length ? "Add another passkey" : "Add a passkey on this device"}
            </PasskeyButton>
          ) : (
            <a
              href={`/signin/check?next=${encodeURIComponent("/account?tab=settings#security")}`}
              className={secondaryButton}
            >
              Confirm it&apos;s you to add a passkey
            </a>
          )}
        </div>
      </section>

      <section className="mt-8" aria-labelledby="devices">
        <h2 id="devices" className={heading}>
          Signed in
        </h2>
        <ul className={card}>
          {devices.map((d) => (
            <li key={d.id} className={row}>
              <span>
                <span className="block">
                  {d.device ?? "A browser"}
                  {d.current && <span className="text-muted"> · this device</span>}
                </span>
                <span className="block text-sm text-muted">
                  Signed in {day(d.startedAt)}
                  {d.method ? ` with ${METHOD[d.method]}` : ""}
                </span>
              </span>
              {!d.current && (
                <form action={signOutDevice}>
                  <input type="hidden" name="id" value={d.id} />
                  <button type="submit" className={secondaryButton}>
                    Sign out
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
        <form action={signOutEverywhere} className="mt-3">
          <button type="submit" className={secondaryButton}>
            Sign out everywhere
          </button>
        </form>
        <p className="mt-2 text-xs text-muted">
          Lost a phone or used a shared computer? This signs out every device, this one too.
        </p>
      </section>
    </>
  );
}
