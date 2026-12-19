"use client";

import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import {
  finishAddPasskey,
  finishPasskeyCheck,
  finishPasskeySignIn,
  startAddPasskey,
  startPasskeyCheck,
  startPasskeySignIn,
  type PasskeyFinish,
  type PasskeyStart,
} from "@/app/signin/actions";

type Mode = "add" | "sign-in" | "check";

const START: Record<Mode, () => Promise<PasskeyStart>> = {
  add: startAddPasskey,
  "sign-in": startPasskeySignIn,
  check: startPasskeyCheck,
};

/**
 * Add a passkey, sign in with one, or confirm it's you with one (Milestone 31). Hidden on
 * browsers without passkeys; the emailed code still works there.
 */
export function PasskeyButton({
  mode,
  next = "",
  className,
  children,
}: {
  mode: Mode;
  /** Where to go afterwards (sign-in and check). Adding a passkey reloads the page. */
  next?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => setSupported(browserSupportsWebAuthn()), []);
  if (!supported) return null;

  async function run() {
    setBusy(true);
    setProblem(null);
    try {
      const start = await START[mode]();
      if ("problem" in start) {
        setProblem(start.problem);
        return;
      }
      let done: PasskeyFinish;
      if (start.kind === "add") {
        const answer = await startRegistration({ optionsJSON: start.options });
        done = await finishAddPasskey(answer);
      } else {
        const answer = await startAuthentication({ optionsJSON: start.options });
        done =
          mode === "check"
            ? await finishPasskeyCheck(answer, next)
            : await finishPasskeySignIn(answer, next);
      }
      if ("problem" in done) {
        setProblem(done.problem);
        return;
      }
      // A full load, so the header and every check see the new session.
      window.location.assign(done.goTo ?? window.location.href);
    } catch (error) {
      // Closing the device's prompt isn't a problem worth a message.
      const name = error instanceof Error ? error.name : "";
      if (name !== "NotAllowedError" && name !== "AbortError")
        setProblem(
          name === "InvalidStateError"
            ? "This device already has a passkey for your account."
            : "That didn't work. Try again, or use the emailed code instead.",
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={run} disabled={busy} className={className}>
        {busy ? "Waiting for your device…" : children}
      </button>
      {problem && (
        <p role="alert" className="text-sm text-warning-fg">
          {problem}
        </p>
      )}
    </div>
  );
}
