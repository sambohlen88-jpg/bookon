import { formatPrice } from "@bookon/core";
import { onlineBookingClubs } from "@bookon/db";
import { clubBookLink } from "@bookon/payments";
import { PageTitle, Pill } from "@/components/admin/ui";
import { requireAdmin } from "@/lib/access";
import { getDb } from "@/lib/db";
import { reportRange } from "@/lib/report";
import { siteOrigin } from "@/lib/site";
import { secondaryButton, textInput } from "@/components/ui";

const th = "border-b border-border px-3 py-2 text-left text-sm font-semibold";
const td = "border-b border-border px-3 py-2 text-sm tabular-nums";

/**
 * Online tee bookings across clubs (Milestone 31). The money is the clubs': it goes to their own
 * Stripe accounts with no BookOn fee. To switch a club off, open its area and its Online booking.
 */
export default async function AdminOnlineBookings({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdmin("/admin/bookings");
  const { from, to } = reportRange(await searchParams, new Date());
  const clubs = await onlineBookingClubs(getDb(), from, to);
  const site = await siteOrigin();
  return (
    <>
      <PageTitle
        title="Online bookings"
        intro="Clubs taking tee time bookings on their own BookOn page, and what golfers paid them. BookOn takes no fee on these."
      />
      <form method="get" className="mb-6 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          From
          <input name="from" type="date" defaultValue={from} className={`${textInput} mt-1`} />
        </label>
        <label className="text-sm">
          To
          <input name="to" type="date" defaultValue={to} className={`${textInput} mt-1`} />
        </label>
        <button type="submit" className={secondaryButton}>
          Show
        </button>
      </form>
      {clubs.length === 0 ? (
        <p className="text-muted">No club has turned on online booking yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse">
            <thead>
              <tr>
                <th className={th}>Club</th>
                <th className={th}>Online booking</th>
                <th className={`${th} text-right`}>Bookings</th>
                <th className={`${th} text-right`}>Paid</th>
                <th className={`${th} text-right`}>Refunded</th>
              </tr>
            </thead>
            <tbody>
              {clubs.map(({ club, bookings, paidCents, refundCents }) => (
                <tr key={club.id}>
                  <td className={td}>
                    <a href={`/club/${club.id}/online-booking`} className="text-brand underline">
                      {club.name}
                    </a>
                    <span className="block text-xs text-muted">{clubBookLink(site, club)}</span>
                  </td>
                  <td className={td}>
                    {club.onlineBooking ? (
                      <Pill tone={club.paymentsReady ? "good" : "warn"}>
                        {club.paymentsReady ? "On" : "On, payments not ready"}
                      </Pill>
                    ) : (
                      <Pill tone="muted">Off</Pill>
                    )}
                  </td>
                  <td className={`${td} text-right`}>{bookings}</td>
                  <td className={`${td} text-right`}>{formatPrice(paidCents)}</td>
                  <td className={`${td} text-right`}>
                    {refundCents ? formatPrice(refundCents) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
