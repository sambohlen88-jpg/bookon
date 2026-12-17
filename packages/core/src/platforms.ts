import type { Platform } from "./types";

/**
 * Platforms BookOn doesn't read for now. MiClub (27 October 2026): MiClub
 * said it doesn't endorse automated reading of timesheets and isn't taking new
 * integrations until about the end of Q1 2027, so the owner paused it. See
 * docs/platforms.md. Never take MiClub off this list without MiClub's agreement.
 * Their courses stay on the site with a link to the club's own booking page.
 */
export const PAUSED_PLATFORMS: readonly Platform[] = ["miclub"];

/** Platforms with no reader at all: phone or walk-up only, or waiting on partner API access. */
const UNREAD_PLATFORMS: readonly Platform[] = ["manual", "chronogolf"];

/** Whether BookOn shows live times for courses on this platform. */
export function hasLiveTimes(platform: Platform): boolean {
  return !PAUSED_PLATFORMS.includes(platform) && !UNREAD_PLATFORMS.includes(platform);
}
