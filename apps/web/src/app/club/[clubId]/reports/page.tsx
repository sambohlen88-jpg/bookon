import { courseActivity, coursesForClub, onlineTakings } from "@bookon/db";
import { ReportRange, ReportTable } from "@/components/admin/report";
import { TakingsTable } from "@/components/admin/takings";
import { PageTitle } from "@/components/admin/ui";
import { secondaryButton } from "@/components/ui";
import { requireClub } from "@/lib/access";
import { getDb } from "@/lib/db";
import { reportRange } from "@/lib/report";

export default async function ClubReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { clubId } = await params;
  const { club } = await requireClub(clubId, `/club/${clubId}/reports`);
  const { from, to } = reportRange(await searchParams, new Date());
  const db = getDb();
  const ids = new Set((await coursesForClub(db, club.id)).map((c) => c.id));
  const rows = (await courseActivity(db, from, to)).filter((r) => ids.has(r.courseId));
  // Online tee bookings (Milestone 31).
  const takings = await onlineTakings(db, club.id, from, to);
  const online = club.onlineBooking || takings.length > 0;
  return (
    <>
      <PageTitle
        title="Reports"
        intro="How many golfers saw your times on BookOn and went to your booking page (Perth dates)."
      />
      <ReportRange
        from={from}
        to={to}
        csvHref={`/club/${club.id}/reports/csv?from=${from}&to=${to}`}
      />
      <ReportTable rows={rows} />
      {online && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">Online bookings</h2>
          <p className="mb-3 text-sm text-muted">
            Tee times golfers booked and paid for on your BookOn page, by the day they paid, and
            refunds by the day they were given. Stripe pays this to the club; see Payments for
            payouts.
          </p>
          <TakingsTable days={takings} />
          <a
            href={`/club/${club.id}/reports/online-csv?from=${from}&to=${to}`}
            className={`${secondaryButton} mt-3`}
            download
          >
            Download online bookings (CSV)
          </a>
        </section>
      )}
    </>
  );
}
