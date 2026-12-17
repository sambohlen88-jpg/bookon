# Milestone 29 review: coaching removed, directory reset, the two-part plan

17 December 2026.

The business now has two parts (SPEC section 2): the BookOn booking system with custom club websites, and the bookon.au directory. This milestone clears the way. Coaching is gone, MiClub courses show a "Check availability" link instead of times, and the docs describe the new plan.

## What was done

### 1. Coaching removed completely

- **Gone from the website:** Find a coach, coach pages, the coaching sign-up, My coaching, lesson and group session booking pages, the calendar links, Admin Coaches and Admin Lessons, the lesson payments settings, and the coaching parts of Reports, Analytics and Users.
- **Gone from navigation:** the Coaching menu section, the footer's coach links and the home page "Find a coach" shortcut. The phone menu's Coaches tab is now **Events** (competitions and match play, with a trophy icon). The home shortcut is now **Competitions**.
- **Gone from the code:** the coach, lesson, group session and calendar code in every package, the calendar reader, the worker's `lessons` and `calendars` steps (the worker command is now `bookings`), and the sample coaches.
- **Database:** migration `0023_remove_coaching` drops the coach, lesson, group session and coach calendar tables and their types, and removes the `lesson_payments` setting. The worker runs it when it next starts on Render.
- **Old addresses** (`/coaches`, `/coaching`, `/coach`, `/lessons/...`, `/sessions/...`, `/calendar/...` and the Golf lessons page) go to the home page. They're temporary redirects, so browsers don't remember them.
- **Kept and still working:** club events and match play payments. What they shared with lessons was renamed (`PaymentContext`, `bookingWhen`, `CHECKOUT_MINUTES`). The account page's Lessons tab is now **Competitions** (event entries), and old `?tab=lessons` links open it.
- **Privacy policy and terms:** the coaching parts are removed, and both are dated 17 December 2026.

### 2. Directory reset for paused MiClub courses

One shared list, `PAUSED_PLATFORMS` in `packages/core/src/platforms.ts`, now drives both the worker (which skips reading) and the website. `hasLiveTimes(platform)` is false for paused MiClub, for phone-only courses and for Chronogolf (no reader yet).

- **Course pages:** a MiClub course keeps its details, ratings, prices, nearby courses and competitions. In place of the tee sheet it says BookOn can't show live times, with a **Check availability at [course]** button to the club's booking page. The side panel's main button is **Check availability**. Share and the alert bell are hidden there. The click goes through the same `bookLink` as Book buttons, so it's counted when `CLICK_SIGNING_SECRET` is set (locally, with no secret, it links straight to the club).
- **Search:** live times as before, then **More courses: book with the club**, a list of the MiClub courses that match the search (area, near me or picked courses), each with Check availability. Six show, with "Show N more". If only MiClub courses match, the heading is "Check these courses with the club" and the empty-results and alert cards are hidden.
- **Home:** Free soon only shows live courses. When none have times, it says so and links to the search, rather than disappearing.
- **Courses page:** MiClub courses say "Book with the club" instead of "Nothing free this week".
- **Alerts:** the alert form only offers courses with live times, and saving an alert drops paused courses (an alert from a search of only paused courses isn't saved). Existing alerts that include MiClub courses show a note in My account and on the alert page: either "this alert won't find anything" (all paused) or which courses it can't watch.

### 3. Docs

- **SPEC.md:** version 0.2. Section 2 now describes the two parts and why. The coaching milestones are marked as history. Section 11 adds Milestone 29 and the plan from Milestone 30: booking system core, then club websites, the marketplace, a pilot, and launch. Section 13 lists the decisions now open (club pricing, the pilot club, directory rules, MiClub courses long term).
- **CLAUDE.md:** describes the two parts, says not to bring coaching back unasked, points at the shared paused list, and words the payment rule for clubs (club money goes to the club's own Stripe account; BookOn takes only its fee or commission).
- **docs/launch-checklist.md:** a new first section for the two-part business, the coaching, lesson, calendar and group session sections removed, a club-focused Payments section, and the WA holiday dates kept for booking system prices.
- **docs/platforms.md:** the calendar link approval is marked as lapsed; the Stripe section is now about clubs.

## Checks

- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` all pass.
- Tests: 441 (from 540; the removed coaching code took its tests with it). New tests:
  - `hasLiveTimes` and the paused list (core)
  - search returning paused courses as "book with the club", never with old times, even when old times are in the database (db)
  - the alert form leaving out paused courses (web)
- Most seeded courses are on MiClub, so search, alert and share tests read the seeded courses as live (`readSeededCoursesAsLive`, a test-only helper in `packages/db/src/test-live.ts`), and the paused case has its own test.
- **Browser walkthrough** on a local database, with made-up times for Hamersley so a live course has something to show. Old coaching addresses redirect home, no page mentions coaches, and the phone menu reads Find, Courses, Events, Alerts, Account.

## Screenshots

- Phones: [home](./m29/m29-home-phone.png), [search with "book with the club"](./m29/m29-search-phone.png), [a paused MiClub course](./m29/m29-paused-course-phone.png) and [its Check availability box](./m29/m29-check-availability-phone.png), [a live course](./m29/m29-live-course-phone.png), [the courses page](./m29/m29-courses-phone.png)
- Desktop: [home](./m29/m29-home-desktop.png), [a paused course](./m29/m29-paused-course-desktop.png), [search](./m29/m29-search-desktop.png)

## What I was unsure about

- **The "book with the club" list on a broad search** lists every matching MiClub course alphabetically, so a Perth search with no area starts with Albany and Broome. Sorting it by distance (with Near me) or putting Perth courses first would read better. It's a small change if you'd like it.
- **Chronogolf counts as "no live times"** because there's no reader for it yet. No seeded course uses it.
- **Redirects are temporary (307)**, not permanent, in case those addresses are ever used again. Search engines will drop the old pages either way.
- **The saved Stripe test responses** had coach names in their ids. I renamed them to club ones; they're made-up responses, so nothing else changes.

## Open issues

- **The hosted database loses its coaching tables** when the worker next starts. If you want a copy of any coach listings first, export them from Supabase before deploying.
- **Render's worker command:** if Render runs a specific step (`lessons` or `calendars`), change it to `bookings`. The default command, which runs everything, is unchanged.
- The decisions in SPEC section 13: club pricing, the pilot club, and directory rules for booking system clubs. Milestone 30 (the booking system core) is planned next, and waits for your approval.

## How to demo it

1. `pnpm db:dev`, then in another terminal `pnpm dev`.
2. Open a MiClub course such as `/courses/collier-park`: details, then Check availability instead of the tee sheet.
3. Search any day: live courses first, then "More courses: book with the club".
4. Open `/coaches` or `/coaching`: you land on the home page.
5. Sign in, go to My account, Alerts, Add an alert, and pick courses: only courses with live times are listed.
