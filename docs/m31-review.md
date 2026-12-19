# Milestone 31 review: safer sign-in, and golfers book and pay online

19 December 2026.

Golfers can now book and pay for a tee time on the club's own BookOn page. The money goes straight to the club's Stripe account, with no BookOn fee. The club sees paid bookings on its day sheet, can refund and cancel, and gets a takings report. Because club pages now handle money, sign-in got stronger too: email codes, passkeys, shorter club sessions, and a "confirm it's you" step before anything to do with money.

Your fee decision (19 December) is in SPEC section 2 and the launch checklist: 5% commission on bookings made on bookon.au (the marketplace milestone, later), and no BookOn fee on bookings through the club's own page or website.

## What was done

### 0. The navigation hang

- **Cause:** in the production build, Next.js 15.5 sometimes stalls when it reads a page's data in many small pieces as it streams in.
- **Fix:** a small script in the page head (`apps/web/src/lib/whole-page-data.ts`) has the browser read each page's data in full before Next.js uses it.
  - Before: 5 stuck in 6 tries.
  - After: 0 stuck in 46 tries (40 on a loop through the club pages, 6 on the worst case).
- The comment in that file says to remove it once a Next.js upgrade passes the same check.
- **A second, separate problem turned up in the walkthrough:**
  - If a second link is tapped while the first page is still loading, the address changes but the old page stays on screen.
  - It happens with or without the fix above, so it's Next.js itself.
  - The golfer booking pages (`/book/...`) now use plain links (full page loads), the same as the day sheet in Milestone 30. Clicked quickly, they always land.
  - It's in the open issues for the rest of the site.

### 1. Sign-in and accounts

- **Email codes.** The sign-in email has a 6-digit code as well as the link. That helps when the email is opened on another device, like a laptop sign-in with the email on a phone.
  - The subject starts with the code, e.g. "159 676 is your BookOn sign-in code", so it shows in the notification.
  - Codes last 15 minutes. After 5 wrong tries, every code for that email stops working.
  - The same email-rate limits as before apply.
