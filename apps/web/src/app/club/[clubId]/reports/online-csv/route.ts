import { onlineBookingsPaid } from "@bookon/db";
import { clubAccess } from "@/lib/access";
import { getDb } from "@/lib/db";
import { csvResponse, onlineBookingsCsv, reportRange } from "@/lib/report";

/** The club's online tee bookings and refunds, one row each (Milestone 31). Its team only. */
export async function GET(request: Request, { params }: { params: Promise<{ clubId: string }> }) {
  const access = await clubAccess((await params).clubId);
  if (!access) return new Response("Not found", { status: 404 });
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const { from, to } = reportRange(query, new Date());
  const rows = await onlineBookingsPaid(getDb(), access.club.id, from, to);
  return csvResponse(
    onlineBookingsCsv(rows),
    `${access.club.slug}-online-bookings-${from}-to-${to}.csv`,
  );
}
