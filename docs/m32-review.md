# Milestone 32 review: split payments, every Perth course, and course switches

20 December 2026.

Three things, as you approved:

- **Split payments.** On a club's BookOn page, the booker pays in full, their share or a custom amount. Their card is saved for that booking. Partners pay with a link. Anything still owing at the club's free cancellation time goes on the booker's card.
- **Every Perth course** (metro and Peel) is in the directory, with a link to the club's own website. Members' clubs say so.
- **Two admin switches** on each course: permission to read its tee times, and booking available through BookOn.

Not in this milestone, as agreed: the 5% commission, split payments for events, SMS and members.

## What was done

### A. Split payments

**Booking (the booker)**

- A group of 2 or more booking at least 2 hours before the club's free cancellation time sees "How you'll pay":
  - **Pay in full**
  - **Pay my share** (their own green fee)
  - **Pay a custom amount** ($1 up to the total)
- Bookings inside that time, and single players, pay in full as before.
- They can type their partners' emails (optional). BookOn emails each one a link to pay.
- Above the Pay button: "If your playing partners haven't paid by Tue 22 Dec, 6:24 am, we'll charge the rest ($110) to this card." The small print says paying means agreeing to that later charge.
- The booker always pays something by card, Apple Pay or Google Pay. Stripe saves the card for this booking (`setup_future_usage: off_session`), and the same sentence is shown on Stripe's page.
- The booking is **Reserved** on the sheet straight away, and **Confirmed** once fully paid.

**Partners**

