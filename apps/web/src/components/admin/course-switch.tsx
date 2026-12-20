import { primaryButton, secondaryButton } from "@/components/ui";

/**
 * One of a course's switches (Milestone 32): shows whether it's on and a button to change it.
 * Switching on and off are separate server actions, as with every decision in admin.
 */
export function CourseSwitch({
  label,
  slug,
  on,
  turnOn,
  turnOff,
  back,
  blocked,
  compact = false,
}: {
  label: string;
  slug: string;
  on: boolean;
  turnOn: (formData: FormData) => Promise<void>;
  turnOff: (formData: FormData) => Promise<void>;
  /** "list" to come back to the course list; the course's own page otherwise. */
  back?: "list";
  /** Why it can't be switched on yet, shown instead of an enabled button. */
  blocked?: string | null;
  compact?: boolean;
}) {
  const cannot = !on && Boolean(blocked);
  return (
    <form action={on ? turnOff : turnOn} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="slug" value={slug} />
      {back && <input type="hidden" name="back" value={back} />}
      <button
        type="submit"
        aria-pressed={on}
        aria-label={`${label}: ${on ? "on" : "off"}. ${on ? "Switch off" : "Switch on"}`}
        disabled={cannot}
        title={cannot ? blocked! : undefined}
        className={`${on ? primaryButton : secondaryButton} ${compact ? "min-h-9 px-3 text-sm" : ""} disabled:opacity-50`}
      >
        {on ? "On" : "Off"}
      </button>
      {!compact && cannot && <span className="text-sm text-muted">{blocked}</span>}
    </form>
  );
}
