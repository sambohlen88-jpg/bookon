import Link from "next/link";
import type { Metadata } from "next";
import { safeNextPath } from "@bookon/db";
import { requestSignIn } from "@/app/actions";
import { NewsletterTick } from "@/components/newsletter-tick";
import { PasskeyButton } from "@/components/passkey-button";
import { SiteHeader } from "@/components/site-header";
import { Notice, primaryButton, secondaryButton, textInput } from "@/components/ui";
import { signInWithCode } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · BookOn" };

const ERRORS: Record<string, string> = {
  email: "That doesn't look like an email address. Check it and try again.",
  limit:
    "We've sent a few links to that address already. Use the latest one, or try again in an hour.",
  expired: "That link has expired or was already used. Ask for a new one below.",
  code: "That code didn't work. Check it, or ask for a new email if it's more than 15 minutes old.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { sent, error, next, reason, signedout } = await searchParams;
  const nextPath = safeNextPath(next) ?? "";

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-md px-4 pb-12 pt-6 md:mt-12 md:rounded-2xl md:border md:border-border md:p-10">
        <h1 className="text-3xl font-bold tracking-tight">Sign in</h1>
        {sent ? (
          <div className="mt-4 flex flex-col gap-4">
            <p>
              Check your email. We&apos;ve sent a link and a 6-digit code to <strong>{sent}</strong>
              . Tap the link, or type the code here.
            </p>
            {error && ERRORS[error] && <Notice tone="warning">{ERRORS[error]}</Notice>}
            <form action={signInWithCode} className="flex flex-col gap-4">
              <input type="hidden" name="email" value={sent} />
              <input type="hidden" name="next" value={nextPath} />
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
                Sign in
              </button>
            </form>
            <p className="text-sm text-muted">
              The link and code work once and expire in 15 minutes. Using the BookOn app on your
              phone? Type the code, so you&apos;re signed in to the app rather than the browser.
            </p>
            {process.env.NODE_ENV !== "production" && (
              <Notice tone="info">
                Developing locally? The email is at{" "}
                <a href="/dev/outbox" className="underline">
                  /dev/outbox
                </a>
                .
              </Notice>
            )}
            <Link
              href={`/signin${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`}
              className="text-sm text-brand underline"
            >
              Use a different email
            </Link>
          </div>
        ) : (
          <>
            <p className="mt-2 text-muted">
              No password needed. Use a passkey, or we&apos;ll email you a link and a code. New
              here? The email sets up your account.
            </p>
            <p className="mt-2 text-sm text-muted">
              An account lets you save favourite courses, get alerts when tee times open up, and see
              times you&apos;ve looked at. See our{" "}
              <Link href="/privacy" className="text-brand underline">
                privacy policy
              </Link>
              .
            </p>
            {signedout === "everywhere" && (
              <div className="mt-4">
                <Notice tone="info">You&apos;re signed out on every device.</Notice>
              </div>
            )}
            {(reason === "admin" || reason === "club") && (
              <div className="mt-4">
                <Notice tone="info">
                  For safety, the {reason === "admin" ? "admin area" : "club area"} asks you to sign
                  in again every 12 hours.
                </Notice>
              </div>
            )}
            <div className="mt-6">
              <PasskeyButton mode="sign-in" next={nextPath} className={`${secondaryButton} w-full`}>
                Sign in with a passkey
              </PasskeyButton>
            </div>
            {error && ERRORS[error] && (
              <div className="mt-4">
                <Notice tone="warning">{ERRORS[error]}</Notice>
              </div>
            )}
            <form action={requestSignIn} className="mt-6 flex flex-col gap-4">
              <input type="hidden" name="next" value={nextPath} />
              <div>
                <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
                  Email
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  inputMode="email"
                  className={textInput}
                />
              </div>
              <NewsletterTick />
              <button type="submit" className={primaryButton}>
                Email me a link and code
              </button>
            </form>
          </>
        )}
      </main>
    </>
  );
}
