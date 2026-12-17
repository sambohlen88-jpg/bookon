import { alertFilters, type Alert } from "@bookon/db";
import { describeSearch } from "@bookon/email";

const STATUS: Record<Alert["status"], string> = {
  pending: "Waiting",
  active: "On",
  paused: "Paused",
  deleted: "Deleted",
  ended: "Ended",
};

/**
 * "Sun 18 Oct · 6:00 am to 12:00 pm · 2 players · 18 holes", plus which
 * courses, and a note when some of them have no live times (paused MiClub
 * courses, Milestone 29).
 */
export function AlertSummary({
  alert,
  courseNames,
  pausedSlugs = new Set(),
}: {
  alert: Alert;
  courseNames: Map<string, string>;
  /** Courses BookOn doesn't show live times for right now. */
  pausedSlugs?: Set<string>;
}) {
  const filters = alertFilters(alert);
  const courses = filters.courseSlugs?.map((s) => courseNames.get(s) ?? s) ?? [];
  const paused = (filters.courseSlugs ?? []).filter((s) => pausedSlugs.has(s));
  const allPaused = paused.length > 0 && paused.length === filters.courseSlugs?.length;
  const live = alert.status !== "ended" && alert.status !== "deleted";
  return (
    <div>
      <p className="font-medium">{describeSearch(filters)}</p>
      <p className="text-sm text-muted">
        {/* Near me alerts say how far in the line above (Milestone 28). */}
        {filters.near ? "" : `${courses.length > 0 ? courses.join(", ") : "Any course"} · `}
        {STATUS[alert.status]}
      </p>
      {live && paused.length > 0 && (
        <p className="mt-1 text-sm text-warning-fg">
          {allPaused
            ? "BookOn can't show live times for these courses right now, so this alert won't find anything. Book with the club, or edit the alert to pick other courses."
            : `BookOn can't show live times for ${paused.map((s) => courseNames.get(s) ?? s).join(", ")} right now. This alert watches the others.`}
        </p>
      )}
    </div>
  );
}
