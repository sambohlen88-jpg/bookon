import Link from "next/link";
import { AREAS } from "@bookon/core";
import { addCourse } from "@/app/admin/actions";
import { PageTitle, panel } from "@/components/admin/ui";
import { Checkbox, Field, Select, TextArea } from "@/components/form";
import { Notice, primaryButton } from "@/components/ui";
import { requireAdmin } from "@/lib/access";

/** Milestone 32: add a course to the directory by hand, e.g. one BookOn can't read yet. */
export default async function AddCoursePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdmin();
  const { error } = await searchParams;
  return (
    <>
      <PageTitle
        title="Add a course"
        intro="It starts off the site with no live times: golfers get a link to the club's website. Check it, then switch it on."
      />
      {error && (
        <div className="mb-4">
          <Notice tone="warning">{error}</Notice>
        </div>
      )}
      <form action={addCourse} className={`${panel} flex max-w-xl flex-col gap-4`}>
        <Field label="Course name" name="name" required maxLength={120} />
        <Field
          label="Club name"
          name="clubName"
          maxLength={120}
          hint="If it's different from the course, e.g. a club with two courses."
        />
        <Field label="Suburb" name="suburb" required maxLength={80} />
        <Select
          label="Area"
          name="area"
          options={Object.fromEntries([["", "Not set"], ...AREAS.map((a) => [a.id, a.name])])}
        />
        <Select
          label="What it is"
          name="kind"
          options={{ course: "Golf course", simulator: "Simulator", range: "Driving range" }}
          defaultValue="course"
        />
        <Select
          label="Holes"
          name="holes"
          options={{ "18": "18", "9": "9", "27": "27", "36": "36" }}
          defaultValue="18"
        />
        <Field label="Club website" name="websiteUrl" required type="url" maxLength={400} />
        <Field
          label="Booking page"
          name="bookingUrl"
          type="url"
          maxLength={400}
          hint="Where golfers book. Leave empty to use the website."
        />
        <Checkbox name="membersClub" value="yes">
          Members&apos; club: golfers see &ldquo;Members&apos; club, contact the club&rdquo;
        </Checkbox>
        <TextArea label="Notes" name="notes" rows={2} maxLength={2000} />
        <div className="flex items-center gap-4">
          <button type="submit" className={primaryButton}>
            Add course
          </button>
          <Link href="/admin/courses" className="text-sm underline">
            Back to courses
          </Link>
        </div>
      </form>
    </>
  );
}
