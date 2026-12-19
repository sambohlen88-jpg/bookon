import { icsCalendar } from "@bookon/core";
import { teeBookingByToken, teeSheetCourses, clubById } from "@bookon/db";
import { teeCalendarEvent } from "@bookon/email";
import { clubPhone } from "@bookon/payments";
import { getDb } from "@/lib/db";
import { siteOrigin } from "@/lib/site";

export const dynamic = "force-dynamic";

/** The golfer's tee time as a calendar file (Milestone 31). */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();
  const booking = await teeBookingByToken(db, token);
  if (!booking) return new Response("Not found", { status: 404 });
  if (booking.status !== "booked")
    return new Response("This booking isn't going ahead, so there's nothing to add.", {
      status: 410,
    });
  const club = await clubById(db, booking.clubId);
  const course = (await teeSheetCourses(db, booking.clubId)).find((c) => c.id === booking.courseId);
  const where = {
    clubName: club?.name ?? "",
    courseName: course?.name ?? club?.name ?? "",
    clubPhone: club ? clubPhone(club) : null,
  };
  const body = icsCalendar({
    name: "Tee time",
    now: new Date(),
    events: [teeCalendarEvent(booking, where, `${await siteOrigin()}/booking/${token}`)],
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="tee-time.ics"',
      "X-Robots-Tag": "noindex",
    },
  });
}
