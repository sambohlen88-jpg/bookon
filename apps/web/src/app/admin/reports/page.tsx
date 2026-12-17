import { addPerthDays, formatPrice, perthToUtc } from "@bookon/core";
import { courseActivity, eventTotals, unbookedReport } from "@bookon/db";
import { ReportRange, ReportTable } from "@/components/admin/report";
import { PageTitle } from "@/components/admin/ui";
import { UnbookedSection } from "@/components/admin/unbooked";
import { requireAdmin } from "@/lib/access";
import { getDb } from "@/lib/db";
import { reportRange } from "@/lib/report";

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdmin();
  const now = new Date();
  const { from, to } = reportRange(await searchParams, now);
  // One after another: the local database takes one query at a time.
  const unbooked = await unbookedReport(getDb(), from, to, now);
  const events = await eventTotals(
    getDb(),
    perthToUtc(from, "00:00"),
    perthToUtc(addPerthDays(to, 1), "00:00"),
  );
  const rows = (await courseActivity(getDb(), from, to)).sort(
    (a, b) => b.clicks - a.clicks || b.impressions - a.impressions,
  );
  return (
    <>
      <PageTitle title="Reports" intro="What golfers did on BookOn, per course (Perth dates)." />
      <ReportRange from={from} to={to} csvHref={`/admin/reports/csv?from=${from}&to=${to}`} />
      <ReportTable rows={rows} />
      <section aria-labelledby="event-totals" className="mt-10">
        <h2 id="event-totals" className="text-xl font-semibold">
          Club event entries
        </h2>
        <p className="mt-1 text-sm text-muted">Paid in these dates. After refunds.</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["Entries", String(events.entries)],
            ["Players", String(events.players)],
            ["Paid to clubs", formatPrice(events.clubCents)],
            ["Booking fees", formatPrice(events.feeCents)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-border p-4">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <UnbookedSection
        report={unbooked}
        from={from}
        to={to}
        csvHref={`/admin/reports/unbooked-csv?from=${from}&to=${to}`}
      />
    </>
  );
}
