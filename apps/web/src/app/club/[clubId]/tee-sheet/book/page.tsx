import {
  buildDaySheet,
  formatPerthDay,
  formatPrice,
  greenFeeCents,
  perthDate,
  teeName,
} from "@bookon/core";
import { listClubRates, teeBlocksBetween, teeBookingsForDay, waCalendar } from "@bookon/db";
import { PageTitle, panel } from "@/components/admin/ui";
import { ActionForm } from "@/components/tee-sheet/action-form";
import { BookingFields } from "@/components/tee-sheet/booking-fields";
import { Notice, primaryButton } from "@/components/ui";
import { clubSheetHref, sheetDate } from "@/lib/club-sheet";
import { getDb } from "@/lib/db";
import { addStaffBooking } from "../actions";
import { loadSheetPage, param, type SearchParams } from "../load";

/** Staff add a group at a tee time: a phone booking or a walk-in. No money changes hands here. */
export default async function BookTeeTime({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: SearchParams;
}) {
  const { clubId } = await params;
  const query = await searchParams;
  const { club, course, settings } = await loadSheetPage(clubId, param(query, "course"), "/book");
  const today = perthDate(new Date());
  const date = sheetDate(param(query, "date"), today);
  const time = param(query, "time") ?? "";
  const tee = param(query, "tee") === "10" ? 10 : 1;
  const back = course ? clubSheetHref(club.id, course.id, date, {}, { time, tee }) : "";

  if (!course || !settings)
    return (
      <>
        <PageTitle title="Add a booking" />
        <Notice tone="info">Set up this course&apos;s tee sheet first.</Notice>
      </>
    );

  const db = getDb();
  const bookings = await teeBookingsForDay(db, course.id, date);
  const blocks = await teeBlocksBetween(db, course.id, date, date);
  const { slots } = buildDaySheet(settings, date, bookings, blocks);
  const slot = slots.find((s) => s.slot.time === time && s.slot.tee === tee);
  if (!slot)
    return (
      <>
        <PageTitle title="Add a booking" />
        <Notice tone="warning">That time isn&apos;t on the tee sheet for that day.</Notice>
        <p className="mt-4">
          <a href={back} className="text-brand underline">
            Back to the sheet
          </a>
        </p>
      </>
    );

  const rates = await listClubRates(db, club.id);
  const calendar = await waCalendar(db);
  const fee = greenFeeCents(
    rates,
    { date, time, holes: slot.slot.holes === "9" ? 9 : 18, courseName: course.name },
    calendar,
  );
  const full = slot.block || slot.free === 0;

  return (
    <>
      <PageTitle title="Add a booking" intro="A phone booking or a walk-in. No payment is taken." />
      <div className={`${panel} mb-6`}>
        <p className="text-lg font-semibold">
          {formatPerthDay(date)}, {time}
        </p>
        <p className="text-muted">
          {course.name} · {teeName(tee)}
          {slot.slot.holes !== "either" && ` · ${slot.slot.holes} holes only`}
        </p>
        <p className="mt-1 text-muted">
          {slot.block ? "Blocked" : `${slot.free} of ${settings.playersPerTime} spots left`}
          {fee !== null && ` · ${formatPrice(fee)} a player`}
        </p>
      </div>
      {full ? (
        <Notice tone="warning">
          {slot.block ? "That time is blocked." : "That time is full."} Choose another on the sheet.
        </Notice>
      ) : (
        <ActionForm action={addStaffBooking} className="flex max-w-lg flex-col gap-4">
          <input type="hidden" name="clubId" value={club.id} />
          <input type="hidden" name="courseId" value={course.id} />
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="time" value={time} />
          <input type="hidden" name="tee" value={tee} />
          <BookingFields
            holes={slot.slot.holes}
            maxPlayers={slot.free}
            defaults={{ players: slot.free }}
          />
          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className={primaryButton}>
              Book {time}
            </button>
            <a href={back} className="text-brand underline">
              Back to the sheet
            </a>
          </div>
        </ActionForm>
      )}
    </>
  );
}
