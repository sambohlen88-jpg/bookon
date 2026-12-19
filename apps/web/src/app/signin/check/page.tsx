import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { hasPasskey, safeNextPath } from "@bookon/db";
import { PasskeyButton } from "@/components/passkey-button";
import { SiteHeader } from "@/components/site-header";
import { Notice, primaryButton, secondaryButton, textInput } from "@/components/ui";
import { recentlyChecked } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { confirmWithCode, sendCheckCode } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Confirm it's you · BookOn", robots: { index: false } };

const ERRORS: Record<string, string> = {
  code: "That code didn't work. Check it, or send a new one.",
  limit: "We've sent a few codes already. Use the latest one, or try again in an hour.",
};

/**
 * Milestone 31: refunds, cancelling paid bookings and payment settings ask the person to prove
 * it's them again, unless they did so in the last 15 minutes.
 */
export default async function ConfirmItsYou({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { next, sent, error } = await searchParams;
  const nextPath = safeNextPath(next) ?? "/account";
  const user = await currentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(nextPath)}`);
  if (!sent && (await recentlyChecked())) redirect(nextPath);
  const passkey = await hasPasskey(getDb(), user!.id);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-md px-4 pb-12 pt-6 md:mt-12 md:rounded-2xl md:border md:border-border md:p-10">
        <h1 className="text-3xl font-bold tracking-tight">Confirm it&apos;s you</h1>
        <p className="mt-2 text-muted">
          This changes money or payment settings, so we check it&apos;s really you first. You
          won&apos;t be asked again for 15 minutes.
        </p>
        {error && ERRORS[error] && (
          <div className="mt-4">
            <Notice tone="warning">{ERRORS[error]}</Notice>
          </div>
        )}
        {passkey && !sent && (
          <div className="mt-6">
            <PasskeyButton mode="check" next={nextPath} className={`${primaryButton} w-full`}>
              Use my passkey
            </PasskeyButton>
          </div>
        )}
        {sent ? (
          <form action={confirmWithCode} className="mt-6 flex flex-col gap-4">
            <input type="hidden" name="next" value={nextPath} />
            <p>
              We&apos;ve emailed a 6-digit code to <strong>{user!.email}</strong>.
            </p>
            <div>
              <label htmlFor="code" className="mb-1.5 block text-sm font-medium">
                Code
              </label>
              <input
                id="code"
                name="code"
                required
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9 ]{6,7}"
                maxLength={7}
                placeholder="123456"
                className={`${textInput} text-center text-2xl tracking-[0.3em]`}
              />
            </div>
            <button type="submit" className={primaryButton}>
              Confirm
            </button>
          </form>
        ) : null}
        <form action={sendCheckCode} className="mt-4">
          <input type="hidden" name="next" value={nextPath} />
          <button type="submit" className={`${secondaryButton} w-full`}>
            {sent ? "Send a new code" : "Email me a code"}
          </button>
        </form>
        {process.env.NODE_ENV !== "production" && sent && (
          <div className="mt-4">
            <Notice tone="info">
              Developing locally? The email is at{" "}
              <a href="/dev/outbox" className="underline">
                /dev/outbox
              </a>
              .
            </Notice>
          </div>
        )}
      </main>
    </>
  );
}
