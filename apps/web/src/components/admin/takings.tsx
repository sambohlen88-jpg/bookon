import { formatPerthDay, formatPrice } from "@bookon/core";
import type { TakingsDay } from "@bookon/db";

const th = "border-b border-border px-3 py-2 text-left text-sm font-semibold";
const td = "border-b border-border px-3 py-2 text-sm tabular-nums";

/** Online tee booking takings by Perth day (Milestone 31): paid that day, refunded that day. */
export function TakingsTable({ days }: { days: TakingsDay[] }) {
  if (days.length === 0)
    return <p className="text-sm text-muted">No online bookings in these dates.</p>;
  const sum = (key: "bookings" | "players" | "paidCents" | "refundCents") =>
    days.reduce((n, d) => n + d[key], 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] border-collapse">
        <thead>
          <tr>
            <th className={th}>Day</th>
            <th className={`${th} text-right`}>Bookings</th>
            <th className={`${th} text-right`}>Players</th>
            <th className={`${th} text-right`}>Paid</th>
            <th className={`${th} text-right`}>Refunded</th>
            <th className={`${th} text-right`}>Takings</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <td className={td}>{formatPerthDay(d.date)}</td>
              <td className={`${td} text-right`}>{d.bookings}</td>
              <td className={`${td} text-right`}>{d.players}</td>
              <td className={`${td} text-right`}>{formatPrice(d.paidCents)}</td>
              <td className={`${td} text-right`}>
                {d.refundCents ? formatPrice(d.refundCents) : ""}
              </td>
              <td className={`${td} text-right`}>{formatPrice(d.paidCents - d.refundCents)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className={td}>Total</td>
            <td className={`${td} text-right`}>{sum("bookings")}</td>
            <td className={`${td} text-right`}>{sum("players")}</td>
            <td className={`${td} text-right`}>{formatPrice(sum("paidCents"))}</td>
            <td className={`${td} text-right`}>{formatPrice(sum("refundCents"))}</td>
            <td className={`${td} text-right`}>
              {formatPrice(sum("paidCents") - sum("refundCents"))}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
