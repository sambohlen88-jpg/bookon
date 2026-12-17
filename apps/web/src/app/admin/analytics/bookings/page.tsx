import { bookingFunnels } from "@bookon/db";
import { AnalyticsFrame } from "@/components/analytics/frame";
import { Funnel } from "@/components/analytics/charts";
import { panel } from "@/components/admin/ui";
import { requireAdmin } from "@/lib/access";
import { rangeFromQuery } from "@/lib/analytics-view";
import { getDb } from "@/lib/db";

/** Analytics, club competitions (Milestone 23): from looking to booking or entering. */
export default async function AnalyticsBookings({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin("/admin/analytics/bookings");
  const range = rangeFromQuery(await searchParams);
  const f = await bookingFunnels(getDb(), range);
  return (
    <AnalyticsFrame tab="bookings" range={range}>
      <p className="mb-6 text-sm text-muted">
        Page steps count people; the paying steps count entries. Where a step drops off sharply is
        worth a look.
      </p>
      <div className="grid gap-8 md:grid-cols-2">
        <div className={panel}>
          <Funnel title="Events" steps={f.events} />
        </div>
        <div className={panel}>
          <Funnel title="Match play" steps={f.matchplay} />
        </div>
      </div>
    </AnalyticsFrame>
  );
}
