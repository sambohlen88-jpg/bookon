import { eq } from "drizzle-orm";
import type { Platform } from "@bookon/core";
import type { Database } from "./client";
import { courses } from "./schema";

/**
 * Tests only: most seeded courses are on MiClub, which is paused (Milestone
 * 29), so search would skip them. Search tests read them as live instead, with
 * permission to read them (Milestone 32), and test the paused case on its own.
 */
export async function readSeededCoursesAsLive(db: Database) {
  await db
    .update(courses)
    .set({ platform: "quick18", readTimes: true })
    .where(eq(courses.platform, "miclub"));
}

/** Tests only: put one course on a platform, e.g. back on paused MiClub. */
export async function setCoursePlatform(db: Database, slug: string, platform: Platform) {
  await db.update(courses).set({ platform }).where(eq(courses.slug, slug));
}
