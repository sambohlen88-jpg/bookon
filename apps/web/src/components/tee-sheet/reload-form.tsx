"use client";

import { useTransition } from "react";

/**
 * A one-button form on the day sheet (check in, undo). Runs the server action,
 * then loads the sheet again in full at the same row (docs/m30-review.md).
 */
export function ReloadForm({
  action,
  goTo,
  className,
  children,
}: {
  action: (form: FormData) => Promise<void>;
  goTo: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [pending, start] = useTransition();
  return (
    <form
      className={className}
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        start(async () => {
          await action(data);
          window.location.assign(goTo);
        });
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
    </form>
  );
}
