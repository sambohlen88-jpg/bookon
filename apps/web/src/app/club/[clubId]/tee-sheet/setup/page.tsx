import { DAY_NAMES, TEE_SHEET_LIMITS, type TeeSession } from "@bookon/core";
import { PageTitle, panel } from "@/components/admin/ui";
import { Field, Fieldset } from "@/components/form";
import { ActionForm } from "@/components/tee-sheet/action-form";
import { SheetNav } from "@/components/tee-sheet/sheet-nav";
import { Notice, primaryButton, textInput } from "@/components/ui";
import { saveTeeSheetSetup } from "../actions";
import { loadSheetPage, param, type SearchParams } from "../load";

const HOLES = { either: "9 or 18", "18": "18 only", "9": "9 only" } as const;
const small = `${textInput} min-h-11 px-2`;

/** When a course runs tee times: the gap, group size, how far ahead, and each day's times. */
export default async function TeeSheetSetup({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: SearchParams;
}) {
  const { clubId } = await params;
  const query = await searchParams;
  const { club, courses, course, settings, defaults, role } = await loadSheetPage(
    clubId,
    param(query, "course"),
    "/setup",
  );
  if (!course)
    return (
      <>
        <PageTitle title="Tee sheet" />
        <p className="text-muted">Your club has no golf courses on BookOn yet.</p>
      </>
    );
  const s = settings ?? defaults;
  const owner = role === "owner";
  const L = TEE_SHEET_LIMITS;

  return (
    <>
      <PageTitle
        title="Tee sheet"
        intro={`When ${course.name} runs tee times. Changes don't move bookings already made.`}
      />
      <SheetNav clubId={club.id} courses={courses} courseId={course.id} current="setup" />
      {param(query, "saved") && (
        <div className="mb-4">
          <Notice tone="info">Setup saved. The day sheet uses it straight away.</Notice>
        </div>
      )}
      {!settings && (
        <div className="mb-4">
          <Notice tone="info">
            These are suggested times to start from. Save them to switch the tee sheet on.
          </Notice>
        </div>
      )}
      {!owner && (
        <div className="mb-4">
          <Notice tone="info">Only the club&apos;s owner can change the setup.</Notice>
        </div>
      )}

      <ActionForm action={saveTeeSheetSetup} className="flex flex-col gap-6">
        <input type="hidden" name="clubId" value={club.id} />
        <input type="hidden" name="courseId" value={course.id} />
        <fieldset disabled={!owner} className="contents">
          <Fieldset legend="Tee times">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Minutes between tee times"
                name="intervalMinutes"
                type="number"
                required
                min={L.interval.min}
                max={L.interval.max}
                defaultValue={s.intervalMinutes}
              />
              <Field
                label="Players per tee time"
                name="playersPerTime"
                type="number"
                required
                min={L.players.min}
                max={L.players.max}
                defaultValue={s.playersPerTime}
              />
              <Field
                label="Days ahead golfers can book"
                name="openDaysAhead"
                type="number"
                required
                min={L.daysAhead.min}
                max={L.daysAhead.max}
                defaultValue={s.openDaysAhead}
                hint="For online booking, coming next. Staff can book up to a year ahead."
              />
              <Field
                label="Minutes to the turn"
                name="crossoverMinutes"
                type="number"
                required
                min={L.crossover.min}
                max={L.crossover.max}
                defaultValue={s.crossoverMinutes}
                hint="On two-tee days, when an 18-hole group crosses to the other tee."
              />
            </div>
          </Fieldset>

          <section className={panel}>
            <h2 className="text-lg font-semibold">Each day</h2>
            <p className="mb-4 text-sm text-muted">
              First and last tee times off the 1st tee, and the 10th tee for two-tee starts.
            </p>
            <div className="flex flex-col divide-y divide-border">
              {DAY_NAMES.map((name, i) => {
                const d = i + 1;
                const day = s.week[String(d)] ?? [];
                const t1 = day.find((x) => x.tee === 1);
                const t10 = day.find((x) => x.tee === 10);
                return (
                  <div key={name} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
                    <label className="flex min-h-11 items-center gap-3 font-medium">
                      <input
                        type="checkbox"
                        name={`d${d}-open`}
                        value="1"
                        defaultChecked={Boolean(t1)}
                        className="size-5 accent-brand"
                      />
                      {name}
                      <span className="text-sm font-normal text-muted">(open)</span>
                    </label>
                    <TeeRow day={d} tee={1} session={t1 ?? defaults.week["1"]![0]!} />
                    <label className="flex min-h-11 items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        name={`d${d}-t10`}
                        value="1"
                        defaultChecked={Boolean(t10)}
                        className="size-5 accent-brand"
                      />
                      Also start off the 10th tee
                    </label>
                    <TeeRow
                      day={d}
                      tee={10}
                      session={t10 ?? { tee: 10, from: "06:00", to: "08:00", holes: "18" }}
                    />
                  </div>
                );
              })}
            </div>
          </section>

          {owner && (
            <div>
              <button type="submit" className={primaryButton}>
                Save setup
              </button>
            </div>
          )}
        </fieldset>
      </ActionForm>
    </>
  );
}

function TeeRow({ day, tee, session }: { day: number; tee: 1 | 10; session: TeeSession }) {
  const key = `d${day}-t${tee}`;
  const tee10 = tee === 10;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 sm:max-w-xl">
      {(
        [
          ["from", tee10 ? "10th tee from" : "1st tee from"],
          ["to", "Last time"],
        ] as const
      ).map(([part, label]) => (
        <label key={part} className="text-xs text-muted">
          {label}
          <input
            type="time"
            name={`${key}-${part}`}
            defaultValue={session[part]}
            className={`${small} mt-1`}
          />
        </label>
      ))}
      <label className="text-xs text-muted">
        Holes
        <select name={`${key}-holes`} defaultValue={session.holes} className={`${small} mt-1`}>
          {Object.entries(HOLES).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