- The booking page and the email have a share link (`/pay/<token>`). "Send the link to your group" opens the phone's share sheet (Messages, WhatsApp and so on), or copies the link on a computer. No SMS from BookOn.
- The partner page shows what's paid and what's left. A partner can pay:
  - one or more shares (adult, senior and so on, from the booking's prices)
  - the rest
  - a custom amount
- Asking for more than is left is refused before the card step ("There's only $71 left to pay"). If two people pay at once and it ends up over, the extra is refunded straight away.
- Signed-in golfers see "Your share to pay" in My account for bookings their email was invited to.
- The booker can "Pay more yourself" with the same link.

**The deadline (the club's free cancellation time)**

- **A day before:** a reminder to the booker and to invited partners who haven't paid.
- **At the deadline:** the worker charges what's left to the booker's card (off-session, no golfer there). The booking is confirmed and everyone gets a "Confirmed" email.
- **If the card is declined:**
  - the booker gets "Action needed" and has 12 hours to pay with the link
  - the club gets "Card declined: $X owing", and the sheet says "card declined"
- **Still not paid after 12 hours:** the booking is cancelled, everyone who paid is refunded, and the club is told ("Cancelled, not paid").
- The saved card is removed from Stripe once the booking is fully paid or cancelled.
- The booker can cancel before the deadline: everyone who paid is refunded and the partners are emailed.

**The club**

- The day sheet shows "Reserved · $78 paid, $71 owing" (plus "card declined" when it was).
- The booking page lists each payment (who, how much, which day), what's owing, and a "Paid at the counter for the rest ($71)" button. That confirms the booking and removes the card.
- Refunds (part, cancel and refund) take from the newest payments first, across as many as needed.
- Reports count each payment on the day it was paid.

### B. Every Perth course

- 26 courses added, from Golf WA's club directory (`packages/db/src/directory-courses.ts`). Each links to the club's website, with "Check times on the club's website".
- **Members' clubs** (13) show "Members' club, contact the club" in the directory and search, and on the course page: "X is a members' club. Contact the club to ask about playing as a guest." The button there is "Contact the club".
- The Springs and Lake Claremont are now switched on (Lake Claremont still links to its booking page).
- Search lists them under "Book with the club" for their area.
- There are now 59 courses on the site (54 golf courses and 5 driving ranges and simulators), up from 31.

**The list for you to check before it goes live:**

| Course                           | Suburb          | Holes | Members' club | Website                           | Notes                                                    |
| -------------------------------- | --------------- | ----- | ------------- | --------------------------------- | -------------------------------------------------------- |
| Mount Lawley Golf Club           | Inglewood       | 18    | Yes           | mlgc.org                          |                                                          |
| Royal Perth Golf Club            | South Perth     | 18    | Yes           | rpgc.com.au                       |                                                          |
| Western Australian Golf Club     | Yokine          | 18    | Yes           | wagolfclub.com.au                 |                                                          |
| Embleton Golf Course             | Embleton        | 9     |               | bayswater.wa.gov.au               | City of Bayswater course; the link is the council's site |
| Nedlands Golf Club               | Nedlands        | 9     | Yes           | nedlandsgolfclub.com.au           |                                                          |
| Cottesloe Golf Club              | Swanbourne      | 18    | Yes           | cottesloegc.com                   |                                                          |
| Altone Park Golf Course          | Beechboro       | 9     |               | altoneparkgolfcourse.com.au       |                                                          |
| Mosman Park Golf Club            | Mosman Park     | 9     | Yes           | mosmanparkgolfclub.com.au         |                                                          |
| Lake Karrinyup Country Club      | Karrinyup       | 18    | Yes           | lkcc.com.au                       |                                                          |
| Sea View Golf Club               | Cottesloe       | 9     |               | seaviewgolfclub.com.au            | Members' club that takes public bookings                 |
| Melville Glades Golf Club        | Leeming         | 18    | Yes           | melvilleglades.com                |                                                          |
| Royal Fremantle Golf Club        | Fremantle       | 18    | Yes           | royalfremantlegc.com.au           |                                                          |
| Hillview Public Golf Course      | High Wycombe    | 27    |               | hillviewgolfcourse.com.au         | Three nines                                              |
| Gosnells Golf Club               | Canning Vale    | 18    | Yes           | gosnellsgc.com.au                 |                                                          |
| Lakelands Country Club           | Gnangara        | 18    | Yes           | lakelandscc.com.au                |                                                          |
| The Vines Golf & Country Club    | The Vines       | 36    |               | vines.com.au                      | **Hole count not confirmed** (two 18s)                   |
| Carramar Golf Club               | Carramar        | 18    |               | carramargolf.com.au               |                                                          |
| Mundaring Golf Club              | Mundaring       | 18    |               | mundaringsportingclub.com.au      | Part of Mundaring Sporting Club                          |
| Araluen Country Club             | Roleystone      | 18    | Yes           | araluengolfclub.com.au            |                                                          |
| Wanneroo Golf Club               | Neerabup        | 18    | Yes           | wgc.net.au                        | **Hole count not confirmed**                             |
| Marri Park Golf Course           | Casuarina       | 18    |               | marriparktavernandgolfcourse.club | **Hole count not confirmed**                             |
| Rottnest Island Golf Club        | Rottnest Island | 9     |               | rottnestgolf.org                  |                                                          |
| Chequers Golf Club               | Bullsbrook      | 18    |               | chequersgolf.com                  | Members' club that takes public bookings                 |
| Serpentine & Districts Golf Club | Serpentine      | 18    |               | serpentinegolfclub.org            |                                                          |
| El Caballo Golf Club             | Wooroloo        | 18    |               | elcaballogolfcourse.com.au        |                                                          |
| Mandurah Country Club            | Halls Head      | 18    |               | mandcountryclub.com.au            | Members' club that takes public bookings                 |

Left out: Pickering Brook (no website found) and Wheatbelt towns (outside metro and Peel). Course pictures are drawn, as before; nothing was copied from club websites.

### C. Admin course switches

On each course in Admin, Courses:

- **Permission to read their tee times.** On for the courses read before this milestone (Hamersley and the Your Golf Booking venues), off for every new one. Without it the worker skips the course and the site shows the club link only. It never overrides `PAUSED_PLATFORMS`: a MiClub course can be given permission for when MiClub agrees, but the worker still won't read it while it's paused. The switch says why when it can't be turned on (for example "Pick the club's booking system first" for a course that's only a website link).
- **Booking available through BookOn.** For clubs on BookOn's tee sheet. The course's times then come from BookOn itself, not from reading another site, and Book goes to the club's BookOn page. It needs a golf course whose club has online booking on and a tee sheet set up; the switch says which is missing.
- **Members' club** tick box, and an **Add a course** page for directory-only courses.
- Each switch has its own server action and checks admin access.

### D. Database and code

- `packages/core/src/split-pay.ts`: the rules (who can split, share and custom amounts, the card wording).
- `packages/db/src/tee-payments.ts`: a `tee_payments` table, one row per payment (booker, partner or the card charge), with what was applied to the booking and what was refunded. Each step only moves a booking from the state it expects.
- `packages/payments/src/tee-bookings.ts`: checkout, partner payments, the deadline (`settleSplitTeeBookings`, run by the worker after the tidy-up) and refunds across payments.
- Stripe: a saved-card charge (`off_session`, `confirm`), removing a card, and new saved responses for the tests. Practice payments have a second button, "Pay with a card that's declined later (practice)", to try the decline path.
- Migrations: `0027_course_switches` and `0028_split_payments`. 0028 also copies each existing paid booking into a payment row, so old bookings and refunds still add up. Checked on a copy of the Milestone 31 walkthrough data: 3 payments, every total matched, 3 of 3 refunds linked.
- `robots.ts` keeps `/booking/` and `/pay/` out of search engines.

## Checks

- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` all pass.
- 525 tests (up from 496): core 87, adapters 86, db 152, email 27, payments 53, web 95, worker 25.
  - 12 new split payment tests: share, custom and full; inside the deadline; partners paying to confirmed; overpaying refunded; reminders and the card charge; decline, 12 hours, cancel; paying after a decline; the booker cancelling; paid at the counter; part refunds newest first; takings by day.
  - Stripe tests use saved responses only.
- **Browser walkthrough** on the production build, phone size, practice payments, fresh local data. No page errors:
  1. Directory: 13 members' club notes, Royal Perth's members' club page, Altone Park's "own website" page, search showing "Book with the club".
  2. Admin: 61 courses (59 on), Hamersley's switches, Royal Perth's switches with the reason, Add a course.
  3. Robin books 4 players ($149) for Wed 23 Dec, pays their $39 share and invites Kim and Lou. The note says $110 goes on the card by Tue 22 Dec, 6:24 am. Reserved, with the share link.
  4. Kim opens the link in another browser and pays a $39 share. Lou trying $500 is told "There's only $71 left to pay".
  5. Sam books 4 for Thu 24 Dec, pays a custom $20 with the "declined later" practice card.
  6. Club: the sheet shows "Reserved · $78 paid, $71 owing", and the booking page the payments, owing and the counter button.
  7. Deadline run at set times: reminders to Robin, Lou and Sam (not Kim, who'd paid); Robin's $71 charged and Confirmed; Sam's card declined, "Action needed" to Sam, "Card declined" to the club, the sheet says "card declined"; 12 hours later Sam's booking cancelled, $20 refunded, "Cancelled, not paid" to the club.
- **The walkthrough found a bug:** the reminder query passed a date in a way the hosted database driver rejects (the tests' local database accepts it). Fixed (`splitRemindersDue`) and rerun.

## Screenshots

- Directory and admin:
  - [directory with members' clubs](./m32/m32-directory-members-club.png)
  - [a members' club page](./m32/m32-course-members-club.png)
  - [a course listed with its website](./m32/m32-course-listing.png)
  - [search: book with the club](./m32/m32-search-book-with-club.png)
  - [admin courses](./m32/m32-admin-courses.png)
  - [Hamersley's switches](./m32/m32-admin-switches-hamersley.png)
  - [a listing's switches](./m32/m32-admin-switches-listing.png)
  - [add a course](./m32/m32-admin-add-course.png)
- Golfer:
  - [how you'll pay](./m32/m32-pay-choices.png)
  - [the card note above Pay](./m32/m32-card-note.png)
  - [practice checkout](./m32/m32-practice-checkout.png) and [with the declined-later card](./m32/m32-practice-checkout-declined.png)
  - [reserved, with the share link](./m32/m32-reserved.png)
  - [the partner page](./m32/m32-partner-page.png) and [after paying](./m32/m32-partner-paid.png)
  - [card declined](./m32/m32-golfer-card-declined.png)
  - [confirmed after the card charge](./m32/m32-confirmed.png)
- Club:
  - [day sheet with a reserved booking](./m32/m32-club-sheet-reserved.png)
  - [a split booking](./m32/m32-club-booking-split.png)
  - [day sheet with a declined card](./m32/m32-club-sheet-declined.png)
  - [a booking with a declined card](./m32/m32-club-booking-declined.png)

## What I was unsure about

- **Where the card is saved.** The plan said the club's Stripe account. As built, the card is saved on BookOn's own Stripe account, because that's where Stripe Checkout runs for destination charges. The money from the later charge still goes straight to the club (the same `transfer_data` as every booking), and BookOn takes nothing. Saving it on the club's account would mean moving all checkouts to "direct charges" on the club's account. Worth asking Stripe in the test-mode run; easy to change later.
- **The deadline charge can be up to 30 minutes late.** The worker checks every poll (30 minutes). Reminders and the 12-hour cancel have the same slack.
- **The mandate wording** ("If your playing partners haven't paid by …, we'll charge the rest ($X) to this card.") needs the lawyer's review before real money (launch checklist).
- **Hole counts** for The Vines, Wanneroo and Marri Park aren't confirmed.
- **The Springs:** its note flags a possible duplicate with Armadale Public Golf Club at 629 Forrest Rd. Check whether they're the same course.
- **Members' clubs** come from my reading of each club's site and Golf WA. Sea View, Chequers and Mandurah are members' clubs that take public bookings, so they aren't marked.
- **Raw dates in queries.** The bug above wasn't caught by tests, because the tests' local database is more forgiving than the hosted one. Every other query in the milestone uses Drizzle's typed comparisons, which the driver handles.

## Open issues

- The **online bookings CSV** is still one row per booking. Takings in Reports count each payment on its day, so a split booking's money can land on several days.
- "Paid at the counter for the rest" was checked in the tests, not clicked in the walkthrough (the walkthrough booking was paid by card at the deadline).
- **Hosted database:** migrations `0027` and `0028` run when the worker next starts. Then, after you've checked the course list, run `pnpm db:seed` against the hosted database to add the 26 courses.
- Split payments for events and match play, the 5% commission and members are later milestones.

## How to demo it

1. `pnpm db:dev`, then in another terminal `pnpm db:seed`, then `pnpm dev`.
2. Sign in as the admin. Set up practice payments and online booking for Sample Park Golf Club, as in Milestone 31 (free cancellation 24 hours).
3. Open `/book/sample-park` in a private window. Pick a day at least 2 days out, 4 players, a time. Choose "Pay my share", add a partner email, and pay (practice).
4. Copy the share link from the booking page into another private window and pay a share.
5. On the club's day sheet, open the booking: payments, owing and "Paid at the counter for the rest".
6. Book another with a custom amount and "Pay with a card that's declined later (practice)". The worker (`pnpm --filter @bookon/worker start`) sends the reminder a day before the club's free cancellation time and tries the card at that time.
7. **Admin, Courses:** open Hamersley and a new course to see the switches, and Add a course.
8. **Courses** and search for the members' club notes and club links.
