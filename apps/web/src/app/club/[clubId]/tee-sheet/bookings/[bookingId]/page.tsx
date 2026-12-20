import { notFound } from "next/navigation";
import {
  PLAYER_TYPE_NAME,
  formatAuPhone,
  formatPerthDay,
  formatPerthTime,
  formatPrice,
  perthDate,
  teeName,
} from "@bookon/core";
import {
  isReserved,
  refundableCents,
  teeBookingById,
  teeBookingTotal,
  teeOwingCents,
  teePaymentsFor,
  teeRefundsFor,
  teeSheetCourses,
} from "@bookon/db";
import { PageTitle, Pill, panel } from "@/components/admin/ui";
import { Checkbox, Field, fieldLabel } from "@/components/form";
import { ActionForm } from "@/components/tee-sheet/action-form";
import { BookingFields } from "@/components/tee-sheet/booking-fields";
import { Notice, primaryButton, secondaryButton, textInput } from "@/components/ui";
import { recentlyChecked, requireClub } from "@/lib/access";
import { clubSheetHref } from "@/lib/club-sheet";
import { getDb } from "@/lib/db";
import { cancelStaffBooking, checkInBooking, saveStaffBooking, undoCheckIn } from "../../actions";
import {
  cancelAndRefund,
  cancelNoRefund,
  markCounterPaid,
  markRestPaidAtCounter,
  refundPart,
  undoCounterPaid,
} from "../../money-actions";

