"use client";

import { startTransition, useActionState, useEffect } from "react";
import { Notice } from "@/components/ui";

export interface FormProblem {
  problem: string | null;
  /** Where to go once it worked. */
  goTo?: string;
}

/**
 * A form for a server action that returns a problem to fix, or where to go
 * next. Submitted with onSubmit rather than the form's action, so what staff
 * typed stays put when something needs fixing. When it works, the action
 * hands back the next page and the browser loads it in full, rather than the
 * action calling redirect(): moving to the day sheet inside the app
 * sometimes never finished (docs/m30-review.md).
 */
export function ActionForm({
  action,
  className,
  children,
}: {
  action: (state: FormProblem, form: FormData) => Promise<FormProblem>;
  className?: string;
  children: React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, { problem: null });
  useEffect(() => {
    if (state.goTo) window.location.assign(state.goTo);
  }, [state]);
  const busy = pending || Boolean(state.goTo);
  return (
    <form
      className={className}
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => run(data));
      }}
    >
      {state.problem && (
        <div className="mb-4">
          <Notice tone="warning">{state.problem}</Notice>
        </div>
      )}
      <fieldset disabled={busy} className="contents">
        {children}
      </fieldset>
    </form>
  );
}
