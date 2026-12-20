import Link from "next/link";
import {
  BLOCK_KIND_NAME,
  addPerthDays,
  buildDaySheet,
  daySessions,
  formatPerthDay,
  formatPrice,
  greenFeeCents,
  perthDate,
  teeName,
} from "@bookon/core";
import {
  listClubRates,
  teeBlocksBetween,
  teeBookingsForDay,
  teeOwingCents,
  waCalendar,
} from "@bookon/db";
import type { TeeBooking } from "@bookon/db";
import { PageTitle, Pill, panel } from "@/components/admin/ui";
import { PrintButton } from "@/components/print-button";
import { ReloadForm } from "@/components/tee-sheet/reload-form";
import { ScrollToRow } from "@/components/tee-sheet/scroll-to-row";
import { SheetNav } from "@/components/tee-sheet/sheet-nav";
import { Notice, primaryButton, secondaryButton, textInput } from "@/components/ui";
import { clubSheetHref, sheetDate, slotAnchor } from "@/lib/club-sheet";
import { getDb } from "@/lib/db";
import { checkInBooking, undoCheckIn } from "./actions";
import { loadSheetPage, param, type SearchParams } from "./load";

/**
 * The staff day sheet (Milestone 30): every tee time for a day with its
 * groups, crossovers, blocks, spots left and green fee. Prints as the start
 * sheet.
 */
