import { notFound } from "next/navigation";
import { formatAuPhone, formatPerthDay, formatPerthTime, perthDate, teeName } from "@bookon/core";
import { teeBookingById, teeSheetCourses } from "@bookon/db";
import { PageTitle, Pill, panel } from "@/components/admin/ui";
import { Checkbox, Field, fieldLabel } from "@/components/form";
import { ActionForm } from "@/components/tee-sheet/action-form";
import { BookingFields } from "@/components/tee-sheet/booking-fields";
import { Notice, primaryButton, secondaryButton, textInput } from "@/components/ui";
import { requireClub } from "@/lib/access";
import { clubSheetHref } from "@/lib/club-sheet";
import { getDb } from "@/lib/db";
import { cancelStaffBooking, checkInBooking, saveStaffBooking, undoCheckIn } from "../../actions";

/** One booking: check the group in, change or move it, or cancel it. */
export default async function TeeBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string; bookingId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { clubId, bookingId } = await params;
  const { saved } = await searchParams;
  const { club } = await requireClub(clubId, `/club/${clubId}/tee-sheet/bookings/${bookingId}`);
  const db = getDb();
  const booking = await teeBookingById(db, bookingId);
  if (!booking || booking.clubId !== club.id) notFound();
  const course = (await teeSheetCourses(db, club.id)).find((c) => c.id === booking.courseId);
  const settings = course?.sheet?.settings;
  const twoTees = Object.values(settings?.week ?? {}).some((day) => day.some((s) => s.tee === 10));
  const open = booking.status === "booked";
  const past = booking.playDate < perthDate(new Date());
  const back = clubSheetHref(club.id, booking.courseId, booking.playDate, {}, booking);
  const hidden = (
    <>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="bookingId" value={booking.id} />
    </>
  );

  const rows: [string, React.ReactNode][] = [
    ["When", `${formatPerthDay(booking.playDate)}, ${booking.time}`],
    ["Where", `${course?.name ?? "Course"}${twoTees ? ` · ${teeName(booking.tee)}` : ""}`],
    [
      "Group",
      `${booking.players} ${booking.players === 1 ? "player" : "players"} · ${booking.holes} holes`,
    ],
    ["Name", booking.name],
  ];
  if (booking.otherNames) rows.push(["Others", booking.otherNames]);
  if (booking.phone)
    rows.push([
      "Phone",
      <a key="p" href={`tel:${booking.phone}`} className="text-brand underline">
        {formatAuPhone(booking.phone)}
      </a>,
    ]);
  if (booking.email)
    rows.push([
      "Email",
      <a key="e" href={`mailto:${booking.email}`} className="text-brand underline">
        {booking.email}
      </a>,
    ]);
  if (booking.notes) rows.push(["Notes", booking.notes]);
  rows.push([
    "Added",
    `${booking.source === "staff" ? `By ${booking.createdBy}` : "Online"}, ${formatPerthDay(perthDate(booking.createdAt))} at ${formatPerthTime(booking.createdAt)}`,
  ]);

  return (
    <>
      <PageTitle
        title={booking.name}
        intro={`${formatPerthDay(booking.playDate)}, ${booking.time}`}
      />
      <p className="mb-4">
        <a href={back} className="text-brand underline">
          Back to the sheet
        </a>
      </p>
      {saved && (
        <div className="mb-4">
          <Notice tone="info">Booking saved.</Notice>
        </div>
      )}
      {!open && (
        <div className="mb-4">
          <Notice tone="warning">
            Cancelled
            {booking.cancelledAt
              ? ` on ${formatPerthDay(perthDate(booking.cancelledAt))} at ${formatPerthTime(booking.cancelledAt)}`
              : ""}
            {booking.cancelledBy ? ` by ${booking.cancelledBy}` : ""}.
          </Notice>
        </div>
      )}

      <section className={`${panel} mb-6`}>
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-2">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
        {open && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            {booking.checkedInAt ? (
              <>
                <Pill tone="good">Checked in at {formatPerthTime(booking.checkedInAt)}</Pill>
                <form action={undoCheckIn}>
                  {hidden}
                  <button type="submit" className={secondaryButton}>
                    Undo check-in
                  </button>
                </form>
              </>
            ) : (
              <form action={checkInBooking}>
                {hidden}
                <button type="submit" className={primaryButton}>
                  Check in
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {open && !past && (
        <>
          <section className="mb-8">
            <h2 className="mb-1 text-lg font-semibold">Change or move</h2>
            <p className="mb-4 text-sm text-muted">
              A move only goes ahead if the new time has room.
            </p>
            <ActionForm action={saveStaffBooking} className="flex max-w-lg flex-col gap-4">
              {hidden}
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label="Date"
                  name="date"
                  type="date"
                  required
                  defaultValue={booking.playDate}
                />
                <Field
                  label="Time"
                  name="time"
                  type="time"
                  required
                  defaultValue={booking.time}
                  step={60}
                />
              </div>
              {twoTees ? (
                <div>
                  <label htmlFor="f-tee" className={fieldLabel}>
                    Tee
                  </label>
                  <select
                    id="f-tee"
                    name="tee"
                    defaultValue={String(booking.tee)}
                    className={textInput}
                  >
                    <option value="1">1st tee</option>
                    <option value="10">10th tee</option>
                  </select>
                </div>
              ) : (
                <input type="hidden" name="tee" value={booking.tee} />
              )}
              <BookingFields
                holes="either"
                maxPlayers={settings?.playersPerTime ?? 4}
                defaults={{ ...booking, phone: booking.phone && formatAuPhone(booking.phone) }}
              />
              <div>
                <button type="submit" className={primaryButton}>
                  Save changes
                </button>
              </div>
            </ActionForm>
          </section>

          <section className={`${panel} max-w-lg`}>
            <h2 className="mb-1 text-lg font-semibold">Cancel this booking</h2>
            <p className="mb-3 text-sm text-muted">The spots free up straight away.</p>
            <ActionForm action={cancelStaffBooking} className="flex flex-col gap-3">
              {hidden}
              <Checkbox name="confirm">
                Yes, cancel {booking.name}&apos;s booking for {booking.players}
              </Checkbox>
              <div>
                <button type="submit" className={secondaryButton}>
                  Cancel booking
                </button>
              </div>
            </ActionForm>
          </section>
        </>
      )}
    </>
  );
}
