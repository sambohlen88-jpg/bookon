import Link from "next/link";
import { formatAgo } from "@bookon/core";
import { cannotReadTimes, cannotSwitchOn, listCoursesForAdmin } from "@bookon/db";
import {
  allowReadingTimes,
  hideCourseFromSite,
  showCourseOnSite,
  startBookingThroughBookOn,
  stopBookingThroughBookOn,
  stopReadingTimes,
} from "@/app/admin/actions";
import { CourseSwitch } from "@/components/admin/course-switch";
import { PageTitle, Pill, tableClass, tdClass, thClass } from "@/components/admin/ui";
import { Notice, primaryButton } from "@/components/ui";
import { requireAdmin } from "@/lib/access";
import { PROBLEM_LABEL } from "@/lib/check-problems";
import { getDb } from "@/lib/db";

export default async function CoursesAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdmin();
  const { show = "all", error } = await searchParams;
  const now = new Date();
  const all = await listCoursesForAdmin(getDb(), now);
  const courses = all.filter((c) =>
    show === "on" ? c.enabled : show === "off" ? !c.enabled : true,
  );
  const fresh = (d: Date | null) => d && now.getTime() - d.getTime() <= 90 * 60 * 1000;

  return (
    <>
      <PageTitle
        title="Courses"
        intro="Every course, its switches, and how its checks are going. Read times: the club has agreed to BookOn showing its live times. BookOn booking: the club runs on BookOn's tee sheet."
      />
      {error && (
        <div className="mb-4">
          <Notice tone="warning">{error}</Notice>
        </div>
      )}
      <Link href="/admin/courses/new" className={`${primaryButton} mb-4`}>
        Add a course
      </Link>
      <nav aria-label="Filter" className="mb-4 flex gap-2">
        {[
          ["all", `All (${all.length})`],
          ["on", `On (${all.filter((c) => c.enabled).length})`],
          ["off", `Off (${all.filter((c) => !c.enabled).length})`],
        ].map(([value, label]) => (
          <Link
            key={value}
            href={`/admin/courses?show=${value}`}
            className={`rounded-full border px-3 py-1 text-sm ${show === value ? "border-brand bg-brand text-brand-foreground" : "border-border"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="overflow-x-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Course</th>
              <th className={thClass}>On site</th>
              <th className={thClass}>Read times</th>
              <th className={thClass}>BookOn booking</th>
              <th className={thClass}>Booking system</th>
              <th className={thClass}>Last good check</th>
              <th className={thClass}>Problems (24 h)</th>
            </tr>
          </thead>
          <tbody>
            {courses.map((c) => (
              <tr key={c.id}>
                <td className={tdClass}>
                  <Link
                    href={`/admin/courses/${c.slug}`}
                    className="font-medium text-brand underline"
                  >
                    {c.name}
                  </Link>
                  <span className="block text-muted">{c.suburb}</span>
                </td>
                <td className={tdClass}>
                  <CourseSwitch
                    compact
                    back="list"
                    label={`${c.name} on the site`}
                    slug={c.slug}
                    on={c.enabled}
                    turnOn={showCourseOnSite}
                    turnOff={hideCourseFromSite}
                    blocked={cannotSwitchOn(c)}
                  />
                </td>
                <td className={tdClass}>
                  <CourseSwitch
                    compact
                    back="list"
                    label={`Permission to read ${c.name}'s tee times`}
                    slug={c.slug}
                    on={c.readTimes}
                    turnOn={allowReadingTimes}
                    turnOff={stopReadingTimes}
                    blocked={cannotReadTimes(c)}
                  />
                </td>
                <td className={tdClass}>
                  <CourseSwitch
                    compact
                    back="list"
                    label={`${c.name} booking through BookOn`}
                    slug={c.slug}
                    on={c.bookonBooking}
                    turnOn={startBookingThroughBookOn}
                    turnOff={stopBookingThroughBookOn}
                  />
                </td>
                <td className={tdClass}>{c.platform}</td>
                <td className={tdClass}>
                  {c.health.lastSuccessAt ? (
                    <span className={fresh(c.health.lastSuccessAt) ? "" : "text-warning-fg"}>
                      {formatAgo(c.health.lastSuccessAt, now)}
                    </span>
                  ) : (
                    <span className="text-muted">Never</span>
                  )}
                </td>
                <td className={tdClass}>
                  {c.health.problem ? (
                    <Pill tone="warn">{PROBLEM_LABEL[c.health.problem]}</Pill>
                  ) : null}
                  <span className="block text-muted">
                    {c.health.failures24h} of {c.health.runs24h} checks failed
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