/** One booking: check the group in, change or move it, or cancel it. */
export default async function TeeBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string; bookingId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { clubId, bookingId } = await params;
  const { saved, refunded } = await searchParams;
  const { club } = await requireClub(clubId, `/club/${clubId}/tee-sheet/bookings/${bookingId}`);
  const db = getDb();
  const booking = await teeBookingById(db, bookingId);
  if (!booking || booking.clubId !== club.id) notFound();
  const course = (await teeSheetCourses(db, club.id)).find((c) => c.id === booking.courseId);
  const settings = course?.sheet?.settings;
  const twoTees = Object.values(settings?.week ?? {}).some((day) => day.some((s) => s.tee === 10));
  const open = booking.status === "booked";
  // Paid online (Milestone 31).
  const paidOnline = Boolean(booking.paymentId) && booking.paidCents > 0;
  const refunds = paidOnline ? await teeRefundsFor(db, booking.id) : [];
  const refundable = refundableCents(booking);
  // Split green fees (Milestone 32): each payment, and what's still owing on a reserved booking.
  const payments = paidOnline
    ? (await teePaymentsFor(db, booking.id)).filter((p) => p.status === "paid")
    : [];
  const reserved = isReserved(booking);
  const owing = teeOwingCents(booking);
  const checked = paidOnline ? await recentlyChecked() : true;
  const checkNote = !checked && (
    <p className="text-sm text-muted">
      For safety, we&apos;ll ask you to confirm it&apos;s you before money moves.
    </p>
  );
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
  if (booking.priceLines?.length)
    rows.push([
      "Green fees",
      booking.priceLines
        .map((l) => `${l.count} × ${PLAYER_TYPE_NAME[l.player]} ${formatPrice(l.unitCents)}`)
        .join(", "),
    ]);
  if (paidOnline && (payments.length > 1 || reserved)) {
    rows.push(["Total", formatPrice(teeBookingTotal(booking))]);
    for (const p of payments)
      rows.push([
        "Paid",
        `${formatPrice(p.amountCents)} by ${p.role === "partner" ? p.name : p.role === "card" ? `${booking.name}'s saved card` : booking.name}${p.paidAt ? `, ${formatPerthDay(perthDate(p.paidAt))}` : ""}${p.refundCents > 0 ? ` · ${formatPrice(p.refundCents)} refunded` : ""}`,
      ]);
    if (reserved) rows.push(["Owing", formatPrice(owing)]);
  } else if (paidOnline)
    rows.push([
      "Paid",
      `${formatPrice(booking.paidCents)} online${booking.paidAt ? `, ${formatPerthDay(perthDate(booking.paidAt))}` : ""}${booking.refundCents > 0 ? ` · ${formatPrice(booking.refundCents)} refunded` : ""}`,
    ]);
  else if (booking.counterPaidAt)
    rows.push([
      "Paid",
      `At the counter, ticked by ${booking.counterPaidBy} at ${formatPerthTime(booking.counterPaidAt)}`,
    ]);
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
      {refunded && (
        <div className="mb-4">
          <Notice tone="info">Refunded. We&apos;ve emailed the golfer.</Notice>
        </div>
      )}
      {reserved && (
        <div className="mb-4">
          <Notice tone="warning">
            {booking.cardDeclinedAt
              ? `Reserved: ${formatPrice(owing)} owing, card declined. The golfer has until ${formatPerthDay(perthDate(booking.payBy!))} at ${formatPerthTime(booking.payBy!)} to pay, then BookOn cancels it and refunds everyone who paid.`
              : `Reserved: the group is splitting the green fees. ${formatPrice(owing)} is still owing. Whatever isn't paid by ${formatPerthDay(perthDate(booking.payBy!))} at ${formatPerthTime(booking.payBy!)} goes on the golfer's card.`}
          </Notice>
        </div>
      )}
      {booking.status === "held" && (
        <div className="mb-4">
          <Notice tone="info">
            A golfer is paying for this online now. The spots are held until{" "}
            {booking.holdExpiresAt ? formatPerthTime(booking.holdExpiresAt) : "they finish"}.
          </Notice>
        </div>
      )}
      {booking.status === "abandoned" && (
        <div className="mb-4">
          <Notice tone="info">Not paid for, so it isn&apos;t on the sheet.</Notice>
        </div>
      )}
      {booking.status === "cancelled" && (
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
            {reserved && (
              <form action={markRestPaidAtCounter}>
                {hidden}
                <button type="submit" className={secondaryButton}>
                  Paid at the counter for the rest ({formatPrice(owing)})
                </button>
              </form>
            )}
            {!paidOnline && (
              <form action={booking.counterPaidAt ? undoCounterPaid : markCounterPaid}>
                {hidden}
                <button
                  type="submit"
                  className={secondaryButton}
                  aria-pressed={Boolean(booking.counterPaidAt)}
                >
                  {booking.counterPaidAt ? "✓ Paid at the counter" : "Paid at the counter"}
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {paidOnline && (
        <section className={`${panel} mb-6 max-w-lg`}>
          <h2 className="mb-1 text-lg font-semibold">Payment</h2>
          <p className="text-sm text-muted">
            Paid online to the club&apos;s Stripe account. {formatPrice(refundable)} can still be
            refunded.
          </p>
          {refunds.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {refunds.map((r) => (
                <li key={r.id}>
                  {formatPrice(r.amountCents)} refunded {formatPerthDay(perthDate(r.createdAt))} by{" "}
                  {r.by === "golfer" ? "the golfer" : r.by === "bookon" ? "BookOn" : r.by}:{" "}
                  {r.reason}
                </li>
              ))}
            </ul>
          )}
          {refundable > 0 && booking.status !== "abandoned" && (
            <ActionForm
              action={refundPart}
              className="mt-4 flex flex-col gap-3 border-t border-border pt-4"
            >
              {hidden}
              <h3 className="font-semibold">Refund part of it</h3>
              <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3">
                <Field
                  label="Amount ($)"
                  name="amount"
                  id="refund-amount"
                  inputMode="decimal"
                  required
                  placeholder="15.00"
                />
                <Field
                  label="Why"
                  name="reason"
                  id="refund-reason"
                  required
                  maxLength={300}
                  placeholder="Back nine closed"
                />
              </div>
              {checkNote}
              <div>
                <button type="submit" className={secondaryButton}>
                  Refund
                </button>
              </div>
            </ActionForm>
          )}
        </section>
      )}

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

          {paidOnline ? (
            <section className={`${panel} flex max-w-lg flex-col gap-4`}>
              <div>
                <h2 className="mb-1 text-lg font-semibold">Cancel this booking</h2>
                <p className="text-sm text-muted">
                  The spots free up straight away and we email the golfer.
                  {booking.freeCancelUntil && booking.freeCancelUntil > new Date()
                    ? ` They can still cancel for a full refund themselves until ${formatPerthDay(perthDate(booking.freeCancelUntil))}, ${formatPerthTime(booking.freeCancelUntil)}.`
                    : ""}
                </p>
              </div>
              <ActionForm action={cancelAndRefund} className="flex flex-col gap-3">
                {hidden}
                <Field
                  label="Why (the golfer sees this)"
                  name="reason"
                  id="cancel-reason"
                  maxLength={300}
                  placeholder="Course closed for rain"
                />
                <Checkbox name="confirm">Yes, cancel and refund {formatPrice(refundable)}</Checkbox>
                <div>
                  <button type="submit" className={secondaryButton}>
                    Cancel and refund {formatPrice(refundable)}
                  </button>
                </div>
              </ActionForm>
              <ActionForm
                action={cancelNoRefund}
                className="flex flex-col gap-3 border-t border-border pt-4"
              >
                {hidden}
                <Checkbox name="confirm">Yes, cancel and keep the payment</Checkbox>
                <div>
                  <button type="submit" className={secondaryButton}>
                    Cancel, no refund
                  </button>
                </div>
              </ActionForm>
              {checkNote}
            </section>
          ) : (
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
          )}
        </>
      )}
    </>
  );
}
