# BookOn

Find a tee time at Perth public golf courses, then book with the club. See [`SPEC.md`](./SPEC.md) for the full product spec.

**Status:** Milestone 8 done (admin area and club logins), covering 26 WA courses. See [`docs/m8-review.md`](./docs/m8-review.md) and [`docs/courses.md`](./docs/courses.md).

## Layout

```
apps/web          Next.js site (App Router, Tailwind)
apps/worker       Background jobs: availability checks and alert matching
packages/adapters MiClub and Quick18 readers, polite HTTP client
packages/core     Shared types, adapter interface, Perth time helpers
packages/db       Drizzle schema, migrations, seed data, queries
packages/email    Email and push: templates, the development outbox, Postmark and Web Push
docs/             Research and milestone write-ups
```

## Getting started

Needs Node 22.21 or later and pnpm 10 (`corepack enable` sets up pnpm). No Postgres install is needed: local development uses PGlite, served on port 5433 so the website and worker can share it.

```sh
pnpm install
pnpm db:dev                                # 1st terminal: local database, keep it running
pnpm db:seed                               # once: tables and courses
pnpm dev:worker                            # 2nd terminal: checks every club every 30 minutes, keep it running
pnpm dev                                   # 3rd terminal: website on http://localhost:3000
pnpm alerts                                # send alert emails from stored times, without polling
pnpm stats                                 # searches, impressions and clicks per course
pnpm clubs                                 # club listings waiting for review (or use /admin)
pnpm courses:locate                        # find course locations on OpenStreetMap (then -- --save)
pnpm weather                               # refresh course forecasts now (the worker also does this)
```

### On Windows (PowerShell)

Install Node.js 22 LTS and Git once (or download them from nodejs.org and git-scm.com):

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Close and reopen PowerShell, then:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned   # once: lets PowerShell run npm and pnpm
npm install -g pnpm@10                                # once
git clone https://github.com/sambohlen88-jpg/bookon.git
cd bookon
pnpm install
Add-Content apps\web\.env.local "BOOKON_ADMIN_EMAIL=you@example.com"    # once, your email
```

Then run each of these in its own PowerShell window, from the `bookon` folder, as above: `pnpm db:dev`, then `pnpm db:seed` (once), then `pnpm dev:worker` and `pnpm dev`. Windows PowerShell 5 doesn't understand `&&`, so run commands one at a time. If Windows Firewall asks about Node.js, allow it on private networks.

Search only shows times checked in the last 90 minutes, so they're never out of date. If the worker isn't running, the site says it can't show times. `pnpm --filter @bookon/worker poll` checks every club once, if you don't want to leave the worker running.

**Admin area:** add your email to `apps/web/.env.local` as `BOOKON_ADMIN_EMAIL=you@example.com`, restart `pnpm dev`, sign in, and open http://localhost:3000/admin. BookOn has one admin: if more than one address is set, admin stays off until it's fixed.

**Payments:** with no Stripe keys, a local database uses practice payments: entering a club event or match play goes through a stand-in checkout page and no money moves. To try real Stripe test mode, see `docs/m15-review.md` (written for lessons, which were removed in Milestone 29; the Stripe steps are the same for clubs).

**Private test mode:** set `BOOKON_SITE_PASSWORD` on a hosted site and every page asks for that password (any user name), with search engines told to keep out. Remove it at launch.

After `git pull`, `pnpm dev` and `pnpm dev:worker` both bring the local database up to date before starting, so new pages never ask for a table it doesn't have yet.

Locally, emails (sign-in links and alerts) are not sent. Open http://localhost:3000/dev/outbox to read them.

Checks (the same ones CI runs):

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Configuration

Copy `.env.example` to `apps/web/.env.local` or `apps/worker/.env` and fill in values. Never commit secrets.

## Ground rules

- All times shown to users are Perth time (AWST, UTC+8, no daylight saving). Store UTC.
- Only approved platforms are read, politely. See [`docs/platforms.md`](./docs/platforms.md).