- **Passkeys** (Face ID, fingerprint or the phone's screen lock) for anyone:
  - add one in My account, Settings
  - "Sign in with a passkey" on the sign-in page
  - up to 10 per account, each can be removed
  - BookOn keeps only a public key, never a fingerprint or face
  - club owners and the admin see a prompt to add one on the club overview and admin home
- **Club team and admin sessions last 12 hours,** then they sign in again (one tap with a passkey). Golfers stay signed in for 90 days as before.
- **"Confirm it's you"** before:
  - refunds
  - cancelling a paid booking
  - changing payment or online booking settings
  - adding a passkey
    It's a passkey, or a code emailed to them, and lasts 15 minutes. Signing in counts as confirming.
- **My account, Settings:**
  - name and mobile
  - passkeys
  - signed-in devices (e.g. "iPhone · Safari"), each with Sign out
  - "Sign out everywhere"
- **My account, Tee times:** the golfer's online bookings, each linking to its manage page.
- No passwords and no SMS, as planned. Guests can book without an account.

### 2. Club settings (Online booking)

- Only the owner can change these.
- Online booking can only be turned on once payments are set up. The page says so until then.
- Free cancellation: 0 to 72 hours before the tee time (24 to start). Changes apply to new bookings.
- "Email the club about each online booking and cancellation" (on to start). It goes to the club's team.
- Once it's on, the page shows the club's booking link to put on its website.

### 3. The booking page, `/book/<club>`

- Not in the directory or search yet. The club links to it.
- **Choosing a time:**
  - course (if the club has more than one), day (up to the course's "days ahead"), players (1 to 4) and holes
  - each time shows its prices and spots left
  - times within 15 minutes of now aren't shown
- **Prices:** each player is adult or a concession from the club's price list (senior, junior and so on).
  - Concessions are only offered when they're cheaper than the adult price.
  - Times with no adult price say "Call the club to book", with the club's number.
- **Details:** each player's name (only the first is required), and the booker's email and mobile.
  - Signed-in golfers have these filled in.
  - The total and the cancellation rule show above the Pay button.
  - A line under the button links to BookOn's terms (booking terms still to be written; see the launch checklist).
- **Paying:**
  - Stripe Checkout, into the club's own Stripe account, with no BookOn fee
  - the server works the price out again; it never trusts the page
  - the spots are held for 30 minutes while the golfer pays, and the booking goes on the sheet once Stripe says it's paid
  - pressing back on the payment page frees the time at once ("No payment was taken, and the time is free again")
- **Late payments:** if a payment lands after the hold has run out, the booking goes back on the sheet when there's room. If the time has filled, the payment is refunded in full and the golfer gets an email saying so.

### 4. After booking

- The golfer's email has:
  - the time, course, players and green fees
  - a calendar file (Apple, Outlook) and a Google Calendar link
  - a manage link (`/booking/<code>`, a long random code)
- **Manage page:** the booking and what was paid.
  - Before the free cancellation time: "Cancel and refund", with a tick to confirm. It's a full refund and emails go to the golfer and the club.
  - After it: "contact the club", with the club's number.

### 5. The day sheet

- Online bookings show "Paid online $78", plus any refunds ("$20 refunded").
- Spots held while someone pays show as "Being paid for online". They count as taken.
- Staff bookings have a **Paid at the counter** tick (with who ticked it and when), and an undo.
- A paid online booking's page has:
  - **Payment:** what was paid, what can still be refunded, and every refund with who gave it, when and why
  - **Refund part of it:** an amount and a reason; it can't be more than what's left
  - **Cancel and refund** (the rest of the money, with an optional reason the golfer sees)
  - **Cancel, no refund** (each has its own tick and its own server action)
- Staff "Cancel booking" refuses paid online bookings, so money can't be left behind by mistake.

### 6. Reports

- **Club Reports, Online bookings:**
  - bookings, players, paid, refunded and takings by Perth day, with totals
  - "Download online bookings (CSV)", one row per booking, with the Stripe payment number
- **Admin, Online bookings:** each club taking online bookings, with its link, bookings, paid and refunded for a date range. BookOn takes no fee on these.

### 7. Database and code

- Migrations:
  - `0025_sign_in_codes_and_passkeys`: codes on sign-in tokens, the device and method on sessions, and new `passkeys` and `passkey_challenges` tables
  - `0026_online_tee_bookings`: online booking settings on clubs, money columns on tee bookings, "held" and "abandoned" statuses, and a `tee_refunds` table
- Money follows the house rule: money moves first, then the booking, and each step only moves a booking from the state it expects.
  - A refund is recorded only if the booking's refunded total is still what the club saw.
  - Two refunds at once can't both go through.
  - Stripe refund calls use idempotency keys, so a retry can't refund twice.
- New code:
  - `packages/core/src/online-booking.ts`: which days and times can be booked online, and the cancel time
  - `packages/db/src/tee-online.ts` and `passkeys.ts`
  - `packages/payments/src/tee-bookings.ts`
  - `packages/email/src/tee-emails.ts`
- The worker tidies expired codes, challenges, old sessions and abandoned holds.
- New dependencies (pinned): `@simplewebauthn/server` 14.1.0 and `@simplewebauthn/browser` 14.0.0, for passkeys.

## Checks

- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` all pass.
- 496 tests:
  - core 80, adapters 86, db 147, email 27, payments 37, web 95, worker 24
  - 14 new payment tests and 15 new sign-in tests
  - payment tests use saved Stripe responses only
- **Browser walkthrough** on the production build with practice payments, from a fresh local database. No page errors:
  1. The owner sets up payments. "Confirm it's you" with an emailed code; a wrong code says so.
  2. The owner turns on online booking.
  3. A guest books 3 players (2 adults and a senior, $110) and pays. The booking, emails and calendar file are right (6:16 am Perth).
  4. Two more bookings are paid, one is left on the payment page (held), and one is abandoned (freed).
  5. The guest cancels the first booking in the free window: a $110 refund and emails to both.
  6. The club refunds $100 on a $78 booking ("You can refund up to $78"), then $20 with a reason, then cancels and refunds the other $58.
  7. The club cancels another with no refund.
  8. A staff booking is ticked "Paid at the counter".
  9. Reports and the CSV show $344 paid, $188 refunded and $156 takings. The admin page matches.
  10. The golfer signs in with a code, adds a passkey, signs out everywhere and signs back in with the passkey.
- Passkey confirming and code confirming were also checked with a virtual authenticator earlier in the milestone.

## Screenshots

- Club setup:
  - [online booking before payments](./m31/m31-online-booking-needs-payments.png)
  - [confirm it's you](./m31/m31-confirm-its-you.png)
  - [practice payment setup](./m31/m31-practice-setup.png)
  - [payments ready](./m31/m31-payments-ready.png)
  - [online booking on](./m31/m31-online-booking-on.png)
- Golfer:
  - [times on a phone](./m31/m31-book-page-phone.png)
  - [times for 3 players](./m31/m31-book-times.png)
  - [details](./m31/m31-book-details.png)
  - [practice payment page](./m31/m31-practice-pay.png)
  - [booked](./m31/m31-booked.png)
  - [left the payment page](./m31/m31-left-payment.png)
  - [cancelled and refunded](./m31/m31-cancelled.png)
- Club:
  - [day sheet with paid and held bookings](./m31/m31-day-sheet.png)
  - [a paid booking](./m31/m31-paid-booking.png)
  - [after a part refund](./m31/m31-part-refund.png)
  - [paid at the counter](./m31/m31-counter-paid.png)
  - [day sheet after the cancels](./m31/m31-day-sheet-after.png)
  - [reports](./m31/m31-reports.png)
  - [admin online bookings](./m31/m31-admin-bookings.png)
- Sign-in:
  - [sign in](./m31/m31-signin.png)
  - [enter the code](./m31/m31-signin-code.png)
  - [account settings with a passkey](./m31/m31-account-settings.png)
  - [account tee times](./m31/m31-account-bookings.png)

## What I was unsure about

- **Stripe part refunds aren't tested against real Stripe.** The tests use saved responses.
  - A part refund sends an amount; a full refund doesn't.
  - There's no BookOn fee to give back on these bookings.
  - It needs one test-mode run on the hosted site before a pilot (in the launch checklist).
- **Concessions only when cheaper.** If a club prices a senior rate the same as, or above, adult, golfers won't see it. That stops a "concession" costing more by mistake. Say if you'd rather show every rate the club sets.
- **Up to 4 players online,** even where the sheet allows 5. Clubs usually take fives by phone.
- **The free cancellation time is fixed when the booking is made.** Changing the setting later doesn't change existing bookings, and the settings page says so.
- **Passkeys belong to bookon.au.** When clubs get their own domains, a passkey made on bookon.au won't work there, so club sites will need their own passkeys or a sign-in that goes through bookon.au. That's for the club websites milestone.
- **The CSV writes mobiles as `'+61400111222`.** The leading apostrophe stops spreadsheets treating a "+" as a formula (the same rule as the other CSVs). Some spreadsheets show the apostrophe.
- **Golfers on the club's own page don't get alerts or newsletter offers.** Their email is used for their booking only.

## Open issues

- **Booking terms and privacy wording** for online booking are needed before a pilot takes real money (launch checklist).
- **A second tap while a page is loading** can leave the old page on screen elsewhere on the site, e.g. club pages (Next.js 15.5). The golfer booking pages and the day sheet use full page loads so they aren't affected. Try Next.js 16 on a branch.
- **The hosted database gets migrations 0025 and 0026** when the worker next starts. They only add columns and tables.
- **Holds are freed** by the checkout expiring, the golfer pressing back, or the worker's tidy-up. The sheet ignores expired holds anyway, so a stopped worker doesn't block times.
- **Members, member rates and member booking** are Milestone 32, as planned.

## How to demo it

1. `pnpm db:dev`, then in another terminal `pnpm db:seed`, then `pnpm dev`. No Stripe keys are needed locally: payments are practice payments.
2. Sign in as the admin, open `/club`, and pick Sample Park Golf Club.
3. **Payments:** set up payments (agree, then "Finish setup (practice)"). Then **Online booking:** tick "Golfers can book and pay online" and save. Both ask you to confirm it's you if you signed in more than 15 minutes ago; the code is in `/dev/outbox`.
4. Open the booking link (`/book/sample-park`) in a private window. Pick a weekday a few days out, 3 players, a time, make one player a senior, fill in your details and pay (practice).
5. Open the manage link from the email in `/dev/outbox`, add it to a calendar, then cancel it.
6. Book another, then on the club's day sheet open it to refund part, cancel and refund, or cancel with no refund. Add a phone booking and tick "Paid at the counter".
7. **Reports** for takings and the CSV. **Admin, Online bookings** for every club.
8. **My account, Settings:** add a passkey, "Sign out everywhere", then "Sign in with a passkey".
