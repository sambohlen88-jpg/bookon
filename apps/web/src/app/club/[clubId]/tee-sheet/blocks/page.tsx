import {
  BLOCK_KIND_NAME,
  addPerthDays,
  formatPerthDay,
  perthDate,
  teeName,
  type BlockKind,
} from "@bookon/core";
import { STAFF_DAYS_AHEAD, teeBlocksBetween } from "@bookon/db";
import { PageTitle, tableClass, tdClass, thClass } from "@/components/admin/ui";
import { Checkbox, Field, Select, fieldLabel } from "@/components/form";
import { ActionForm } from "@/components/tee-sheet/action-form";
import { SheetNav } from "@/components/tee-sheet/sheet-nav";
import { Notice, primaryButton, textInput } from "@/components/ui";
import { getDb } from "@/lib/db";
import { addBlock, removeBlock } from "../actions";
import { loadSheetPage, param, type SearchParams } from "../load";

/** Competitions, maintenance, members-only times and closed days. Nobody can book a blocked time. */
export default async function TeeBlocks({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: SearchParams;
}) {
  const { clubId } = await params;
  const query = await searchParams;
  const { club, courses, course } = await loadSheetPage(clubId, param(query, "course"), "/blocks");
  if (!course)
    return (
      <>
        <PageTitle title="Tee sheet" />
        <p className="text-muted">Your club has no golf courses on BookOn yet.</p>
      </>
    );
  const today = perthDate(new Date());
  const blocks = await teeBlocksBetween(
    getDb(),
    course.id,
    today,
    addPerthDays(today, STAFF_DAYS_AHEAD),
  );
  const added = Number(param(query, "added") ?? 0);
  const twoTees = Object.values(course.sheet?.settings.week ?? {}).some((day) =>
    day.some((s) => s.tee === 10),
  );

  return (
    <>
      <PageTitle
        title="Tee sheet"
        intro="Block times for competitions, maintenance or members. Bookings already made stay put."
      />
      <SheetNav clubId={club.id} courses={courses} courseId={course.id} current="blocks" />
      {added > 0 && (
        <div className="mb-4">
          <Notice tone="info">
            {added === 1 ? "Block added." : `Blocks added on ${added} days.`}
          </Notice>
        </div>
      )}
      {param(query, "removed") && (
        <div className="mb-4">
          <Notice tone="info">Block removed. Those times can be booked again.</Notice>
        </div>
      )}

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Coming up</h2>
        {blocks.length === 0 ? (
          <p className="text-muted">No blocks from today on.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Day</th>
                  <th className={thClass}>Times</th>
                  <th className={thClass}>For</th>
                  <th className={thClass}>
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((b) => (
                  <tr key={b.id}>
                    <td className={`${tdClass} whitespace-nowrap`}>{formatPerthDay(b.date)}</td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      {b.timeFrom || b.timeTo
                        ? `${b.timeFrom ?? "First"} to ${b.timeTo ?? "last"}`
                        : "All day"}
                      {b.tee !== null && (
                        <span className="block text-muted">{teeName(b.tee)} only</span>
                      )}
                    </td>
                    <td className={tdClass}>
                      {BLOCK_KIND_NAME[b.kind as BlockKind]}
                      {b.note && <span className="block text-muted">{b.note}</span>}
                    </td>
                    <td className={`${tdClass} text-right`}>
                      <form action={removeBlock}>
                        <input type="hidden" name="clubId" value={club.id} />
                        <input type="hidden" name="courseId" value={course.id} />
                        <input type="hidden" name="blockId" value={b.id} />
                        <button type="submit" className="min-h-9 text-brand underline">
                          Remove
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Block times</h2>
        <ActionForm action={addBlock} className="flex max-w-lg flex-col gap-4">
          <input type="hidden" name="clubId" value={club.id} />
          <input type="hidden" name="courseId" value={course.id} />
          <Select
            label="What for"
            name="kind"
            required
            defaultValue="competition"
            options={BLOCK_KIND_NAME}
          />
          <Field
            label="Note"
            name="note"
            maxLength={120}
            hint="Shows on the sheet, e.g. Saturday Medal."
          />
          <div className="grid grid-cols-2 gap-4">
            <Field
              label="From"
              name="dateFrom"
              type="date"
              required
              defaultValue={today}
              min={today}
            />
            <Field
              label="To"
              name="dateTo"
              type="date"
              min={today}
              hint="For a run of days, up to 31."
            />
          </div>
          <Checkbox name="wholeDay">The whole day</Checkbox>
          <div className="grid grid-cols-2 gap-4">
            <Field label="First time" name="timeFrom" type="time" hint="e.g. 06:30" />
            <Field label="Last time" name="timeTo" type="time" hint="e.g. 09:00" />
          </div>
          {twoTees && (
            <div>
              <label htmlFor="f-tee" className={fieldLabel}>
                Tee
              </label>
              <select id="f-tee" name="tee" defaultValue="" className={textInput}>
                <option value="">Both tees</option>
                <option value="1">1st tee only</option>
                <option value="10">10th tee only</option>
              </select>
            </div>
          )}
          <div>
            <button type="submit" className={primaryButton}>
              Block these times
            </button>
          </div>
        </ActionForm>
      </section>
    </>
  );
}
