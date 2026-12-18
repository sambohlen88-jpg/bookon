# Milestone 30 review: the club's own tee sheet

18 December 2026.

This is the first part of the BookOn booking system: a club runs its own tee sheet in the browser, in the club area. Staff take phone bookings and walk-ins, check groups in, move and cancel bookings, block times and print the start sheet. Golfers can't book online yet (Milestone 31), and no money changes hands here.

## What was done

### 1. Tee sheet setup (Tee sheet, Setup)

- For each course:
  - the gap between tee times (5 to 20 minutes)
  - players per tee time (1 to 5, 4 to start)
  - how many days ahead golfers will be able to book (1 to 60, for Milestone 31)
  - minutes to the turn for crossovers (90 to 180)
- For each day of the week:
  - open or closed
  - the 1st tee's first and last times, and whether they're 9 or 18, 18 only or 9 only
  - optionally the 10th tee as well, for two-tee starts
- Only the club's owner (or the admin) can save the setup. Staff see it read-only.
- A course without a setup shows suggested times (8 minutes, 06:00 to 17:00 every day) to start from.
- Changing the setup never moves or drops a booking. A booking that no longer matches a tee time shows under **Not on the sheet**, to move or cancel.

### 2. Blocks (Tee sheet, Blocks)

- What a block is for: Competition, Course maintenance, Members only, Closed or Blocked.
- Each block can have:
  - a note (it shows on the sheet)
  - a date or a run of up to 31 days
  - the whole day, or from and to times
  - both tees or one tee
- Nobody can book a blocked time. Bookings already there stay put.
- Upcoming blocks are listed with a Remove button.

### 3. Prices on the sheet

- Each tee time shows the adult green fee, for 18 and 9 holes, taken from the club's existing price list (Prices).
- The most specific line wins: WA public holiday, then weekend (or picked days), then WA school holidays, then midweek, then any day. A line with times (twilight) beats one without, and a seasonal line beats an all-year one.
- The price list has a new **WA school holidays** day choice.
- Example from the sample club: Saturday 26 December is Boxing Day, so it shows the public holiday price.

### 4. The day sheet (Tee sheet, Day sheet)

- **Getting around:** previous day, today and next day, a date picker, and a course picker for clubs with more than one course.
- **Totals:** groups booked, players, checked in, spots left.
- **Each tee time shows:**
  - its groups (name, players, holes and the others in the group)
  - any crossover groups coming through from the other tee
  - any block
  - spots left and the price
  - a **Book** link
- **Crossovers:** on two-tee days, an 18-hole group also takes its spots at the turn on the other tee. A booking is refused if there's no room there, for example: "No room at the crossover: 08:10 on the 10th tee has 1 spot left."
- **Add a booking (phone or walk-in):** holes, players, name, others in the group, phone, email and notes.
  - Every booking is checked inside a database transaction that locks the course's sheet, so two people at the counter can't take the last spot at the same time.
  - Problems show above the form, and what was typed stays put.
- **Booking page:** the details, plus:
  - check in, and undo check-in (two separate actions)
  - change or move: date, time, tee, holes, players or details (a move only goes ahead if the new time has room)
  - cancel, with a tick to confirm
  - check-in is also on the sheet itself for today's groups
- **Print start sheet:** a clean list of every time with names, group sizes and notes. The menus and buttons are left off.
- **Limits:** staff can book up to a year ahead, never a day that's passed.
- **Change log:** every change is recorded, with who made it.

### 5. Database and code

- Migration `0024_tee_sheet` adds:
  - `tee_sheets` (settings for each course)
  - `tee_blocks`
  - `tee_bookings` (status booked or cancelled; source staff, or online for Milestone 31)
  - the `school_holiday` rate day
- The sheet's rules are plain functions in `packages/core/src/tee-sheet.ts`: tee times, crossovers, blocks, what's free, why a booking can't go, and green fees. Queries and transactions are in `packages/db/src/tee-sheet.ts`.
- Pages are under `apps/web/src/app/club/[clubId]/tee-sheet/`. Every page and action checks club access itself, and every action also checks the course or booking belongs to that club.
- **Sample club:** a made-up **Sample Park Golf Club** is added on local databases only, by `pnpm db:seed`. It has:
  - two tees at weekends (10th tee 06:00 to 08:30, 18 holes)
  - five prices, including twilight and a public holiday price
  - a maintenance block tomorrow from 11:00 to 12:30
  - four bookings today and tomorrow

## Checks

- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` all pass.
- Tests: 460 (19 new):
  - 8 for the sheet rules (core): tee times, two-tee days, crossovers, blocks, full times, settings checks and prices
  - 7 for the database: setup, blocks, adding, moving, cancelling, check-in, the sample club
  - 4 for reading the forms (web)
- **Browser walkthrough** on a local database, signed in as a made-up owner of the sample club:
  - view today and the two-tee Saturday
  - book 3 players at 06:00
  - see only 1 spot left
  - check in
  - try moving to a time that isn't on the sheet (refused, with the typed values kept)
  - move to 07:04
  - try to cancel without the tick, then cancel
  - block 07:00 to 08:30 for the Saturday Medal
  - print
  - try a setup with Monday's first time after its last time (refused)
  - check the phone layout (no sideways scrolling)
- Moving into and around the tee sheet worked 32 times out of 32, with no page errors.

## Screenshots

- Desktop:
  - [overview with the tee sheet link](./m30/m30-overview.png)
  - [today's sheet](./m30/m30-day-sheet-today.png)
  - [a two-tee Saturday](./m30/m30-day-sheet-two-tees.png)
  - [add a booking](./m30/m30-add-booking.png)
  - [booking added](./m30/m30-booked.png)
  - [a move that can't go](./m30/m30-move-problem.png)
  - [the booking after moving](./m30/m30-booking.png)
  - [blocks](./m30/m30-blocks.png)
  - [the sheet with a competition block](./m30/m30-day-sheet-blocked.png)
  - [the printed start sheet](./m30/m30-start-sheet-print.png)
  - [setup](./m30/m30-setup.png)
  - [a setup problem](./m30/m30-setup-problem.png)
- Phone:
  - [the day sheet](./m30/m30-day-sheet-phone.png)

## What I was unsure about

- **Full page loads into the day sheet.** In the production build, moving to a busy day sheet with Next.js's in-app navigation (a link, or a form's redirect) never finished. The page arrived in about 100 ms but never showed.
  - It happened every time, while a full page load of the same address always worked.
  - What I tried, none of which fixed it: switching off link prefetching, the newest Next.js 15.5 release, and ASCII-only text.
  - What I could see: it depends on how the response is split as it streams. The same response delivered in one piece worked, and switching off compression mostly stopped it. React's own parser handled every split I fed it outside the browser.
  - **What I did:** every link into the day sheet (the club menu, the overview button, the tabs, the day buttons, "Back to the sheet") is a plain link. Forms that save then load the next page in full. Check-in on the sheet reloads it at the same row.
  - The cost is a full page load (about a tenth of a second locally), which also means staff always see the latest bookings.
- **Older club pages have a milder version of the same problem.** Leaving the Team page for Prices hung 2 times in 12. Leaving the day sheet through the club menu hung 1 time in 8. That's older than this milestone and I haven't changed it. It's in the open issues.
- **Owner-only setup.** Staff can run the sheet and add blocks, but only the owner can change opening times, gaps and group sizes. Say if staff should be able to too.
- **Crossovers** only apply to 18-hole groups, and only when the other tee is running at the turn. On a one-tee day, an 18-hole group just carries on, as at most public courses.
- **Prices shown are adult green fees.** Member, concession and cart prices come with member booking and online payment.
- **Phone numbers** are saved in one standard form and shown the Australian way (0400 111 222).

## Open issues

- **In-app navigation sometimes hangs in the production build** (see above). It needs a closer look before golfers book online in Milestone 31. Next steps:
  - check whether it happens on Render too, not only locally
  - try Next.js 16 on a branch
- **The hosted database gets migration `0024_tee_sheet`** when the worker next starts. It only adds tables and the new price day.
- **No club uses the tee sheet yet.** The sample club is local only. The pilot club (SPEC section 13) is still to choose.
- **The privacy policy** doesn't yet cover golfers' names, phones and emails that clubs keep in the tee sheet. It needs a section before the pilot (now in the launch checklist).
- **Milestone 31 (online booking and payment)** is next and waits for your approval.

## How to demo it

1. `pnpm db:dev`, then in another terminal `pnpm db:seed` (adds the sample club), then `pnpm dev`.
2. Sign in as the admin (the email in `BOOKON_ADMIN_EMAIL`), open `/club`, and pick Sample Park Golf Club. Or add yourself to its team in Admin, Clubs.
3. Tee sheet, Day sheet: today's bookings from 13:00. Press **Next day** for tomorrow's maintenance block, or go to a Saturday for two tees.
4. Press **Book** on a free time, add a group, and see it on the sheet. Open it to check in, move or cancel.
5. Blocks: block a morning for a competition, then try to book in it.
6. Setup: turn on the 10th tee for a weekday and save; that day's sheet now has both tees.
7. **Print start sheet** on the day sheet.
