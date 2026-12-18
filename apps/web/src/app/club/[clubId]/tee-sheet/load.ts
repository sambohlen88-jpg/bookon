import { DEFAULT_TEE_SHEET, type TeeSheetSettings } from "@bookon/core";
import { teeSheetCourses } from "@bookon/db";
import { requireClub } from "@/lib/access";
import { getDb } from "@/lib/db";

/**
 * Access check plus the course a tee sheet page is about: the one in the
 * link, or the club's first course. Every tee sheet page starts here.
 */
export async function loadSheetPage(clubId: string, courseParam: string | undefined, path: string) {
  const access = await requireClub(clubId, `/club/${clubId}/tee-sheet${path}`);
  const courses = await teeSheetCourses(getDb(), access.club.id);
  const course = courses.find((c) => c.id === courseParam) ?? courses[0] ?? null;
  const settings: TeeSheetSettings | null = course?.sheet?.settings ?? null;
  return { ...access, courses, course, settings, defaults: DEFAULT_TEE_SHEET };
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function param(params: Record<string, string | string[] | undefined>, key: string) {
  const value = params[key];
  return typeof value === "string" ? value : undefined;
}
