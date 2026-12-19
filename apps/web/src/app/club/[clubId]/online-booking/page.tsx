import { FREE_CANCEL_HOURS } from "@bookon/core";
import { teeSheetCourses } from "@bookon/db";
import { clubBookLink, clubTakesTeeBookings } from "@bookon/payments";
import { PageTitle, panel } from "@/components/admin/ui";
import { Checkbox } from "@/components/form";
import { Notice, primaryButton, textInput } from "@/components/ui";
import { recentlyChecked, requireClub } from "@/lib/access";
import { getDb } from "@/lib/db";
import { paymentContext } from "@/lib/payments";
import { saveOnlineBooking } from "./actions";

/**
 * Online booking (Milestone 31): golfers book and pay for tee times on the club's own BookOn page.
 * Green fees go to the club's Stripe account, with no BookOn fee.
 */
export default async function OnlineBookingSettings({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { clubId } = await params;
  const page = `/club/${clubId}/online-booking`;
  const { club, role } = await requireClub(clubId, page);
  const query = await searchParams;
  const ctx = await paymentContext();
  const owner = role === "owner";
  const paymentsReady = Boolean(ctx && clubTakesTeeBookings(ctx, { ...club, onlineBooking: true }));
  const live = Boolean(ctx && clubTakesTeeBookings(ctx, club));
  const courses = (await teeSheetCourses(getDb(), club.id)).filter((c) => c.sheet);
  const link = ctx ? clubBookLink(ctx.site, club) : `/book/${club.slug}`;
  const checked = await recentlyChecked();

  return (
    <>
      <PageTitle
        title="Online booking"
        intro="Let golfers book and pay for tee times on your own BookOn page. Green fees go straight to the club, with no BookOn fee."
      />
      {query.problem && (
        <div className="mb-4">
          <Notice tone="warning">{query.problem}</Notice>
        </div>
      )}
      {query.saved && (
        <div className="mb-4">
          <Notice tone="info">Saved.</Notice>
        </div>
      )}

      <section className={`${panel} mb-4 flex flex-col gap-2`}>
        <h2 className="font-semibold">
          {live ? "Golfers can book online" : "Online booking is off"}
        </h2>
        {live ? (
          <>
            <p className="text-sm">Your booking page. Link to it from your website:</p>
            <p>
              <a href={link} className="break-all font-medium text-brand underline">
                {link}
              </a>
            </p>
            <p className="text-sm text-muted">
              Golfers see times up to each course&apos;s &ldquo;days ahead&rdquo; on the tee sheet
              setup. Times with no green fee in your Prices show &ldquo;Call the club to
              book&rdquo;.
            </p>
          </>
        ) : !paymentsReady ? (
          <p className="text-sm">
            First{" "}
            <a href={`/club/${club.id}/payments`} className="text-brand underline">
              set up payments
            </a>
            , so green fees can go to the club&apos;s bank account.
          </p>
        ) : (
          <p className="text-sm text-muted">Turn it on below when you&apos;re ready.</p>
        )}
        {courses.length === 0 && (
          <p className="text-sm">
            Set up a{" "}
            <a href={`/club/${club.id}/tee-sheet/setup`} className="text-brand underline">
              tee sheet
            </a>{" "}
            first: online booking uses its times.
          </p>
        )}
      </section>

      {owner ? (
        <form action={saveOnlineBooking} className={`${panel} flex flex-col gap-4`}>
          <input type="hidden" name="clubId" value={club.id} />
          <Checkbox name="online" value="yes" defaultChecked={club.onlineBooking}>
            Golfers can book and pay online
          </Checkbox>
          <div>
            <label htmlFor="freeCancelHours" className="mb-1.5 block text-sm font-medium">
              Free cancellation, hours before the tee time
            </label>
            <input
              id="freeCancelHours"
              name="freeCancelHours"
              type="number"
              min={FREE_CANCEL_HOURS.min}
              max={FREE_CANCEL_HOURS.max}
              defaultValue={club.freeCancelHours}
              className={`${textInput} max-w-32`}
            />
            <p className="mt-1.5 text-sm text-muted">
              Golfers can cancel for a full refund until then. After that, it&apos;s your call: you
              can refund from the tee sheet. Changes apply to new bookings.
            </p>
          </div>
          <Checkbox name="emailClub" value="yes" defaultChecked={club.emailOnlineBookings}>
            Email the club about each online booking and cancellation
          </Checkbox>
          <button type="submit" className={`${primaryButton} self-start`}>
            Save
          </button>
          {!checked && (
            <p className="text-sm text-muted">
              For safety, we&apos;ll ask you to confirm it&apos;s you before saving.
            </p>
          )}
        </form>
      ) : (
        <p className="text-muted">Only the club&apos;s owner can change online booking.</p>
      )}
    </>
  );
}
