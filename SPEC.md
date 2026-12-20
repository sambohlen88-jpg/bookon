# BookOn: Build Spec for Claude Code

Product name: **BookOn** (previously the working title "Perth Tee Time Finder"). Version 0.2, 17 December 2026 (version 0.1, 17 October 2026). Owner: Perth-based web designer and golfer.

## 1. How to use this document

Save this as `SPEC.md` in the root of a new repository and give it to Claude Code. Ask Claude Code to read it fully, then produce a written plan for Milestone 0 before writing any code. Build one milestone at a time. After each milestone, review the code, run it, and only then move on. Do not let it build everything in one go.

The owner reviews every milestone. Claude Code should explain what it did, list anything it was unsure about, and never silently change scope.

## 2. Product summary

### The business from Milestone 29 (17 December 2026)

BookOn is now two businesses sharing one codebase:

1. **BookOn for clubs (custom client sites).** A BookOn booking system that can replace a club's MiClub (or similar) tee sheet, built into the club's own custom website. The club pays a setup fee (and later, possibly a small monthly fee) and keeps all its green fee and event earnings, paid straight into the club's own Stripe account. Golfers booking through the club's own website (BookOn's built-in booking) pay no BookOn fee (owner, 19 December 2026).
2. **The BookOn directory (bookon.au).** The golfer site: search, course pages, alerts, competitions, news. Where a club runs on the BookOn booking system, golfers book and pay on bookon.au and BookOn takes a 5% commission on each booking (the Uber Eats model; owner, 19 December 2026). Other courses show live times where an approved platform allows it, or a link to the club's own booking page.

What changed on 17 December 2026:

- **Coaching is gone.** Find a coach, coach listings, lesson and group session payments and coach calendars were removed in Milestone 29, with their database tables. Old coaching addresses go to the home page.
- **MiClub stays paused** (27 October 2026). MiClub courses stay in the directory with a "Check availability" link to the club's booking page, and never show old times.
- **Club events and match play payments stay.** They pay the club through its own Stripe account, with BookOn's booking fee, as before.

Why build a booking system: MiClub doesn't want its timesheets read and isn't taking integrations until at least the end of Q1 2027. Clubs that use BookOn's own booking system give the directory live, bookable times without reading anyone else's site, and give BookOn a product clubs pay for.

### Phase 1 (October 2026, kept as history)

Perth public golfers waste time checking each club's booking page one by one. This product lets a golfer enter when they want to play, then shows which Perth public courses have tee times that fit. Tapping a result takes them to that club's own booking page. If nothing fits, they set an alert and are notified when a matching slot opens.

The product must be fast, mobile-first and clearly better designed than existing free tee time finders. Phase 1 is a free affiliate-style product. It does not take payments and does not book on behalf of the user.

### Goals for Phase 1

- Prove golfers use it: searches, click-throughs to clubs, alerts created, alerts that led to a click.
- Produce a simple report for clubs showing how many golfers the product sent them, to support a free 3 to 6 month trial pitch.
- Be reliable and honest about data freshness.

### Non-goals for Phase 1

- No payments, no commission collection, no card handling.
- No automated booking, no storing club logins or passwords.
- No native iOS or Android apps (a installable web app only).
- No coverage outside Perth.

## 3. Users and core journeys

Primary user: a casual public-course golfer in Perth who plays with 1 to 3 others and books within a week of playing.

Journey A, find a time: open site, choose date, time window and group size, see matching tee times across courses, tap one, land on the club's booking page.

Journey B, get notified: no good times, tap Set alert, enter email (or allow push), get notified when a matching slot appears, tap through to book.

Journey C, club admin (owner only in Phase 1): open the admin dashboard, pick a club and date range, export the club report.

## 4. Features

### Must have

1. **Search.** Inputs: date (or date range up to 14 days), earliest and latest time, number of players (1 to 4), optional distance from the user, optional course filter. Output: list of matching tee times grouped by course, sorted by time, each showing course name, time, available spots, price if known, and when the data was last checked.
2. **Results to club handoff.** Each result opens the club's booking page in the same tab or a new tab. Pre-fill date, course or time through the URL only where the club's platform supports it (verified in Milestone 0).
3. **Click tracking.** Every outbound click goes through our own redirect route first, which logs the click and then forwards the user.
4. **Alerts.** A user saves a search as an alert. The system checks regularly and notifies once per matching slot. Easy to pause or delete without an account, via a link in every message.
5. **Course directory.** A page per Perth public course with location, holes, booking platform, link to the club, and typical fees where verified.
6. **Club report.** Per club and date range: searches that included the club, result impressions, outbound clicks, alerts that included the club, clicks that came from alerts. Exportable as CSV and a simple printable page.
7. **Admin dashboard (owner only).** Course list with data source health (last successful fetch, error counts), manual enable and disable per course, report generator.

### Should have

- Installable web app (PWA) with web push notifications.
- Map or list-by-distance view.
- Saved defaults (last used group size and time window) stored on the device.

### Later (not Phase 1)

- Payments and commission, partner API bookings, native apps, user reviews, other cities.

## 5. Recommended stack

These are recommendations. Claude Code may suggest alternatives but must explain why.

- **Language and framework:** TypeScript, Next.js (App Router), Tailwind CSS.
- **Database:** PostgreSQL (Supabase or Neon), accessed via Drizzle or Prisma.
- **Background work:** a scheduled worker for availability checks and alert matching (a cron-triggered job runner or a small queue). Keep it separate from the web app so slow fetches never slow the site.
- **Notifications:** email via Resend or Postmark; web push via the standard Web Push API; SMS optional later.
- **Hosting:** Vercel for the web app, a small container host such as Railway or Fly for the worker.
- **Monitoring:** Sentry for errors, simple uptime checks, and a health page for each course data source.
- **Time zone:** all user-facing times in Australia/Perth (AWST, no daylight saving). Store timestamps in UTC.

## 6. Architecture

### Course adapter pattern

Each booking platform gets an adapter that implements one interface. Example shape (Claude Code to finalise):

- `fetchAvailability(course, dateRange)` returns a list of tee times with course id, start time, spots available, price if known, and the source URL.
- `buildBookingUrl(course, teeTime)` returns the best deep link to the club's booking page.

Planned adapters: `miclub`, `quick18` (the two most common platforms in Australia, per the owner's research), and a `manual` adapter for clubs that only have a phone or walk-up booking (listed in the directory but not searchable).

### Fetching rules

- Poll politely: cache results, stagger requests, cap request rate per host, identify the product in the user agent, back off on errors.
- Use short refresh intervals only for dates with active alerts. Otherwise refresh less often.
- Every tee time shown must display a last checked time. If a course's data is stale or failing, show a clear notice rather than old results.
- Each course has a feature flag so it can be switched off instantly.

### Gate before building scrapers

Before writing any adapter, Milestone 0 must document how each platform exposes public availability and whether the clubs' terms permit automated reading. If a source is not clearly permitted, stop and ask the owner. Prefer official feeds or a written permission from the club or vendor. The owner intends to approach clubs and vendors for data access.

## 7. Data model (first draft)

- **courses:** id, name, slug, suburb, latitude, longitude, holes, platform (miclub, quick18, manual), platform\_config (json), website\_url, booking\_url, enabled, notes.
- **availability\_snapshots:** id, course\_id, start\_time, spots\_available, price\_cents (nullable), fetched\_at. Keep recent snapshots only (for example 48 hours), plus a compact history table for reporting if needed.
- **searches:** id, created\_at, anonymous\_session\_id, date\_from, date\_to, time\_from, time\_to, players, course\_ids, result\_count.
- **alerts:** id, created\_at, contact\_type (email or push), contact\_value, filters (json), status (active, paused, deleted), manage\_token, last\_notified\_at.
- **notifications:** id, alert\_id, course\_id, start\_time, sent\_at, channel, click\_token.
- **click\_events:** id, created\_at, anonymous\_session\_id, course\_id, start\_time, source (search or alert), notification\_id (nullable).
- **clubs and club\_reports:** club\_id linked to courses, saved report configs and generated report runs.

Privacy: collect only what is needed. Store no passwords, no payment data. Anonymous sessions use a random id, not personal identifiers.

## 8. Click tracking and club reporting

- Outbound links use a route like `/go/<click_token>` that logs a click event then redirects.
- Reports count: searches including the club, impressions, clicks, alerts, alert-driven clicks, and estimated value (clicks multiplied by the typical green fee for the course, clearly labelled as an estimate).
- Do not claim confirmed bookings in Phase 1. Real conversions need club cooperation (for example a promo code or a booking-source field). Design the report so a real bookings column can be added later.

## 9. UX and design direction

The owner is a web designer and will supply brand, colours and visual direction. Until then, build a clean, minimal, mobile-first design with real components that are easy to restyle.

- Three taps or fewer from landing to the club's booking page.
- Search form is the whole first screen on mobile. No sign-up wall.
- Results load quickly and show skeletons while loading.
- Clear empty state that leads straight to Set alert.
- Accessible by default: good contrast, keyboard use, screen reader labels, large touch targets.
- Friendly, short copy written in plain Australian English.

## 10. Non-functional requirements

- Fast: results visible within about 2 seconds for a typical search on a mobile connection (served from cached data).
- Reliable: course failures must not break the whole site.
- Secure: environment secrets only, no secrets in the repo, rate limit public endpoints, protect the admin area.
- Legal basics: privacy policy and terms pages, clear consent when collecting email or push permission, unsubscribe in every message. Australian rules on commercial email and SMS and on privacy apply, so the owner should get proper legal advice before launch.
- Tested: unit tests for adapters and alert matching, a few end-to-end tests for the main journeys, and sample fixtures for each platform's responses so tests do not hit live club sites.

## 11. Build plan

Each milestone ends with a short written summary, a list of open issues, and a demo the owner can run.

- **M0, research spike and setup.** Create the repo, project structure and CI. Document how MiClub and Quick18 public calendars work, whether deep links can pre-fill date or time, and what the clubs' terms say about automated access. No scrapers yet. Output: `docs/platforms.md`.
- **M1, data foundation.** Database schema, seed data for the first 3 to 5 Perth courses, and the first adapter for one platform with recorded fixtures and tests.
- **M2, search.** Search form, results page, freshness labels, stale data notices.
- **M3, handoff and tracking.** Redirect route, click logging, deep links where verified.
- **M4, alerts.** Create, manage and delete alerts, matching job, email notifications with manage links.
- **M5, installable app.** PWA setup, web push, performance pass.
- **M6, club reporting and admin.** Admin login, source health view, report page and CSV export.
- **M7, hardening and launch.** Error monitoring, rate limits, privacy and terms pages, accessibility check, backups, launch checklist.

**Owner's change, 17 October 2026:** Milestone 6 is now the full website (a website design on desktop with course images and a bigger brand area, mobile unchanged), and Milestone 7 is club onboarding (clubs sign up with their details, approvals, tee time setup and full price list, ready for payments later). The original M6 (club reporting and admin) and M7 (hardening and launch) move to M8 and M9.

**Owner's change, 18 October 2026:** Milestone 9 is now sharing tee times with mates: a picture of the times for a group chat, a link that shows what was shared (with times booked since crossed out), and the times as plain text. Hardening and launch move to Milestone 10.

**Owner's change, 18 October 2026 (later):** Milestone 10 is now the rest of the site on phones: an app-style menu bar, more on the home page (recent searches, My courses, Free soon), a courses page with areas, search and Near me, richer course pages (next times, club details and prices, weather, courses nearby), My account in tabs, quick day buttons and areas on the search, Near me on the search, and weather from MET Norway. Hardening and launch move to Milestone 11.

**Owner's change, 18 October 2026 (later still):** Milestone 11 is now golf simulators and driving ranges: Perth venues whose free bays can be read live, searched by session length rather than holes, and the install prompt for phones only (not desktop). The owner approved Your Golf Booking venues only (OuttaBounds, Albatross Lounge, Elevate Golf Lounge, Lights Out Golf), with venues without live times left out and Big Swing left for later. Hardening and launch move to Milestone 12.

**Coaching was removed in Milestone 29 (17 December 2026).** The notes below about coaches, lessons, group sessions and coach calendars (Milestones 12, 15, 16, 19 and 26) are kept as history only.

**Owner's change, 18 October 2026 (night):** Milestone 12 is now Find a Coach and more on the home page. Golfers see PGA coaches around Perth (who teaches this week and next, areas, Near me, specialities, rates, where they teach) and contact them by WhatsApp, email or phone, with paying through BookOn shown as coming soon. Coaches list themselves through their own login, and BookOn approves every listing and change, checking PGA membership. The desktop home banner gains Free soon, shortcuts to sims and coaches, and BookOn's social links (set in admin). Three made-up sample coaches fill local databases only. Hardening and launch move to Milestone 13.

**Owner's change, 19 October 2026:** Milestone 13 is unbooked tee times in admin Reports, for pitching to clubs: tee times still free in a check within the hour before they started, per golf course, with empty player spots, green fees not earned, and breakdowns by day of the week and time of day, plus a CSV. Golf courses only, and admins only. Hardening and launch move to Milestone 14.

**Owner's change, 19 October 2026 (later):** Milestone 14 is an admin Users tab (one admin, the owner; everyone else grouped as Customer, Club Owner, Club Staff or Coach from what they can do), a one-page club pitch report an admin can print or save as a PDF (with the contact set in admin), pages written for Google (one for each area of Perth and regional WA, and for common searches such as tee times today, this weekend, twilight, 9 holes, cheap golf, simulators and lessons, with live times, a sitemap and structured data), and a private test mode (a site password that also keeps search engines out) for hosting before launch. Hardening and launch move to Milestone 15.

**Owner's change, 19 October 2026 (night):** Milestone 15 is booking and paying for coach lessons through Stripe Connect. Coaches set up a Stripe account from My coaching (Stripe holds their ID and bank details, never BookOn) and turn bookings on. Golfers pick a lesson, day and time inside the coach's usual hours, and pay on Stripe's checkout page: the lesson price plus BookOn's booking fee ($2.50, set in admin), held on the card until the coach accepts within 48 hours (charged) or declines or doesn't answer (released). Golfers can cancel for a full refund up to 24 hours before; coaches cancelling always refund in full; payment is in full, not a deposit. Group clinics stay "contact the coach". A practice mode stands in for Stripe on a local database without keys. Hardening and launch move to Milestone 16.

**Owner's change, 20 October 2026:** the owner asked for coach calendars, weekend, public holiday and school holiday rates, and group sessions with tickets, and approved splitting them into two milestones. Milestone 16 is coach calendars: a month calendar in My coaching with each day's lessons, requests and busy times, blocking out times; a private subscription link that puts BookOn lessons in Apple Calendar, Google Calendar, Outlook and other calendar apps, plus "Add to calendar" on each lesson; and reading the coach's own calendar link (Google, iCloud or Outlook) every half hour so busy times can't be booked, keeping only start and end times. Milestone 17 is special rates (public holiday, then weekend, then school holiday, each optional) and group sessions (spots charged straight away, $2.50 booking fee per order, optional minimum numbers with automatic refunds). Hardening and launch move to Milestone 18.

**Owner's change, 20 October 2026 (later):** Milestone 17 is a tee sheet on each course page, like the club's own timesheet with a better layout: a two-week day strip, filters for players, holes, course (layout) and time of day, and every free time that day grouped by hour with the weather, player spots and a Book link. The owner asked that only times with room show (no full times, and no members' or competition rows), to keep scrolling down. Sims and ranges show a grid of free bays by start time. The desktop search panel also keeps its button in view. Special rates and group sessions move to Milestone 18; hardening and launch move to Milestone 19.

**Owner's change, 20 October 2026 (evening):** Milestone 18 is motion and loading: subtle button animations (a dip when pressed, a small lift on hover, colour fades, all off for "reduce motion"), a loader made from the BookOn logo (the ball rolls into the hole and the flag waves) when a page takes more than a moment, a thin progress line for in-page changes, and buttons that show they're waiting and ignore a second press. The owner also wants club tools that don't touch handicaps, so: Milestone 19 is special rates and group sessions; Milestone 20 is club events (entry and payment, start sheets, "Open competitions near you"); Milestone 21 is a match play manager; each adds its piece to the For golf clubs page once built. Handicapped competitions (which need Golf Australia's approval) are set aside. Hardening and launch move to Milestone 22.

**Milestone 19 as built, 20 October 2026:** each lesson rate can have a weekend, WA public holiday and WA school holiday price (a public holiday wins, then a weekend, then school holidays), with the WA dates for 2026 and 2027 built in and editable in Admin, Settings. Coaches with bookings turned on can put on group sessions (once, or weekly for up to 12 weeks): golfers buy 1 to 8 spots and are charged straight away, with one booking fee per booking. An optional minimum is checked 24 hours before; if it isn't reached the session is called off and everyone is refunded automatically. Golfers can cancel for a full refund up to 24 hours before; a coach calling a session off refunds everyone. Sessions block lesson times and show in the coach's calendar and calendar link with who's coming, on the coach's page, Find a coach and the golf lessons page.

**Owner's change, 23 October 2026:** Milestone 20 is sorting and ratings. Search results sort by soonest (as before), cheapest, most available or top rated (and nearest with Near me), and the Courses page by A to Z, cheapest, most available, top rated or nearest. Signed-in golfers rate courses 1 to 5 stars, one rating each that they can change or remove; the average shows (with the count) once a course has 3 ratings, on search results, course pages and the Courses page. Stars only, no written reviews. Admin can see and remove ratings; clubs see their own. The coach payment terms are updated to cover group sessions (version 2). Club events move to Milestone 21, the match play manager to Milestone 22, and hardening and launch to Milestone 23.

**Milestone 21 as built, 23 October 2026:** club events, with no handicaps collected or worked out. A club owner sets up the club's own Stripe account and agrees to the event payment terms. The club team puts on events (date, 9 or 18 holes, tee times at an interval or off two tees, or a shotgun; individual, pairs or teams of 3 or 4; a fee per player and an optional members' fee for players who give a member number; field size; when entries close; open or members only). Golfers enter as a team and pay straight away, with one booking fee per entry; a full refund until entries close, then refunds are the club's choice; a cancelled event refunds everyone. Full events have a waiting list, emailed when a place frees up. The club makes a start sheet (groups of up to four, teams kept together, in entry order or shuffled), moves teams, publishes it (everyone is emailed their start), prints it and downloads it as CSV, and can post plain-text results. Open events are listed on a Competitions page (with area, date and Near me), the course page, the home page and a "Golf competitions in Perth" page; the For golf clubs page describes it. Admin has an Events page, totals in Reports, and the event booking fee and on/off switch in Settings.

**Milestone 22 as built, 24 October 2026:** a match play manager for knockout competitions, singles or pairs, with no handicaps. The club team sets up a competition (course, format, field of 2 to 128, online entry free or at a fee per player, when online entries close, open or members only) and can add entries themselves (names, plus an email or mobile). Paid entries go to the club's Stripe account with one booking fee per entry; golfers can withdraw for a full refund until the draw is made. The club sets optional seeds and makes the draw (seeds kept apart, byes to the top seeds, everyone else at random), can swap entries, remake or undo it, and sets a play-by date per round. Publishing emails each side their opponent's name, mobile and email, the play-by date, and a link to find a tee time at the course. Either side reports a result from their link; the other side can confirm it or dispute it within 48 hours, after which it stands. Winners go through by themselves. The club is told about disputed and overdue matches and can record or correct any result (while the next round's match is unplayed) or award a walkover. Players are reminded 3 days before the play-by date. The draw sheet shows names and results only, never contact details. Open competitions are listed on the Competitions page; members-only ones are shared by link and kept out of search engines. Admin has a Match play page, and the For golf clubs page describes it.

**Owner's change, 24 October 2026:** Milestone 23 is analytics: BookOn's own version of Google Analytics inside Admin, with no outside service. Hardening and launch move to Milestone 24.

**Milestone 23 as built, 24 October 2026:** the website records page views (page, where the visit came from, device, browser, installed app or not, signed in or not, rough city from the host, time on screen), a few actions (sorting, filters, Near me, tee sheet day, sharing, the install prompt) and real loading times (Core Web Vitals). Visitors are the existing anonymous BookOn cookie; no IP addresses are kept, private links are stored without their tokens, and bots, the admin, the admin, club and coach portals, and browsers asking not to be tracked (Do Not Track or Global Privacy Control) aren't counted. Links in BookOn's own emails are tagged so their visits count as "BookOn emails". Admin, Analytics has eight tabs (overview with who's on now, pages, where visits come from, who visitors are with weekly return cohorts, tee times from visit to click-through with a day-by-hour grid and each course, coaching and events funnels, accounts, and speed), each with date ranges compared with the period before, charts with table views, and CSV downloads. The worker emails the admin a summary every Monday after 7 am Perth (switchable in Settings) and deletes raw analytics after 13 months.

**Owner's change, 24 October 2026 (later):** Milestone 24 is News (a Golf in Perth news section with an admin writing desk, pictures, sharing, and authors whose articles the admin approves), plus a privacy policy and terms of use. Hardening and launch move to Milestone 25.

**Milestone 24 as built, 24 October 2026:** a news page at /news shows the newest article as a large feature, then the rest newest first (12 a page), with categories (Course news, Tips and how-to, Competitions, Around Perth, Gear). Each article has a cover (an uploaded picture or a course drawing), the author, date and reading time, pictures with captions, share links (Facebook, X, WhatsApp, email, copy), BookOn's social links, more news, a generated link-preview picture, and news article structured data; there's an RSS feed, the sitemap lists articles, and the home page shows the latest news. Articles are written in a small formatting language (headings, bold, italics, links, lists, quotes, pictures) parsed into page elements, never HTML; pictures can only come from BookOn and are resized with hidden location data removed. Admin, News lists drafts, articles waiting for approval, scheduled and published ones; the admin writes with a formatting toolbar and preview, publishes now or at a set Perth time, unpublishes, edits and deletes. The admin makes any signed-in user an author (Admin, Users); authors write at /write and send articles in, the admin approves (now or scheduled) or sends them back with a note, and emails go both ways; only the admin can change a published article. Six example articles about golf in Perth are added on local databases, and from Admin, News on hosted ones, and removed with one button. /privacy and /terms are plain-English drafts covering everything BookOn collects and does, linked from the footer, sign-in and every booking and entry form; the business name and ABN (checked) come from Admin, Settings.

**Owner's change, 26 October 2026:** Milestone 25 is the site navigation: a wider header, the logo going home instead of a "Find a tee time" link, the person's own areas on the right, and an Apple-style menu that drops down from the top on desktop and phones. Hardening and launch move to Milestone 26.

**Milestone 25 as built, 26 October 2026:** the header is wider (up to 1440 pixels), stays at the top while scrolling, and has the logo (home, where the tee time search is), five sections (Courses, Competitions, Coaching, News, For golf clubs) and, on the right, the areas the person has (Admin, My club, My coaching, Write) and My account or Sign in. On desktop, hovering or clicking a section drops a full-width panel down from the header with its links in columns and, for Competitions and News, the next open event or latest article; the page behind dims. Esc, clicking outside or moving away closes it; a click keeps a hover-opened panel open. Between 1024 and 1280 pixels the person's areas fold into a My account dropdown. On phones and tablets a menu button drops a full-screen menu down from the top; tapping a section slides across to its links, with a back arrow; the person's areas and My account are at the bottom. The phone bottom menu bar stays. Everything works with the keyboard, hidden menus are out of the tab order, and the motion is off for reduce motion. Pinned parts of pages (search sidebar, booking boxes, tee sheet hours) sit below the header, and jumping to a part of a page stops below it.

**Owner's change, 26 October 2026 (later):** Milestone 26 is more places and lesson types for coaches, coaches who travel to the golfer, and the DM Sans font. Hardening and launch move to Milestone 27.

**Milestone 26 as built, 26 October 2026:** coaches add places (up to 10) and lessons (up to 12) one at a time with "Add another", and remove any. A coach can tick "I'm happy to travel to the player", pick the areas they'll travel to (their own area to start) and add a note; places are then optional. Each lesson has a type (Private lesson, Playing lesson, Short game and putting, Junior lesson, Simulator or indoor, Video analysis, Club fitting, Group clinic, Other) and is taught everywhere the coach teaches or only at the places they tick, including "At the player's choice". Lessons saved before this keep working: they're taught everywhere, and their type is guessed from the name until the coach saves again. When booking, golfers see only that lesson's places, plus "Somewhere you choose" for a travelling coach, with a box for where; that goes on the booking and the coach's email. A coach with no places types where a group session is. Find a coach counts a coach in every area they're based in, teach at a BookOn course in, or travel to, and adds "Comes to you" and type-of-lesson filters; Golf in Perth area pages count coaches the same way. Coach pages show "Comes to you" with the areas and note, each lesson's type, and where a lesson is when it isn't everywhere. The site and its share pictures use DM Sans (SIL Open Font License), stored with the site: one variable file for pages (weights 400 to 700, as before) and 400, 600, 700 and 800 for pictures, replacing Inter. No travel fees yet.

**Owner's change, 26 October 2026:** Milestone 27 gets BookOn ready to go live: the font changes from DM Sans to Inter (pages and share pictures), the domain is bookon.au (info@bookon.au, with tee time alerts from alerts@bookon.au), and golfers can ask for BookOn news by email when they sign in. The owner approved my recommendations: newsletters are sent from a marketing tool (Mailchimp), alerts@ sends tee time alerts only. Hardening and launch move to Milestone 28.

**Milestone 27 as built, 26 October 2026:** pages use Inter (one variable file stored with the site, weights 400 to 700) and the share pictures use Inter 400 to 800, replacing DM Sans. Every bookon.com.au address is now bookon.au. Tee time alert emails come from alerts@bookon.au (`EMAIL_ALERTS_FROM`) with replies going to info@bookon.au; every other email comes from info@. A tick box that starts unticked, "Send me BookOn news, golf tips and offers. Unsubscribe any time.", is on the sign-in form and the lesson, group session, event and match play booking forms. Sign-ins are only added once the emailed link is used, so the address is proven. BookOn keeps each person's consent (when, where, the wording) and keeps people who unsubscribe as unsubscribed. My account, Settings has "Send me BookOn news" and "Stop sending me BookOn news". Deleting an account unsubscribes it. The worker copies each change to one Mailchimp audience (Marketing API, member by md5 of the email); someone who unsubscribed in Mailchimp is asked to confirm by Mailchimp's own email rather than forced back. Mailchimp's webhook (secret in the address) brings unsubscribes, bounces, Mailchimp form sign-ups and changed addresses back. Admin, Newsletter shows the counts, where people joined, what's waiting for Mailchimp and any sync problems, with a CSV of everyone and their consent. Newsletters themselves are written and sent in Mailchimp. The privacy policy covers the newsletter and Mailchimp.

**Owner's change, 26 October 2026 (night):** Milestone 28 is adding and editing alerts: an Add an alert button in My account with the day, time, players, holes and where (courses near me within a distance, 30 km to start and up to 100 km, or picked courses), Edit on each alert, and a bell beside a course's share and star that opens the form for that course. Hardening and launch move to Milestone 29.

**Milestone 28 as built, 26 October 2026:** My account, Alerts has "+ Add an alert", and each alert has Edit (or "Set up again" once ended). The form asks for the day and Flexible? (just that day to 2 weeks), earliest and latest time, players (1 to 4), holes (either, 9 or 18), and where: "Courses near me" (the phone's location, rounded to about a kilometre, kept with the alert and deleted with it; within 10, 20, 30, 50, 75 or 100 km, 30 to start, with a live list of the courses in reach) or "Pick courses" (ticked from a list, closest first when the location is known). Golf courses only. From Claremont, 30 km reaches 10 courses, 50 km adds Rockingham, Links Kennedy Bay and Secret Harbour, and 100 km never reaches Albany or Broome. Near me alerts match whichever courses are within reach when they're checked, so new courses join by themselves. Editing keeps what an alert has already sent, so nothing is sent twice, counts times showing now as seen, and restarts an ended alert given new dates. A bell beside the share and star on each golf course page opens the form with that course picked, through sign-in if needed. The search's Near me distances are the same list. The privacy policy says the location is kept for near me alerts only.

**Planned (owner, 26 October 2026):** when an alert ends, an email asking if they'd like to set up another. Alerts already keep their search and an "ended" status, so a later email can use them.

**Owner's change, 26 October 2026 (tester links):** so friends can test the private site without the owner's login, `BOOKON_TESTER_CODE` turns on a tester link, `/?tester=<code>`. Opening it once lets that browser in for 30 days without the password box (so testers can use the Home Screen app and notifications), then drops the code from the address. The cookie holds a fingerprint of the code, not the code, so changing the code locks everyone out. Testers sign in with their own email. Search engines are still kept out, and Admin, Settings, Testers shows the link.

**Owner's change, 27 October 2026 (MiClub paused):** MiClub replied that it doesn't endorse automated reading of its timesheets, even public ones, prefers sites to link golfers to the club's MiClub booking page, and isn't taking new integrations until about the end of Q1 2027. The owner paused MiClub reading: the worker skips MiClub courses (`PAUSED_PLATFORMS`), and the courses stay on the site. How BookOn presents itself until then (a Perth golf hub) is the owner's next decision. See `docs/platforms.md`.

**Owner's change, 17 December 2026 (Milestone 29):** the business splits in two (section 2). Milestone 29 removes coaching completely (pages, portal, admin, payments, emails, worker steps, calendar reader, sample coaches and the database tables; old addresses go to the home page) and resets the directory for paused MiClub courses: course pages keep their details but show "Check availability at [course]" (a counted click to the club's booking page) instead of the tee sheet; the search shows live times plus a "More courses: book with the club" list of matching MiClub courses; Free soon only shows live courses, with a short message when nothing's free; alerts only offer courses with live times, and existing alerts on MiClub courses say so. The paused list lives in one place, `PAUSED_PLATFORMS` in `packages/core/src/platforms.ts`.

**Milestone 30 as built, 18 December 2026:** the first part of the booking system: a club's own tee sheet, in the club area (Tee sheet). The owner sets each course up: the gap between tee times, players per time (4 to start), days ahead for online booking (used from Milestone 31), minutes to the turn, and for each weekday whether it's open, the 1st tee's first and last times with 9, 18 or either, and optionally the 10th tee for two-tee starts. The club team blocks times (competition, maintenance, members only, closed, other; a day or up to 31 days; all day or set times; one tee or both); blocked times can't be booked and existing bookings stay. The day sheet shows every tee time with its groups, crossovers (18-hole groups take spots at the turn on the other tee), blocks, spots left and the adult green fee from the club's price list (public holiday, then weekend or picked days, then WA school holidays, then midweek, then any day; times and seasons beat all-day and all-year). Staff add phone bookings and walk-ins (no payment), check groups in, move and cancel bookings, see bookings that no longer fit a changed setup, and print the start sheet. Each booking is checked inside a transaction that locks the course's sheet. A made-up Sample Park Golf Club is seeded on local databases only. Links into the day sheet are full page loads (docs/m30-review.md).

**Milestone 31 as built, 19 December 2026:** safer sign-in and golfers booking and paying online on the club's own BookOn page. Sign-in: the email now has a 6-digit code as well as the link (5 tries, 15 minutes); anyone can add a passkey (Face ID, fingerprint or a phone's screen lock) and sign in with it; the club team and the admin sign in again after 12 hours; refunds, cancelling paid bookings and changing payment or online booking settings ask the person to confirm it's them (passkey or emailed code) if they haven't in the last 15 minutes. My account has name and mobile, passkeys, signed-in devices, "Sign out everywhere" and a Tee times tab. No passwords and no SMS. Clubs: the owner turns online booking on (payments set up first), sets free cancellation (0 to 72 hours, 24 to start) and whether the club gets an email per booking. Golfers go to `/book/<club>` (not in the directory yet: the club links to it), pick course, day (up to each course's days ahead), players (1 to 4) and holes, then a time with its prices; each player is adult or a concession the club prices (senior, junior and so on, offered when cheaper than adult); times with no price say "Call the club to book". They pay by Stripe Checkout straight into the club's Stripe account with no BookOn fee; the spots are held for 30 minutes while they pay, and the booking goes on the sheet once paid. A payment that lands after the hold has gone is refunded automatically if the time has filled. The golfer gets an email with a calendar file and a manage link, and can cancel for a full refund until the free cancellation time; after that they contact the club. The day sheet shows "Paid online" with the amount and any refunds, "Being paid for online" for holds, and "Paid at the counter" ticks; a paid booking has separate "Cancel and refund" and "Cancel, no refund" actions and part refunds with a reason. Reports have online bookings and takings by day with a CSV, and the admin has an Online bookings page. Golfer booking pages are plain links (docs/m31-review.md).

**Owner's change, 20 December 2026 (Milestone 32):** members (member accounts, categories, booking windows, the members list) move to the club websites phase: members will sign in on their club's own website. For now the work is on the directory. Milestone 32 is three things. (1) **Split payments** for BookOn bookings: the booker pays in full, their share or a custom amount with a card, Apple Pay or Google Pay, and that card is saved on the club's Stripe account for the booking. The booking is reserved on the sheet and confirmed once fully paid. Partners pay by email link, a shared link or My account. Whatever is still owing at the club's free cancellation time is charged to the booker's card; if that charge fails the booker has 12 hours to pay, then the booking is cancelled and the partners refunded. The card is removed once the booking is paid or cancelled. Bookings made inside the deadline are paid in full. The aim is easy group payment without rounds booked and not paid for. (2) **Every Perth course** in the directory, with links to the club's own website, so the site is full even where BookOn has no permission to show times. Members' clubs are listed with a "Members' club, contact the club" note. (3) **Two admin switches on each course:** permission to read its tee times (on for the courses read today, off for new ones; it never overrides `PAUSED_PLATFORMS` or the approved platforms), and booking available through BookOn (the club runs on BookOn's tee sheet, so its times come from there).

**Milestone 32 as built, 20 December 2026:** (1) Split payments on the club's BookOn page: a group of 2 or more booking at least 2 hours before the club's free cancellation time picks pay in full, pay my share or a custom amount ($1 up to the total), and can enter partners' emails. The text above Pay reads "If your playing partners haven't paid by <time>, we'll charge the rest ($X) to this card." The booker's card is saved for that booking; as built it is saved on BookOn's platform Stripe account (where Checkout runs), and the later charge still goes straight to the club's account with no BookOn fee. The booking is reserved on the sheet ("Reserved · $X paid, $Y owing") and confirmed once fully paid. Partners pay shares, the rest or a custom amount at `/pay/<token>` (shared by the phone's share sheet or email, and listed in My account); anything over the total is refunded straight away. The worker sends a reminder a day before, charges what's owing at the deadline, and if the card is declined gives the booker 12 hours before cancelling and refunding everyone; the club is emailed at each step. The card is removed once paid or cancelled. The club can tick "Paid at the counter for the rest"; refunds take from the newest payments first; takings count each payment on its day. Payments are rows in `tee_payments`. (2) 26 more Perth and Peel courses from Golf WA's club directory, linked to their own websites; 13 members' clubs say "Members' club, contact the club". (3) Admin switches for reading tee times and BookOn booking, a members' club tick and an Add a course page (docs/m32-review.md).

### Plan from Milestone 30

Each milestone is planned in detail and approved by the owner before it's built, as always. Order agreed on 17 December 2026:

- **Booking system core (Milestones 30 to 32, roughly).** A club's own tee sheet in BookOn: courses and layouts, tee sheet templates (start and finish times, intervals, crossovers, 9 and 18 holes), blocks (competitions, maintenance, members only), and rates (visitor, member, twilight, weekend and WA holiday prices, using the WA calendar kept from Milestone 19). Golfers book and pay through the club's own Stripe account; cancellations and refunds follow the club's rules. Staff get a day sheet (who's playing, check-in, move or cancel a booking, walk-ins). Members come later in the core: member accounts, member booking rules and windows, and linking club events and match play to the tee sheet.
- **Club websites.** Each BookOn club gets its own site on its own domain (home, course, membership, functions, news, contact), with the booking system built in. The club edits its own content; designs come from a small set of templates the owner styles.
- **Marketplace.** BookOn clubs' times show live on bookon.au and are booked and paid there, with BookOn's 5% commission taken as a Stripe application fee. Club settings for which times are offered to the directory, commission reports and payouts.
- **Pilot.** One club runs on BookOn alongside its current system, then on its own: member import, staff training, and fixes from real use.
- **Launch.** Hardening, the launch checklist (`docs/launch-checklist.md`), and telling golfers and clubs.

## 12. Phase 2 preview (do not build yet)

Payments for tee times at clubs on other platforms, official partner API adapters that can book and cancel, support for a booking history and refunds, more cities, and native apps. Keep the adapter interface flexible enough that a `book()` and `cancel()` method can be added later.

**Split payments (owner's idea, 24 October 2026):** paying for a four-ball gets expensive, so the golfer who books should be able to split the cost with their playing partners, or charge it to partners' BookOn accounts. Each partner gets a link (or a request in their account) to pay their share, and the booking is only fully paid once everyone has. This needs tee time payments through BookOn first. The same idea could come earlier for things BookOn already takes payment for (event entries and group sessions), if the owner wants it before Phase 2.

## 13. Decisions the owner still needs to make

- ~~Product name~~ (decided: BookOn), ~~domain~~ (bookon.au) and brand.
- Pricing for clubs: the setup fee and any monthly fee. (Decided 19 December 2026: 5% commission on bookings made on bookon.au; no BookOn fee on bookings through the club's own website.)
- Which club to pilot the booking system with, and when.
- Whether clubs on the BookOn booking system must also be listed in the directory, and which of their times they can keep off it.
- What to do with MiClub courses if MiClub never agrees to integration (keep linking to their booking pages, or drop them).
- Budget for hosting, email sending and marketing.

## 14. Kick-off prompt to paste into Claude Code

> Read SPEC.md fully. Do not write code yet. First, write a short plan for Milestone 0 and list any questions or risks you see in the spec. In particular, tell me anything that looks wrong, missing or too ambitious. When I approve the plan, carry out Milestone 0 only, then stop and summarise what you found and what you recommend for Milestone 1.
