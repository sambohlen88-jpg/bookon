/**
 * Tabs across the club's tee sheet pages, and a course picker for clubs with
 * more than one. Plain links (full page loads), like every link into the day
 * sheet: see docs/m30-review.md.
 */
export function SheetNav({
  clubId,
  courses,
  courseId,
  current,
  date,
}: {
  clubId: string;
  courses: { id: string; name: string }[];
  courseId: string;
  current: "sheet" | "blocks" | "setup";
  date?: string;
}) {
  const base = `/club/${clubId}/tee-sheet`;
  const tabs = [
    { key: "sheet", label: "Day sheet", href: base },
    { key: "blocks", label: "Blocks", href: `${base}/blocks` },
    { key: "setup", label: "Setup", href: `${base}/setup` },
  ] as const;
  const here = tabs.find((t) => t.key === current)!;
  const q = (course: string) =>
    `?${new URLSearchParams({ course, ...(date && current === "sheet" ? { date } : {}) })}`;
  return (
    <div className="mb-6 flex flex-col gap-3 print:hidden">
      <nav aria-label="Tee sheet" className="flex gap-1 border-b border-border">
        {tabs.map((t) => (
          <a
            key={t.key}
            href={`${t.href}?course=${courseId}`}
            aria-current={t.key === current ? "page" : undefined}
            className={`-mb-px min-h-11 border-b-2 px-3 py-2.5 text-sm font-medium ${
              t.key === current ? "border-brand text-brand" : "border-transparent text-muted"
            }`}
          >
            {t.label}
          </a>
        ))}
      </nav>
      {courses.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Course">
          {courses.map((c) => (
            <a
              key={c.id}
              href={`${here.href}${q(c.id)}`}
              aria-current={c.id === courseId ? "true" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm ${
                c.id === courseId
                  ? "border-brand bg-brand text-brand-foreground"
                  : "border-border text-foreground"
              }`}
            >
              {c.name}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