export default async function TeeSheetDay({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: SearchParams;
}) {
  const { clubId } = await params;
  const query = await searchParams;
  const { club, courses, course, settings } = await loadSheetPage(
    clubId,
    param(query, "course"),
    "",
  );
  const today = perthDate(new Date());
  const date = sheetDate(param(query, "date"), today);

  if (!course)
    return (
      <>
        <PageTitle title="Tee sheet" />
        <p className="text-muted">Your club has no golf courses on BookOn yet.</p>
      </>
    );

  const nav = (
    <SheetNav clubId={club.id} courses={courses} courseId={course.id} current="sheet" date={date} />
  );
  if (!settings)
    return (
      <>
        <PageTitle title="Tee sheet" />
        {nav}
        <Notice tone="info">
          {course.name} doesn&apos;t have a tee sheet yet.{" "}
          <Link href={`/club/${club.id}/tee-sheet/setup?course=${course.id}`} className="underline">
            Set up its tee times
          </Link>{" "}
          to start taking bookings.
        </Notice>
      </>
    );

  const db = getDb();
  const bookings = await teeBookingsForDay(db, course.id, date);
  const blocks = await teeBlocksBetween(db, course.id, date, date);
  const rates = await listClubRates(db, club.id);
  const calendar = await waCalendar(db);
  const { slots, offSheet } = buildDaySheet(settings, date, bookings, blocks);
  const cancelled = bookings.filter((b) => b.status === "cancelled");
  const live = bookings.filter((b) => b.status === "booked");
  const twoTees = daySessions(settings, date).some((s) => s.tee === 10);
  const past = date < today;
  const at = param(query, "at");
  const href = (d: string, at?: { time: string; tee: number }) =>
    clubSheetHref(club.id, course.id, d, {}, at);
  const players = live.reduce((n, b) => n + b.players, 0);
  const here = live.filter((b) => b.checkedInAt).length;
  const spotsLeft = slots.reduce((n, s) => n + s.free, 0);
  const fee = (time: string, holes: number) =>
    greenFeeCents(rates, { date, time, holes, courseName: course.name }, calendar);

  return (
    <>
      <div className="print:hidden">
        <PageTitle title="Tee sheet" />
      </div>
      {nav}
      <h2 className="mb-4 hidden text-xl font-bold print:block">
        Start sheet: {course.name}, {formatPerthDay(date)}
      </h2>

      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        {/* Plain links: the day sheet always loads in full (docs/m30-review.md). */}
        <a href={href(addPerthDays(date, -1))} className={secondaryButton}>
          <span aria-hidden>←</span>&nbsp;Previous day
        </a>
        <a href={href(today)} className={secondaryButton}>
          Today
        </a>
        <a href={href(addPerthDays(date, 1))} className={secondaryButton}>
          Next day&nbsp;<span aria-hidden>→</span>
        </a>
        <form action={`/club/${club.id}/tee-sheet`} className="flex items-center gap-2">
          <input type="hidden" name="course" value={course.id} />
          <label htmlFor="sheet-date" className="sr-only">
            Go to a date
          </label>
          <input
            id="sheet-date"
            type="date"
            name="date"
            defaultValue={date}
            className={`${textInput} min-h-11 w-auto`}
          />
          <button type="submit" className={secondaryButton}>
            Go
          </button>
        </form>
        <PrintButton label="Print start sheet" />
      </div>

      <p className="mb-4 text-lg font-semibold print:hidden">
        {formatPerthDay(date)}
        {date === today && <span className="font-normal text-muted"> (today)</span>}
      </p>

      {param(query, "booked") && (
        <div className="mb-4 print:hidden">
          <Notice tone="info">Booking added.</Notice>
        </div>
      )}
      {param(query, "cancelled") && (
        <div className="mb-4 print:hidden">
          <Notice tone="info">Booking cancelled. Those spots are free again.</Notice>
        </div>
      )}
      {past && (
        <div className="mb-4 print:hidden">
          <Notice tone="info">This day has passed, so it can&apos;t take new bookings.</Notice>
        </div>
      )}

      <div className="mb-6 grid grid-cols-4 gap-2 sm:gap-3 print:hidden">
        {[
          [live.length, live.length === 1 ? "group booked" : "groups booked"],
          [players, players === 1 ? "player" : "players"],
          [here, "checked in"],
          [spotsLeft, spotsLeft === 1 ? "spot left" : "spots left"],
        ].map(([n, label]) => (
          <div key={label} className="rounded-xl border border-border p-2 sm:p-3">
            <span className="block text-xl font-bold text-brand sm:text-2xl">{n}</span>
            <span className="block text-xs leading-tight text-muted sm:text-sm">{label}</span>
          </div>
        ))}
      </div>

      {slots.length === 0 ? (
        <p className="text-muted">
          No tee times on {formatPerthDay(date)}: the course is closed that day in your setup.
        </p>
      ) : (
        <ol className="rounded-xl border border-border print:rounded-none">
          {slots.map((s) => {
            const fee18 = s.slot.holes !== "9" ? fee(s.slot.time, 18) : null;
            const fee9 = s.slot.holes !== "18" ? fee(s.slot.time, 9) : null;
            const bookHref = `/club/${club.id}/tee-sheet/book?${new URLSearchParams({
              course: course.id,
              date,
              time: s.slot.time,
              tee: String(s.slot.tee),
            })}`;
            return (
              <li
                key={`${s.slot.time}-${s.slot.tee}`}
                id={slotAnchor(s.slot.time, s.slot.tee)}
                className={`grid scroll-mt-4 grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-border px-3 py-2.5 first:border-t-0 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto] print:grid-cols-[4.5rem_minmax(0,1fr)_auto] print:break-inside-avoid print:py-1.5 ${
                  slotAnchor(s.slot.time, s.slot.tee) === at
                    ? "bg-info-bg print:bg-transparent"
                    : s.block
                      ? "bg-warning-bg"
                      : ""
                }`}
              >
                <div>
                  <span className="block font-semibold tabular-nums">{s.slot.time}</span>
                  {twoTees && (
                    <span className="block text-xs text-muted">{teeName(s.slot.tee)}</span>
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  {s.block && (
                    <span>
                      <Pill tone="warn">
                        {BLOCK_KIND_NAME[s.block.kind]}
                        {s.block.note ? `: ${s.block.note}` : ""}
                      </Pill>
                    </span>
                  )}
                  {s.bookings.map((b) => (
                    <Group
                      key={b.id}
                      booking={b}
                      clubId={club.id}
                      checkIn={date === today}
                      back={href(date, s.slot)}
                    />
                  ))}
                  {s.crossovers.map((b) => (
                    <span key={`x-${b.id}`} className="text-sm text-muted">
                      Crossover: {b.name} ({b.players}) from the {teeName(b.tee)} at {b.time}
                    </span>
                  ))}
                  {s.bookings.length === 0 && s.crossovers.length === 0 && !s.block && (
                    <span className="text-sm text-muted print:hidden">Free</span>
                  )}
                </div>
                <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:col-start-3 sm:justify-end print:col-start-3">
                  <span className="text-muted">
                    {s.block
                      ? "Blocked"
                      : s.free === 0
                        ? "Full"
                        : `${s.free} ${s.free === 1 ? "spot" : "spots"} left`}
                    {s.slot.holes !== "either" && ` · ${s.slot.holes} holes`}
                  </span>
                  {(fee18 !== null || fee9 !== null) && (
                    <span className="text-muted print:hidden">
                      {[
                        fee18 !== null && `${formatPrice(fee18)}${fee9 !== null ? " (18)" : ""}`,
                        fee9 !== null && `${formatPrice(fee9)}${fee18 !== null ? " (9)" : ""}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                  {!past && !s.block && s.free > 0 && (
                    <Link
                      href={bookHref}
                      prefetch={false}
                      className="font-medium text-brand underline print:hidden"
                      aria-label={`Book ${s.slot.time} on the ${teeName(s.slot.tee)}`}
                    >
                      Book
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {at && <ScrollToRow id={at} />}

      {offSheet.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">Not on the sheet</h2>
          <p className="mb-3 text-sm text-muted">
            These were booked before the setup changed and no longer match a tee time. Move or
            cancel them.
          </p>
          <ul className="flex flex-col gap-2">
            {offSheet.map((b) => (
              <li key={b.id} className={`${panel} !p-3`}>
                <span className="mr-2 font-semibold tabular-nums">{b.time}</span>
                <Group booking={b} clubId={club.id} checkIn={false} back="" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {cancelled.length > 0 && (
        <details className="mt-8 print:hidden">
          <summary className="cursor-pointer text-sm text-muted">
            {cancelled.length} cancelled {cancelled.length === 1 ? "booking" : "bookings"}
          </summary>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {cancelled.map((b) => (
              <li key={b.id}>
                <Link
                  href={`/club/${club.id}/tee-sheet/bookings/${b.id}`}
                  prefetch={false}
                  className="text-brand underline"
                >
                  {b.time} {b.name} ({b.players})
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      {!past && (
        <p className="mt-8 print:hidden">
          <Link
            href={`/club/${club.id}/tee-sheet/blocks?course=${course.id}`}
            className={primaryButton}
          >
            Block times
          </Link>
        </p>
      )}
    </>
  );
}

/** One group on the sheet: who, how many, and a check-in button on the day. */
function Group({
  booking: b,
  clubId,
  checkIn,
  back,
}: {
  booking: TeeBooking;
  clubId: string;
  checkIn: boolean;
  /** The sheet at this row, loaded again after checking in. */
  back: string;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Link
        href={`/club/${clubId}/tee-sheet/bookings/${b.id}`}
        prefetch={false}
        className="font-medium text-brand underline print:text-foreground print:no-underline"
      >
        {b.name}
      </Link>
      <span className="text-sm text-muted">
        {b.players} {b.players === 1 ? "player" : "players"} · {b.holes} holes
        {b.otherNames ? ` · with ${b.otherNames}` : ""}
      </span>
      {/* Paying online (Milestone 31). */}
      {b.status === "held" && <Pill tone="warn">Being paid for online</Pill>}
      {/* Split green fees (Milestone 32): reserved until it's all paid. */}
      {b.status === "booked" && b.payBy && (
        <Pill tone="warn">
          Reserved · {formatPrice(b.appliedCents)} paid, {formatPrice(teeOwingCents(b))}{" "}
          {b.cardDeclinedAt ? "owing, card declined" : "owing"}
        </Pill>
      )}
      {b.status === "booked" && !b.payBy && b.paidCents > 0 && (
        <Pill tone="good">
          Paid online {formatPrice(b.paidCents)}
          {b.refundCents > 0 && `, ${formatPrice(b.refundCents)} refunded`}
        </Pill>
      )}
      {b.status === "booked" && b.counterPaidAt && <Pill tone="good">Paid at the counter</Pill>}
      {b.checkedInAt && <Pill tone="good">Here</Pill>}
      {b.notes && <span className="hidden text-sm print:inline">({b.notes})</span>}
      {checkIn && b.status === "booked" && (
        <ReloadForm
          action={b.checkedInAt ? undoCheckIn : checkInBooking}
          goTo={back}
          className="inline print:hidden"
        >
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="bookingId" value={b.id} />
          <input type="hidden" name="back" value="sheet" />
          <button type="submit" className="min-h-9 px-1 text-sm text-brand underline">
            {b.checkedInAt ? "Undo" : "Check in"}
          </button>
        </ReloadForm>
      )}
    </span>
  );
}
