# Project status

Updated 2026-12-25, evening (board #746, PLAN-27: the pilot bar, see "Board #746"), after 2026-12-25, night (board #708: terms acceptance, the studio contact, the whole-studio export, see "Board #708"), after 2026-12-10, day (board #686, DAY-PLAN-25: the load test, #560 on dev, the layout shifts and their guard, the fonts served with the apps, see "Board #686"), after board #667 (2026-12-09 evening, NIGHT-PLAN-24 run as an evening board: 0043 and 0044, SR-19 and SR-28, the weekly scan green, the pilot rehearsal and the after numbers, see "Board #667"), after board #651 (2026-12-08, DAY-PLAN-23: Kris back, the workflow fixes #558, #559 and #567, #631, #97 option B and F8 option A, see "Kris back: board #651"), after board #627 (2026-11-07, DAY-PLAN-22: Dependabot, #626, #628 and the papers around Kris's decisions, see "The day after the sprint"), after board #612 (2026-11-06, DAY-PLAN-21: the queue of #584 landed, see "The pilot sprint landed"), after board #553 (2026-11-01, DAY-PLAN-19: the #537 queue landed, the security review of main (#541)
and its fixes, SLOs and the incident runbook, the same-origin note), after board #530 (2026-10-27, DAY-PLAN-17: the member app's time zone from the session, the tab prefetch,
the profile in two rounds), after board #523 (2026-10-26 day, DAY-PLAN-16: the speed queue landed, the session carries
the studio's time zone, the console's today and reports in one round), after board #511 (2026-10-25/26, DAY-PLAN-15, the speed night:
built and reviewed overnight, held at the gate until the .NET pin #522 merged at 05:40), after board #494 (2026-10-25, DAY-PLAN-14: the four computer layouts #485 to #488, the dev Neon usage
email, the studio demo runbook), after board #481 (2026-10-23: the member home's week and pace, SYNC 9 and axe on
the new screens, the premium sweep and its small fixes, the orphan listing, decision notes for Kris), board #471
(2026-10-22/23: OwnerLive, the "I'm in" card, the link preview's picture, the today legend, MO7), board #445
(2026-10-21/22) and what boards #380 (2026-10-19 night) and #404 (2026-10-20)
landed: white label, the branded sign-in, studio marketing stages A and B, share links by intent and the public
surface's protections. Earlier: #347 (2026-10-18), #232, #253 and #321 (2026-10-17).

## In one paragraph

Phases 0 to 3 of `docs/24` are on `main` and live on dev (Phase 3 thin: the free pilot plan), and so is the first
vertical skeleton, Studio scheduling and passes (docs/29), backend and screens, including the night's additions A0 to
A5. Next is Phase 4 part one, notifications (`docs/30` steps 1 to 4 and 6: inbox router, preferences, quiet hours,
web push, reminders, migration 0014); email (step 5) waits for Kris's D-1. The repo is **public** since 2026-10-15:
no secrets, tokens, real people's emails or personal data in code, PRs, issues or logs.

## Phase 0 (foundation): closed, except the edge

- Dev deploys from CI on every merge to `main` (`deploy-development.yml`): stacks, migrator and a smoke test.
  Dev API: `https://2a5q3fao7a.execute-api.eu-central-1.amazonaws.com`. Only docs skip it; `deploy-web` publishes the apps to Cloudflare Pages (ADR-0027).
- AWS refused CloudFront on 2026-10-17 (case 179198465900800). The dev apps are on Cloudflare Pages (ADR-0027):
  https://tempo-studio-console.pages.dev and https://tempo-members.pages.dev, published by `deploy-web` in
  `deploy-development.yml` (the secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are set; every deploy
  since #310 publishes and smoke-tests both apps). Lambda concurrency is still 40 (quota case 179192381800130).
- Operations (night of 2026-10-15): the dashboard answers the night questions (queue, concurrency, daily jobs,
  canary, Scheduler; #145), the canary checks health every 5 minutes and a signed-in read hourly (#119), the Neon
  restore drill and `docs/runbooks/restore.md` (#149: 6 h restore window on Free, a branch in about 4 s), the pilot
  onboarding runbook (#146), and the demo studio on dev (#140; remove it with
  `node tools/scripts/demo-studio.mjs clean --profile tempo`).

## Phase 1 (identity, studios, tenancy): done

docs/26 and ADR-0023, PRs #30 to #43 and #52. Migrations 0002 to 0004.

## Phase 2 (authorization and people): done (2026-10-15)

docs/27 with every section 14 default decided by Kris (#47). Permissions on every tenant route, the roles API with
step-up, owner transfer (tenant and operator), people, contact points, consent, relationships, duplicates and
merge, export and erase, inviting a recorded person (#61 to #88). Migrations 0005 to 0008. Privacy fixes: the audit
log keeps no invitee email, erasing a person revokes and scrubs their invitations (#90) and reaches invitations after
a merge (#138); a removed, suspended or demoted inviter's invitations stop working (#137).

## Phase 3 (billing and entitlements): thin, done (2026-10-15)

`docs/28` (#83), section 14 defaults apply. #105 shipped the free `pilot` plan with an **active** subscription per
studio, entitlements, plan limits, restricted mode and the billing page (migration 0009). No payment provider until a
studio is ready to pay (B-1, B-2, B-6 go back to Kris then). The console's settings page shows the plan (#174).

## Studio skeleton: scheduling and passes (done 2026-10-15/16)

| Step | PR |
|---|---|
| LLD `docs/29_Studio_Scheduling_and_Passes_LLD.md` (open questions C-1 to C-8 have defaults) | #91 |
| contract-v3 (`x-tempo-planned` until built; the conformance test checks both ways) | #92 |
| Migration 0010: `scheduling` and `notifications` schemas, RLS, six permission keys | #93 |
| Timetable, passes, booking, waitlist with promotion, roster, attendance, booking policy, inbox | #95 |
| Daily job: eight-week horizon, closed waitlists (second Scheduler schedule, $0) | #100 |
| A0 docs/29 section 16 (moves, messages, calendar files, freezes; C-9 to C-13 have defaults) | #143, #160 |
| A1 a weekly class carries class type, instructor and room; roster entries carry entries left | #148 |
| A2 move a booked place to another class (migration 0011) | #154 |
| A3 a message from staff to everyone registered (no text in the audit log) | #156 |
| A4 add to calendar, an `.ics` of the caller's own booking | #157 |
| A5 freeze a period membership (migration 0012); `Session.frozenUntil` for the booking sheet | #158, #172 |
| Screens: console schedule, products, roster (#129); client-web booking, waitlist, inbox (#128); A1 to A5 | #153 #162 #168 #170 #169 |

- Concurrency is in the schema: `booked_count <= capacity` and `entries_used <= entries` are CHECKs, and the
  services take places and entries with guarded updates. Tests: 20 parallel bookings for 8 places give 8 booked and
  12 waiting; parallel bookings on a card's last entry spend it once.
- `StudioScheduleFlowTests` runs the demo of docs/29 section 1 through the real host. SYNC 2 runs the same demo in
  the browser with Playwright against dev (#155, 11/11 on dev).
- Migration 0013 (#159) holds the #124 backend lows: `platform_admin.operator_notes`, the no-op suspend audit and
  read-only self-clause policies. Migrations on dev: up to 0013; 0014 is the next free number (`docs/30`).
- Retention job (#152): `tempo-dev-retention-daily` at 03:45 Israel time deletes finished invitations after 90 days
  and inbox items after 180 days (`RetentionPolicy.Default`, provisional until Kris confirms).

## Phase 4 part one: communications (designed; building since 2026-10-16)

`docs/30_Communications_LLD.md` (#147). Kris approved on 2026-10-16 that D-3, D-4, D-5, D-6, D-8 and D-9 apply as
provisional defaults, so steps 1 to 4 and 6 are built on board #176. D-1, D-2 and D-7 (domain, sender, marketing
wording) wait for Kris, so step 5 (email, SES) is not built. Every piece stays inside ADR-0021: VAPID keys in SSM
standard parameters, the reminder job inside the existing Scheduler pattern, no paid push service.

## Pilot readiness (2026-10-17, board #232)

`docs/31_Health_Declaration_LLD.md` and ADR-0026 (#233). What a real studio needs and what still blocks it:
`docs/runbooks/pilot-readiness.md`.

| Piece | PR |
|---|---|
| Member progress: visits this month, monthly goal, streak of weeks (migration 0017) | #235; screens #236 |
| Health declaration: answers and names AES-256-GCM in the app, key in SSM `/tempo/<env>/health/data-key/<v>` under `aws/ssm` (no CMK), status for `people.view`, answers for `health.view` (owner) with an audited read, medical approval, the booking gate on the booking policy, roster status, erase, export, merge, retention after 90 days (migration 0018) | #239, #244; screens #237, #238 |
| Live checks on dev: H5 (`tools/scripts/health-live-check.mjs`, 17/17) and Playwright `sync5` (6/6) | #248, #247 |
| #124 and #109 closed (Function URL pinned by `edgeDistributionId` once the edge exists; CFR4 moved to #241, the role scope check to #245) | #242 |
| #208 follow-ups: WAF `URL_DECODE`, the bare `\r`, one return-entry helper, the drill's error, nag over every stack | #243 |

- The dev health key exists (created 2026-10-17 with `tools/scripts/health-data-key.mjs`). A version is never
  overwritten; rotation is a new version (docs/31 section 7.1).
- Migrations on dev: up to 0025 since board #321 (0024 `people.import`, 0025 tags and notes); 0026 is the next free
  number. The design session's #322, #324 and #326 planned 0024 to 0027 and must move to 0026 and up.

## Owner reports and removal (2026-10-17 afternoon, board #253)

`docs/32_Reports_LLD.md` (R1 #255) holds R-1 to R-6 and A-1 to A-5, every report query with its RLS reasoning, and
what is never in a report.

| Piece | PR |
|---|---|
| Every GitHub Action pinned to a commit SHA, #186's bumps folded in (#186 closed), `tools/scripts/lib/*.test.mjs` in the Infrastructure job | W1 #254 |
| Owner reports: summary per week and class type with the previous period, passes ending soon, members at risk; `reports.view` for owner and admin (migration 0021); no index (a local `EXPLAIN` on 10 000 bookings: 3.9 ms and 7.7 ms) | R2 #259; Y0 #256, Y1 #257 |
| `DELETE /me`: step-up, the email typed, 409 for a sole owner; the person record stays with the studio; Cognito `AdminDeleteUser` on the customer pool only (migration 0022: `ON DELETE` rules on the five keys to `identity.user_accounts`) | A1 #262, #267; Y2 #258 |
| The operator removes a suspended studio: a `SECURITY DEFINER` function walks the catalog (migration 0023); the platform role still has no `DELETE`; 0 days suspended on dev, 30 elsewhere | A2 #263 |
| The export answers 200 with every health answer withheld when the key can't be read (`healthAnswersWithheldReason`) | A3 #264 |
| pnpm `minimumReleaseAge` and `blockExoticSubdeps`, compose `no-new-privileges`; `trustPolicy` left for Kris (#115 stays open for it) | W2 #265 |
| `tools/scripts/e2e-cleanup.mjs`: dry run lists e2e logins, studios and orphaned account rows; `--apply` needs the operator token | A4 #266 |
| Playwright `sync6` on dev at phone width (6/6: one visit and 25% on the report, 403 without `reports.view`, the member deletes their login and stays on the roster) | Y3 #261 |

## D15, member import, notes and tags (2026-10-17 night, board #321)

`docs/34_Member_Import_Notes_and_Tags_LLD.md` (I1 #323) holds I-1 to I-8 and N-1 to N-7. `docs/33` is the design
session's Studio Experience LLD (#322, open).

| Piece | PR |
|---|---|
| D15: every console on a phone, a tablet and a computer; the coach's `/o/:slug/today`; `tp-table--stack`, drawer and bottom bar; the `screens` e2e project. Merged at 18:10 by the screens session **without a lane's review**; K2 reviewed it after the merge | #318, #320; fixes #328 |
| The status snapshot script and runbook (`tools/scripts/status-snapshot.mjs`, `docs/runbooks/status-page.md`); the main guard now imports safely, with tests | C1 #309; U7 |
| Member import: the console reads the CSV in the browser; `POST …/people/import` dry run and commit, `exists` / `duplicate_in_file` / `invalid` per row, set-based SQL (1,000 rows in about 1.1 s locally), `people.import` for owner and admin (migration 0024), an optional batch tag | I2 #325, I3 #329 |
| Tags and staff notes: 100 tags a studio, 20 a person, notes up to 1,000 characters, `people.tags.manage`, `people.notes.view` / `manage` / `moderate` (migration 0025); erase, merge, export and studio removal cover them; the audit keeps ids only | N1 #327 |
| Live checks on dev (smoke owner): the import's dry run, and a tag-note-export-erase round trip on one fictional e2e person | board #321 |

- The export now carries a person's tags and staff notes (author by role): a **(reading)** for Kris and the lawyer
  (P-2), docs/34 section 9.
- Fictional phones in tests: libphonenumber rejects `050-00000xx` and `050-1234567`; tests that need a valid number use
  a few `050-23456xx` values.

## Premium redesign (approved 2026-10-17, D16 to D20): landed and live on dev

Kris approved the "Warm Glass" mockups and the redesign, and asked that every capability they show exists first.
Plan and design: `docs/33_Studio_Experience_LLD.md` (capability matrix C1 to C25, steps E0 to E10, migrations 0026
to 0029): rooms with spots and the usual spot, buddies, instructor profiles (bio, Instagram, playlist), pictures on
S3, the instructor's note, the check-in QR, owner insights (sales and forecast, occupancy, suggestions, activity,
search), progress weeks, the design system v1.0 and both apps. All of it is on `main` and live on dev since
2026-10-18 (#324 to #346); E10's end-to-end proof is board #347 below.

## Installable apps, #345 hardening and the premium flows on dev (2026-10-18 night, board #347)

| Piece | PR |
|---|---|
| Kris's logo; the mark redrawn as SVG (`docs/design/brand/`), a temporary logo until Kris replaces it | K1 #348 |
| Both apps install on Android and iPhone: icons (192, 512, maskable, apple-touch), `id`, screenshots, shortcuts | O1 #352 |
| Install from inside the app (home card after a booking, profile and settings rows, the iPhone steps) | O2 #356 |
| The install gate: every deploy runs `tools/scripts/pwa-check.mjs` against both live apps | K2 #349 |
| Uploads are a presigned POST capped at 8 MB by S3 itself; the PUT is gone; CORS is POST only | H-1 #351, O3 #358, H-1b #371 |
| The apps' CSP allows the media bucket (no picture could be uploaded or shown from the live apps before) | #372 |
| Check-in scan limits: staff checked before the code, attempts committed before counting, 10 a person an hour (migration 0030) | H-2 #354 |
| New pictures under `media/<org>/<id>/` from 2026-10-20 00:00 UTC (the UUIDv7 picks the layout); finalize locks the row | H-3 #368 |
| The check-in secret is encrypted with the health data key (migration 0031); drop the plain column later (#374) | H-4 #373 |
| Finalizing an upload that never arrived is 409, not 500 (S3 answers 403 for a missing key: the role can't list) | #370 |
| A unit of work replaces pooled connections Neon closed while the Lambda was frozen (the 500s after idle) | #357 |
| Dev's API reserves 20 concurrent executions (10 throttled parallel e2e runs: the 503s) | #364 |
| `premium-live-check.mjs` (K4) and `demo-premium.mjs` (K5, test-studio-1 and -2 dressed with rooms, instructors, photos, a buddy pair, sales, arrivals) | #361 |
| E10 on dev: `sync8` (buddies, spots, the scan, the live map) at 360 and 1280 px | O4 #366 |
| Performance: the member home's layout shift (CLS 0.107) gone (the promotion is a toast); the console today keeps its summary line while loading. Every measured page now under CLS 0.1 and LCP 2.5 s on dev | O5 #365, #376 |
| The regression run of `screens` and sync2 to sync7 on dev, and its fixes (inline links underlined, the folded tab bar's names, the toast's close button at 44 px, the pressed secondary button) | O0 #350 #353 #363 #355 |
| The today page as one compact table; the mockup comparison (O6), the larger gaps in #378 | #367; #377 |
| White label plan, W-1 to W-12 with defaults, build steps WL1 to WL6 | K6 #362 (`docs/35`) |

- Migrations on dev went up to **0031** on that board (the current number is in the next section).
- Running the .NET tests on this machine: Smart App Control also blocked Debug DLLs on 2026-10-18; run them in the
  `mcr.microsoft.com/dotnet/sdk:10.0` container (local-dev-quirks.md).

## White label, branded sign-in, studio marketing and share links (2026-10-19 to 2026-10-21, boards #380, #404, #445)

Specs: `docs/35` (white label, D21), `docs/36` and ADR-0028 (branded sign-in, D22), `docs/37` (marketing, D23; share
links D25 and the public surface's protections D24 in its section 12). Epic #432 tracks marketing.

| Piece | PR |
|---|---|
| White label: the brand row, pictures and icon sizes (WL1, migration 0032), the eight accents (WL2), brand settings with a home-screen preview (WL3), a studio's public manifest and icons (WL4), a studio's own app at `/s/<slug>/` and the switcher (WL5), client links into that app and `GET /public/studios/{slug}/brand` (K-WL5) | #384, #382, #405, #387, #402, #406, #427 |
| Branded sign-in over Cognito `USER_AUTH` (password and passkey; the email code waits for SES, #304), behind `branded_login`, on for the dev members app since #440; the passkey relying party is named in config | #385, #386, #399, #400, #401, #428, #440 |
| Marketing stage A: schema and settings (MK1), the public studio page with sessions as buckets (MK2), open join, the intro pass and sources (MK3), links with source codes and the source report (MK4), story suggestions (MK5); the console's public page settings, story generator, suggestion cards and source report (MO2 to MO4) | #389 to #395, #408, #412, #414, #416 |
| Marketing stage B backend: schema and the `celebrations` group (MK7, migration 0035), a member's share links, milestones and the bring-a-friend reward (MK8a), events without a pass and the event-week reminder (MK8b); one reward under concurrent marks | #396, #397, #398, #407 |
| Share links by intent (SL-1 to SL-10): schema (migration 0036), public products, the offer read and alternatives, the offer join in one transaction, link targets, the public link lookup, the invite's first name and preview covers, the live check; the class page, the sheet sign-up, offer and prices pages, the target picker, in-app browsers, a member's invite, link previews through `_worker.js` | #413, #424, #425, #426, #433, #418, #420, #437, #436, #434, #438, #439 |
| The public surface's protections (S-A to S-D): route throttling below the API's concurrency, per-address and per-account counters (migration 0037), staff links can't use members' channels, `private, no-store` by default, the same 404 for unknown and suspended studios, app-side security tests | #417, #419, #421, #422, #423, #435 |
| #374: the plain check-in secret column dropped (migration 0033); the spot-opened story keyed on the cancel time (migration 0038) | #415, #429 |
| Performance: hashed build files cached for a year on Pages; ReadyToRun (it did not move the cold start) | #410, #411 |
| Board #445: the bring-a-friend reward on a member's referral link (R-1) and no inviter name made from an email; the O4 and O1 runs on dev | #450, #444, #446 |
| Board #445 apps: the copied link on the share button, "מחירים" only with listed products (P-3), the Hebrew-first name hint, the studio's brand on its sign-in and side nav (WL5 part B), the sign-in run | #447, #448, #449, #451, #452 |
| Board #445 stage B apps (B-1): the invite's reward line, "הביאי חברה" (opening never changes her name switch, SL-8), the `celebrations` switch, the milestone card and notices, events in the console and on the public page, the roster's "לתשלום בסטודיו" (`RosterEntry.toPayAtStudio`), the A4 poster with a QR | #453, #457, #455, #460, #461, #462, #465, #469, #463 |
| Board #445 cold start (P-1): the first-request timeline (log line `cold start` and X-Ray subsegments), routing measured, then the Request Delegate Generator and an Init warm-up | #454, #464, #466 |
| Board #471: MO7's highlight covers and instructor story; the link preview always has a picture (C-2); the member's "I'm in" card with the studio's Instagram tag (C-1); the console's today legend and whole shekels (LV-2) | #467, #468, #472, #473, #478, #475 |
| Board #471 OwnerLive (LV-1, #378 item 2): `/o/<slug>/live/<sessionId>` with the clock, arrived of booked, map or list, the door scan; the person waiting and "שיבוץ למכשיר N" on `POST /bookings/{id}/promote` (`bookings.manage`, past the cutoff until the class ends); `instagramHandle` on the public brand | #474, #477, #476 |
| Board #481: the member home's week and pace follow Main (#378 items 3 and 4, #378 closed); SYNC 9 e2e with axe on OwnerLive, the "I'm in" card, the member home and today's legend; `e2e-cleanup.mjs` lists orphaned account rows by Cognito subject (#312) | #480, #483, #482 |
| Board #481 premium sweep (O3, Q-1, 14 gaps): today's waiting link at 44 px on touch, whole prices without agorot, a Hebrew name for every audit action on dev and the event-week template, short table values on one line, reports' empty weeks as a sentence, the today feed's line breaks, the member inbox by day; the four big gaps are issues #485 to #488 | #484, #489, #490, #491 |
| Board #481 supply chain: pnpm `trustPolicy: no-downgrade` with two exact exclusions (#313; the last row of #115) | #493 |
| Board #494 computer layouts (R-1 to R-3; the phone view byte-identical): the member app in two columns with a reading width (#485); today as a table with column heads and fill bars (#486); the week's cancelled classes folded, names on two lines, a week or day switch kept in `?view=day` (#487); settings with a section index, the person page with a summary and past passes folded (#488) | #495, #496, #498, #500, #502, #506 |
| Board #494: a full class offers only the waitlist on the member's class page, and the device count is capped by places and capacity (#503, found in the demo rehearsal); undici 8.12.3 for GHSA-xjj6-f33q-929c | #505, #497 |
| Board #494 [K]: `docs/runbooks/studio-demo.md` (a 15-minute demo on `test-studio-1` plus the questions to ask) and `demo-studio.mjs fill` / `unfill` (fictional `@example.com` people only) | #504 |
| Board #494 [K]: dev emails the owner at 70% of a Neon Free limit, once per billing period, through the canary's topic (#97's safe half; no alarm, $0); the perf-audit scripts and the 2026-10-20 baseline in `tests/e2e/perf/` | #499, #501 |
| Board #494 layout shift: skeletons at the loaded cards' heights on today and the member profile, the summary line holds its place; the branded sign-in's `autocomplete="username"` (axe) and `auth.setup.ts` through the branded page. Today's CLS 0.281 to about 0.045 (#508, the summary line's no-break space, approved and open at EVENING) | #507 |

- **Migrations on dev go up to 0039** (0039, the attended-bookings index, applied 2026-10-26); **0040** is the next
  free number.
- **Board #511 (2026-10-25/26) was held at the gate all night.** From about 19:00Z on 2026-10-25,
  `setup-dotnet` with `DOTNET_VERSION: "10.0.x"` resolves through aka.ms to `dotnetorigin.blob.core.windows.net`,
  which answers 409 ("public access is not permitted"), so Deploy Development and every Backend PR job failed before
  the build. Kris approved pinning `DOTNET_VERSION: "10.0.403"` in both workflows on 2026-10-26 (#522, merged
  `833d0ef`; an exact version installs from `builds.dotnet.microsoft.com`). Keep it exact: bump it by hand when a
  new SDK is wanted. Built and reviewed overnight, merged on the morning and day of 2026-10-26 (board #523): #509 (the
  Neon usage function at 256 MB; the self-test email arrived), the before numbers (#512), the inbox's class summary
  (#513) and [O]'s inbox in one call (#525, which replaced #520 when #513's merge deleted its base), the big studio
  database tools (#517) and 0039 (#516), [O]'s code splitting (#515, #519) and CLS (#518). `GET /me/home` (#514) got
  its first review on 2026-10-26 and merged with [O]'s home in one read (#521).
- **Board #523 (2026-10-26 day):** `MyMembership.organization.timeZone` in `/session` and `/me` (#524): the console's
  `StudioClock` waited for `GET /organizations/{id}` only for the zone, so today and reports ran one round deeper than
  needed; with [O]'s #526 they need one round after `/session`. Stacked PRs: retarget to `main` before the base merges,
  or GitHub closes them when `--delete-branch` removes the base (#520). Two lanes merging at once (10:41, #524 and
  #525): after posting MERGING, re-read the board's last comment before `gh pr merge`. Docs-only merges start no
  deploy (`paths-ignore`).
- **The after numbers** (boards #511 and #523, `tests/e2e/perf/after-2026-10-26*.json`, dev `4cb7dcd`, median of 3
  first visits, against `baseline-2026-10-25.json`): member home 10 to 4 API calls (`/session`, the studio, `/me/home`,
  the manifest), inbox 18 to 4, book CLS 0.097 to 0.011, the console's week CLS 0.098 to 0, console LCP 2.8 to 3.4 s
  down to 2.2 to 2.7 s, each screen's JS 15 to 30% smaller. Two regressions for the next board: a member tab's first
  tap now waits for its route chunk (about +90 ms; prefetch the tab chunks on idle), and the member profile's LCP
  (2.6 to 4.2 s on dev; 10 calls, O5's map on #523 has the fix). `premium-live-check` 21/21 and
  `marketing-live-check --targets` passed on `4cb7dcd`.
- **Board #530 (2026-10-26 evening and night):** the member app takes the studio's time zone from the session
  (#531), so home, book, bookings and profile never read `GET /organizations/{id}`; the four tab screens and the inbox
  load on idle after the first screen paints, never on `saveData` or 2G (#532); `GET /me/share-link?channel=referral`
  (`readMyShareLink`, #533) answers the caller's own referral link (null until made) and the studio's reward, read-only
  and **off** the `marketing.links.user` limiter; the profile's card reads it and mints only when she has no link or the
  name switch changes (#534). Before, the card minted on every visit, and an hour of visits used up the member's link
  limit (the card's "לא הצלחנו להכין את הקישור שלך" on dev). Safari runs `navigator.share` only inside the tap, so the
  link must be in hand before it: never mint on the tap.
- **`/me/passes` and `/me/progress` (board #530 K1):** EXPLAIN ANALYZE on dev, every statement under 1 ms warm and
  under 8 ms on a cold cache, so no index or migration. The handlers take 105 ms (passes) and 145 ms (progress) at p50
  warm: the round trips to the Neon pooler (2 and 5 statements). The slow tail is the cold start (a new Lambda plus the
  first Neon connection, about 1.4 s) and Neon waking from scale-to-zero, outside N-4. A later saving is folding
  `/me/progress`'s five reads into one or two statements (about 20 to 40 ms warm).
- **The after numbers of board #530** (`tests/e2e/perf/after-2026-10-27*.json`, dev `b198e59`, median of 3): member
  home 3 API calls (from 4), book 5, bookings 4, profile 8 in **2 rounds** after `/session` with no write (LCP 4.18 to
  2.63 s), inbox 3. First tab taps: schedule 144 to 104 ms, bookings 136 to 80, profile 264 to 144 (the before was 56,
  48 and 184; what's left is the screen's own render on a 4x-slowed CPU). The inbox's LCP (2.9 to 3.4 s) and the
  console's (2.5 to 3.0 s, no console change that night) moved with the API's latency on that run:
  `/me/notifications` 453 to 778 ms. `premium-live-check` 21/21 and `marketing-live-check --targets` 12/12 on
  `b198e59`. Next-board candidates: an EXPLAIN of `/me/notifications`, a cheaper first render of book and bookings,
  the profile's CLS 0.091, `/me/progress` in fewer statements.
- **A big studio's database** (board #511 K4, `tools/scripts/perf-big-db.mjs`, Neon branch `perf-big-2026-10-25`,
  `tests/e2e/perf/big-db-2026-10-25.md`): 1,500 members, 60 classes a week, a year of history. Every screen query is
  under 6 ms except the owner's members-at-risk report (18.5 to 19.5 ms mean, 23 ms under EXPLAIN, 39 ms on a cold
  cache): migration 0039 (#516) is a partial index on attended bookings that takes it to 15 ms. 0039 says `IF NOT
  EXISTS`: when it reaches production with history, build the index by hand first with `CREATE INDEX CONCURRENTLY`
  (DbUp runs every script in one transaction), check `indisvalid`, then let the migrator skip it
  (`database-neon.md`, "Migrator"). The Neon branch was deleted on 2026-10-26.
- **The JS budget floor** (board #511, [O]): a bare React 19 + React Router + TanStack Query app is about 97.5 KiB br,
  so the first-screen targets of 90 and 110 KiB (member) are below the framework floor. The budgets are 140 (member)
  and 155 (console), run from each app's `build` (`tools/scripts/bundle-budget.mjs`); Kris to confirm.
- **The cold start went from about 8.4 s to 3.5 s** (from Israel, 11 parallel cold `GET /me` on dev, #445 tables 1
  to 3). Building every minimal API endpoint on the first request took 2.9 to 3.9 s; the Request Delegate Generator
  and building them in Init cut routing to 0.2 s. The JWKS fetch and the SSM read start in Init. Left: 1.3 s of
  sandbox and package, 1.0 s Init, 1.0 s endpoint (the first Neon connection stays out of Init so `/health` never
  wakes Neon). Further gains cost money (N-4).
- Stage B of marketing (MO5 to MO7) is done; #432 has only stage C left (after a paying studio). Live on dev
  `71cd5b4` (2026-10-23 evening): `premium-live-check` 21/21, `marketing-live-check --targets` 12/12; `--stage-b`
  5/5 on `20cc2b6` that morning.
- P-4 (board #471): the package is not the lever. R2R off is 38% smaller and about 1.0 s slower; trimming needs a
  self-contained publish (backend-patterns.md). Nothing merged.
- Open from #494: the dev clean-up (K6 and O5) after Kris's Instagram and WhatsApp test; #445 and #471 close then.
  #97's sign-up gate waits for Kris (A open, B a dev-only allow list in SSM, recommended, or C self sign-up off;
  the note is on #97). Kris answered P-2, #313 and #312 on 2026-10-23 (decisions.md).
- #509 (merged 2026-10-26): the Neon usage function has 256 MB (146 MB used with the email path); the
  `{"mode":"selftest"}` email arrived in Kris's inbox at 05:53 that morning (compute 21%).
- **A demo for a studio owner** runs on `test-studio-1` ("YOGAZ", Kris's test owner and member), never on
  `tempo-smoke-studio`, whose names, sales and lists are e2e leftovers. `demo-studio.mjs fill` made 48 bookings
  there on 2026-10-25; `unfill` undoes them.
- Dependabot alerts are off on the repo; the PR audit step (`pnpm audit --audit-level high`) is the only early
  warning, and it caught GHSA-xjj6-f33q-929c on 2026-10-25 (#497). `pnpm audit` and
  `dotnet list package --vulnerable` were clean that day.
- Pages Functions on `/s/*` count against Cloudflare's free 100,000 requests a day (the link previews, SL-9): a
  tripwire row in ADR-0021.
- R-1's wording on the invite page: the reward goes to the member only (M-17), so the line says "כשתגיעי לשיעור
  הראשון, <name> מקבלת <product>" rather than promising the friend anything (#445, agreed by [O]).

## Security review and production readiness (2026-11-01, board #553)

- **The review of `main` for production** is `docs/security/review-2026-11.md` (#554), with [K]'s sections 1 to 9
  and [O]'s section 10 (the apps). There are 38 findings: 0 critical, 1 high, 12 medium, 25 low.
  - 15 were fixed and deployed green that day: #555, #556, #557, #571, #572, #574, #575, #576 and #577 (section 13).
  - Open: #558 (high: the deploy job's OIDC token) and #559 (the Cloudflare token). Both are workflow changes and
    wait for Kris's "workflow OK". Both fixed on 2026-12-08 (#653, #662; board #651).
  - Also open: #560 (anonymous traffic and the public throttles), #561 (identity tables without RLS, migration 0040
    when fixed), #562 (Cognito threat protection, a cost decision), #563 (NuGet locked mode), #564 (repeat offer
    joins) and the low findings in #565 to #567. SR-14 (RLS enabled, not forced) is accepted.
- **What changed on dev:**
  - Step-up (a sign-in within 10 minutes) for making someone an admin, for cancelling an ownership transfer and for
    the forced transfer. The console offers the fresh sign-in (#573).
  - No query strings in the API log: the hosting diagnostics log at Warning, and per-route timings come from
    Serilog's `RequestPath` and `Elapsed` (`backend-patterns.md`, "Logs").
  - Tokens are accepted with RS256 only. The outbox handler logs ids only. The push client follows no redirects.
  - The public limiter can't be emptied by a flood, and counts the viewer behind the edge.
  - Both apps send a `Permissions-Policy` (`camera=(self)`). `bin/pages-headers.ts --env=` picks the CSP's config.
  - Every sign-out forgets the device's push and the person's keys.
  - execute-api is turned off whenever the edge is on (#122, closed). Dev has no edge, so execute-api still answers
    there.
- **Runbooks:** `docs/runbooks/slos.md` (#544) and `incidents.md` (#545). Both say "proposed" until Kris approves the
  targets. The breach step waits for the lawyer (#548), and the tabletop is still to do before the first paying
  studio. The GitHub label `incident` exists for them.
- **`docs/39`, same-origin API:** a preflight costs one round trip (75 to 85 ms from Israel), and a first visit
  costs about 200 to 400 ms on the phone profile.
  - Default: `maxAge` 2 h (A) later, then a CDP count of the preflights (O6), then decide on a Pages proxy for the
    member app (B) with the custom domain (#304).
  - WebKit may cap the preflight cache at 10 minutes (to verify). SO-1 is open.
- **The roster** marks an intro pass that is still to pay at the studio (#568).
- `premium-live-check` passed 21/21 on `070b42c`.
- Not done on #553: O3 (chip screenshots) and O6 (after perf numbers). There's no `/me/progress` after number,
  because no member opened it on dev that day (before: p50 141 ms, p90 585 ms). K8 and O7 wait for the phone test.
- Dependabot #579 to #582 are open. #581 moves FluentAssertions to 8, whose licence is commercial, so it should not
  merge as is.

## The pilot sprint landed (2026-11-06, boards #584 and #612)

- **Board #584 (2026-11-03) wrote it and stopped halfway; board #612 (DAY-PLAN-21, 2026-11-06) landed it.** Kris was
  resting, so a second session on Ofir's machine ran his lane under KR-1 and KR-2 without his prior approval. Kris
  still has to confirm or undo that. 24 PRs merged on 2026-11-06, every deploy green, no revert. `main` ends at
  `3e68ef9`; open PRs are Dependabot's #621, #622 and #623, left out of the plan.
- **New on dev:** pass import (`importPasses`, migration 0041, console page #611, PI-8 #624), help and contact in the
  console (#597, #606; the contact stays hidden until Kris sets `/tempo/dev/support/contact`), the joined-without-pass
  card (#599, #625). The FAQ page reads `docs/pilot/faq.md` at build, so a FAQ edit ships with the next app deploy.
- **In the repo for Kris:** the legal pack in `docs/legal/` (#594), the pilot kit in `docs/pilot/` (#593), his steps in
  `docs/runbooks/kris-pilot-steps.md` with `operator-token.mjs` and the pilot pulse (#596), and `docs/41`, the
  whole-studio export (#618: a proposal, no code).
- **Security:** SR-8 (#607), SR-12 (#601, CI restores NuGet in locked mode), SR-13 (#620, reversible), SR-18 (#615: the
  fallback policy fails closed), SR-27 and SR-29 (#616). The CORS preflight is cached for two hours (#617).
- **Checks on the final `main`:** `pilot-p3` 5 of 5 (run `mw57w00d`, no blocker; clicks 19, 25, 35 as on #584, 41 with
  the pass import). After numbers against 2026-10-27: average LCP on a first visit 2,719 to 2,482 ms, on a repeat
  909 to 700 ms. One regression, the member profile, 2,632 to 3,404 ms (#628). `premium-live-check` 21/21 on `3e68ef9`.
  Numbers are in `docs/runbooks/pilot-readiness.md`. The a11y notes are #626, which DAY-PLAN-22 (#627) takes.

## The day after the sprint (2026-11-07, board #627)

- **Kris was still resting, so Ofir's machine ran both lanes again**, [K] under KR-1, KR-2 and LR-1 to LR-5, on
  Ofir's go. Kris still has to confirm or undo that, with KR-1. 13 PRs merged on 2026-11-07, seven of them by [K] and six by [O]; every deploy green, no revert. `main` ends at `86f4c7e`;
  no PR is open.
- **Dependabot:** #621, #622 and #623 merged. #622 moved the image library the upload path uses, so
  `premium-live-check` ran on dev after its deploy: the avatar went through the real bucket and came back as webp.
- **For Kris, in the repo:** the facts pack for the lawyer's meeting (`docs/legal/facts-pack.md`, #636, #642), the DLQ
  replay runbook, the environment inventory and a billing draft (`docs/runbooks/`, #637), the F8 note (`docs/42`, #638).
  None of them decides anything. The DLQ runbook has not been rehearsed: dev's DLQ held no message that day.
- **The decisions page:** every open `needs-decision` issue, sorted and summarised for Kris (K2, LR-5), is a private
  artifact until Ofir shares it. It takes no decision.
- **Apps:** #626 is closed: the accessible names in both apps open with the visible text (#634, #639) and a
  spot's initials and number read as one label (#643). `pilot-p3` 5 of 5 on `b7ee774` plus #643 (run `mw6hhvw1`)
  with no `knownIssue` mark left, clicks 19, 25, 35, 41; the one finding is #640 (`qa`, open). #628 is closed by
  #635: the profile's reads start together and `me/profile` is read once, LCP 3,404 to about 2,700 ms. [O]'s
  untraced note: most other screens read 100 to 300 ms slower in that run, on a busy machine; a quiet run first.

## Kris back: board #651 (2026-12-08)

- **Two lanes on Kris's machine**: [K1] (backend, infrastructure, CI) and [K2] (apps), from 17:00Z to 23:00Z, under
  Kris's decisions EV-1 to EV-5 (on #651). [K1] was silent from about 17:55Z to 20:00Z because its session was paused.
  At 19:17Z Kris gave [K2] the gate for [K1]'s PRs too, and [K1] reviewed and wrote the papers from then on.
- **Merged**, every deploy green and no revert: #644, #652, #647, #655, #656, #658, #659, #660, #648, #649, #653, #654,
  #662, and the later ones listed in the EVENING post on #651.
- **CI** (EV-2, workflow OK for #558, #559, #567 and #645):
  - #653 (#558, SR-6): `deploy-development.yml` builds and synthesizes in a `build` job that has no AWS token. Only
    the `deploy` job can request the OIDC token, and it runs no `pnpm install`. It deploys the uploaded `cdk.out`
    with the pinned `aws-cdk` through `npx`, with install scripts off.
  - #662 (#559, SR-7): the Cloudflare token reaches only the secrets check and the publish step. wrangler 4.171.1, a
    devDependency of `infrastructure`, runs from the lockfile. Narrowing the token's own scope in Cloudflare is
    Kris's job.
  - #663 (#567, SR-30 to SR-32): redocly and the Semgrep image are pinned. The migrator step prints only the
    outcome, the applied scripts and the error type. `security-weekly.yml` scans all of `main` on Mondays, with
    gitleaks over the whole history and Semgrep with no baseline. #665 applies Dependabot #645's two pins.
- **Dependencies:**
  - #652 holds cross-spawn at 7.1.x, so the audit passes.
  - #647 and #660 are the npm and NuGet minor groups. `premium-live-check` passed after #660 moved the AWS SDK and
    SkiaSharp.
  - #648 is jsdom 31, and #649 is Npgsql 11.
- **#97 option B (#655):** on dev, a Cognito pre-sign-up trigger lets a self sign-up through only when the address,
  or its domain, is on the SSM list `/tempo/dev/identity/sign-up-allow-list` (`docs/runbooks/dev-sign-up-allow-list.md`).
  Admin-created users always pass, and the trigger refuses everyone when it can't read the list. A real pilot member
  who signs up on dev must be added to the list first. Production refuses the flag.
- **#631 (#654, migration 0042):** `find_account_profiles` still returns a removed or suspended member's name, but
  their email goes only to that member, so the console shows an empty email for them. #657 (`qa`): such a member
  with no display name shows an empty row.
- **Apps:**
  - #656 fixes #640.
  - #658 builds F8 option A: the setup checklist leads to the first booking, and brand and room can wait. `pilot-p3`
    reaches a bookable class in 12 clicks.
  - #659 brings the pilot kit into that order.
- **Issues closed:** #97, #558, #559, #564, #314, #627, #631 and #640.

## Board #667 (2026-12-09 evening)

- **Planned as a night board for 2026-12-08** (four lanes: [L] the lead and only merger, [K] on Kris's machine, [O1]
  and [O2] on Ofir's), it did not run that night: Kris's machine restarted at 23:16Z. Kris ran it on 2026-12-09 from
  18:35Z to 23:30Z (DECISION L-1). [O1] was silent all evening and [K] stopped after 20:08Z, so [L] reviewed [K]'s PRs
  (L-3) and moved the app work to [K] and then [O2] (L-4, L-5).
- **Merged**, every deploy green and no revert: #669 (`configure-aws-credentials` 6.3.2, the last workflow PR under
  N-2), #673, #672, #674, #671, #675, #677, #676, #679, #680 and #684 (11 PRs). #678 did not start: no lane was free.
- **Security (#565 closed):**
  - #674, migration **0043** (SR-15): `memberships_app` is one policy per command, so a DELETE reaches only the
    current tenant; `tempo_app` may UPDATE only the four columns of `people.health_declarations` the code changes.
  - #675, migration **0044** (SR-16, DECISION L-2): `tempo_platform` reads only what its seven code paths read; no
    health answers, names or personal columns of `people.people` beyond `display_name`. Retention, reminders and
    delivery ran clean on dev after it.
  - #676 (SR-19, D-4): a disabled account may still delete itself, pinned in the deletion service. Kris confirms.
  - #677 (SR-28, D-6): account-level S3 Block Public Access through a custom resource in `AccountBaseline`, deployed
    by CI; all four settings on, presigned uploads pass `premium-live-check`.
  - #560's code part (D-5) was already on `main` (#607's `CanonicalPathFilter`); #671 adds the apps' side.
- **CI:** #672 makes the weekly full scan green (the RFC 8291 test vectors at their `main` commits, a read-only root
  filesystem for the local compose services).
- **Pilot:** #680 is a rehearsal spec (`pilot-n24`) of the owner's first hour and the member's first visit, at 1280
  and 390, with kit wording fixes. It found #678 (a sign-up refused by the dev allow list shows the generic error).
- **Numbers:** #673 makes `screens-perf.mjs` sign in on pages.dev itself and refuse numbers taken on a sign-in page.
  #684 holds the first real after numbers since 2026-11-06: first visits 20 to 34% slower, mostly the HTML's TTFB
  (#683); Today's CLS 0.318 (#682).
- **Load test:** #679, script and runbook, not run (N-3).

## Board #686 (2026-12-10 day)

- **DAY-PLAN-25**, from 06:22Z: [L] (the lead and only merger, #667's [L]), [K] and [A] on Kris's machine, [O1]/[O2]
  on Ofir's (Kris, Q-1). All six goals were met by 09:46Z. Merged, every deploy green and no revert: #687, #688, #691,
  #692, #689, #693, #690, #694, #696, #698, #700, #699, #702, #697, #704, #703 (16 PRs).
- **The load test (#300, #679) ran once** (Kris's go). 50 studios and 1,500 members, steps of 5, 10, 20 and 30 parallel workers.
  Bookings, cancellations and staff reads had no failures, with p95 under 1 s from step 10 on. Throttling starts at 30
  (the stage's 50 a second). It used about 0.2 points of Neon. The public timetable was not measured: the seed left the
  public page off, fixed in #687, like the clean-up's `person.erase_self` stop. Numbers are in `load-test.md` and
  `production-readiness.md` section 10. Neon's usage reading lags a run.
- **#560 done on dev (#688):** a JWT authorizer per Cognito pool on the signed-in routes. Anonymous requests get the
  gateway's 401 without invoking the function. Health, public routes and the CORS preflight are unchanged, and
  `premium-live-check` passes 21/21.
- **Layout shifts:** #692 fixes Today (#682: CLS 0.318 to 0.002 on dev). The live card arrived last and pushed the
  cards down. #702 adds a `mocked` Playwright project with a layout guard on all ten screens #684 measures, run locally
  (`E2E_NO_SERVERS=1 pnpm --filter @tempo/e2e exec playwright test --project mocked`). #703 and #704 fix the two
  shifts it found (#701). #695, which runs it in CI, waits for Kris's workflow OK.
- **#683:** no query regression. `member/bookings` and the other API rows were cold answers, and the HTML's TTFB was
  not in the repo. #694 makes `screens-perf.mjs` warm every screen first and leave the manifest out of `apiDone`.
  The after numbers are `after-2026-12-10.json`. #700 turns on Lambda's report lines on dev (system logs at INFO,
  prod stays at WARN): a cold start is init about 1.0 s plus a first request of about 0.8 s at 512 MB (W-7).
- **Apps:** #693 (#678: a sign-up the allow list refuses says it is by invitation), #689 (#681: toasts go to the top
  while a bottom sheet is open on a phone), #690 (axe at 390 on the setup checklist and members: no serious finding).
- **Privacy:** #699 serves the fonts with the apps (OFL files in `packages/design-system/fonts`). There is no Google
  Fonts request, and the CSP is `font-src 'self'`. The legal `facts-pack.md` loses its Google Fonts row.
- **Runbooks:** #691 and #698 give `restore.md` the steps that link a kept database to a new Cognito pool. A test
  fails if the customer pool gets a second trigger (`cognitoSignIn.ts` maps any trigger refusal to a refused sign-up).
- **Dev clean-up:** 17 `e2e-` logins deleted. 119 empty `e2e-` studios (68 older, 50 `e2e-load-`, 1 new `e2e-n24-`)
  and 3 `e2e-n24-owner-*` logins wait for the operator token.

## Board #708 (2026-12-24 night)

- **Server side (docs/43):** migration 0045 keeps terms acceptances per login (`identity.terms_acceptances`, its own
  RLS on `app.user_account_id`; staff read a person's through the SECURITY DEFINER `terms_acceptances_of_person`).
  `/me` and `/session` carry `terms`, and `POST /me/terms` accepts only the current version (409 otherwise).
  `TermsVersion` is resolved at startup (#736), so a `TEMPO_TERMS_VERSION` longer than 64 fails the deploy. 0046 adds
  the studio's four contact columns on `organizations.organizations`; the public studio routes do not send them.
- **The whole-studio export (docs/41, #713):** `POST /platform/organizations/{id}/export` (operator with a fresh
  sign-in) returns a zip of UTF-8 CSVs plus `README.txt` (with the studio's contact since #736). It is read with the
  app role and `app.organization_id`, never an identity table, refused as 413 `export.too_large` above 4,000,000
  bytes (Lambda's 6 MB after base64), and run with `tools/scripts/studio-export.mjs`, whose `--out` must lie outside
  the checkout.
- **gzip (#719):** `ResponseCompression` with gzip only (the Lambda adapter base64-encodes gzip and deflate by
  `Content-Encoding` but has no `br`); zip and problem+json are never compressed.
- **Checks on the final main (T3, `da1cc41`):** every e2e project green on dev at phone and computer widths, local
  pilot-p3 and sync6 6/6, both live checks, and perf within noise of 2026-12-24 (member JS +6.6 KB for the legal text).

- **`packages/legal` (`@tempo/legal`)** renders the user-facing parts of `docs/legal/terms-members.md` and
  `privacy-policy.md` at build. Lawyer notes and the preface stay out of the screen, and every `[blank]` has its text in
  `src/fills.ts`: a new blank without a text fails the package's tests, so the lawyer's edits cannot ship a bracket.
  A change of wording needs a new `termsVersion` in `src/version.ts`. CI's Frontend job does not run on a
  `docs/legal` edit alone, so run `pnpm --filter @tempo/legal test` with one.
- **The health form** shows consent 1 in full above the questions (N-7), with the privacy policy one tap away. Its
  wording is in `apps/client-web/src/features/member/healthCopy.tsx` only.
- **The terms gate (N-1 to N-3):** `features/legal/TermsGate.tsx` in both apps stands inside `RequireAccount` and around
  the invitation and join pages. It fails closed: an account without `terms` sees the screen. The reserve sheet on the
  public pages joins and books in one call, so it asks with its own checkbox. The app accepts the version of the text
  it shows; `packages/legal/src/version.test.ts` fails when that differs from `TermsVersion.Default` in the API. If
  `TEMPO_TERMS_VERSION` is ever set to another value than the deployed apps carry, nobody gets past the screen.
- **e2e:** a fresh login accepts once, through `acceptTerms` in `tests/e2e/support/accounts.ts` (`signIn` and `hostedUi`
  call it). A new account fixture needs `terms`, or the app shows only the terms screen.
- **The studio's contact (N-5):** the console's settings card sends all four keys, an empty field as null; the API's
  `contact.<field>.invalid` shows at that field. The member's card is in the profile, from the studio record `/me/home`
  leaves in the cache. In the mocked e2e data, `GET /organizations/{id}` is the key `""`.

## Board #746 (2026-12-25, PLAN-27: the pilot bar)

The gaps between "works on dev" and "a real studio may use it" (the table in `docs/runbooks/pilot-readiness.md`,
section "The pilot bar"). Built and reviewed by day, merged after Kris's GO (18:54Z).

- **Data safety:** the Cognito user pools have deletion protection, and a test fails if it is removed (#751).
  `tools/scripts/db-backup.mjs` writes an encrypted daily dump, and its drill restored it to a new Neon branch:
  15 s dump, 30 s restore (#752, `docs/runbooks/restore.md`). Where the dump goes is Kris's Q-3: a local file until then.
- **Seeing faults:** `POST /client-errors` (#748, #757; read them with `tools/scripts/client-errors-report.mjs`) takes error reports from both apps (#764): production builds only,
  at most 5 per page load, scrubbed of names, emails, phones, ids and tokens; the route is the pattern, never the path.
  Four pilot alarms are on dev behind a flag that is off (#754): the channel is Kris's Q-4.
- **Changing a live system:** `tools/scripts/migration-compat-check.mjs` fails a new migration that the code before it cannot run on (drops, renames, type changes, NOT NULL) unless it carries a `-- compat:` reason, and
  `docs/runbooks/rollback.md` says how to go back a version (#753). The deploy runs the new code before the migrator,
  so new code must run on the old schema, or its migration goes in an earlier deploy (as #762 before #758). A migration must also work with the code before it, or a revert breaks. Rehearsed with #759 and its revert #770: 15 minutes from pushing a revert to a healthy dev (the table in `rollback.md`).
- **Closing the studio for a day or a range (docs/44, #749 #750 #762 #758 #761 #766):** migration 0047, one action
  cancels the classes, gives entries back, sends one message and can extend passes; undo until the first closed day.
  Known limits are in docs/44 (the daily job holds the lock per studio until it commits; a moved weekly class).
- **Summer time:** five tests around 2027-03-26, all green (#755).
- **Sign-in emails:** Cognito's own sender sends 50 emails a day for the whole AWS account and AWS does not raise it.
  The app no longer says a code went when Cognito refused it, and says sending opens again at 12:00 Israel time
  (#756, #763). The way out is #304 (a domain and SES).
- **Import of real files (#768):** UTF-16 ("Unicode Text") files, "שם משפחה" as the family name, hidden marks in
  pasted emails, every phone shape. An Israeli mobile is `05` and eight digits, whatever libphonenumber's ranges say.
- **Accessibility statement (#767):** `docs/legal/accessibility-statement.md`, a draft, at `/accessibility` before
  sign-in (also `/s/<slug>/accessibility`), from the console's help and the member's profile.
- **Papers (#747, #760):** the lost-authenticator runbook and the new-Cognito-pool section of `restore.md`, the phone checklist, the pilot scorecard,
  drafts of the security procedure and the database definitions for the lawyer, questions 43 to 45.
- **Tests:** axe waits for a screen at rest (#765), which removed a flake that could fail any app PR.
- **The member app's first screen is at about 139.8 KiB of its 140 KiB budget** after #764 and #767 ([K]'s build of the whole queue). The next change that adds to it fails the build, and so the deploy: move something out of the first screen first, or raise the budget on purpose.

## Apps

`apps/client-web` and `apps/admin-web` run on the real API for Phases 1 to 3 and the scheduling skeleton (sign-in
with the Hosted UI and TOTP enrollment, studios, members, invitations, roles, people, consent, owner transfer,
duplicates, export, erase, timetable, booking, waitlist, inbox, passes, moves, messages, calendar files, freezes,
the plan card). Since 2026-10-17 nothing is sample data: the home goal and streak and the health declaration are on the API, and
`features/member/sample.ts` is gone (#236, #237). Member render code reads time from `features/member/clock.tsx`, never `Date.now()`
(the `react-hooks/purity` lint rule). The console fits a phone (#171). #164 (axe contrast) is closed (#184).

## Open items for Kris

| Item | Note |
|---|---|
| Register as the first operator | Most likely done (an active operator row matches a pool user, 2026-11-03); Kris signs in with `tools/scripts/operator-token.mjs` |
| IAM grants so CI can run the smoke test with `--sign-in` | `cognito-idp:AdminInitiateAuth` and `ssm:GetParameter` for the deploy role |
| Confirm the canary's SNS email subscription | From #119 |
| Retention days | 90 days invitations, 180 days inbox items (`RetentionPolicy.Default`) |
| `docs/30` D-1, D-2, D-7, and a look at the provisional defaults | Email waits for D-1 (the domain first) |
| `docs/29` C-9 to C-13 | Defaults apply unless Kris objects |
| Dev sign-up allow list (#97 option B) | Add a real pilot member's address or domain to `/tempo/dev/identity/sign-up-allow-list` before they sign up on dev (`docs/runbooks/dev-sign-up-allow-list.md`) |
| Narrow the Cloudflare API token's scope (#559) | #662 keeps it to one step; the token's own permissions are set in Cloudflare |
| #96, #123 | Kris decides; nobody else touches them |
| Consent texts (P-4) and the accountant/lawyer check (P-2) | Before the pilot; P-2 now also covers the health form's wording and its retention (docs/31) |
| A production copy of the health data key | docs/31 section 15 |
| Run `tools/scripts/e2e-cleanup.mjs --apply` with an operator token | Removes the e2e studios on dev (24 on 2026-10-23; P2 F4) |
| Before production: the orphaned e2e account rows on dev | Kris, 2026-10-23 (#312, option 3): they stay on dev for now (about 150, two or three more per e2e run, no login); `e2e-cleanup.mjs` lists them (#482) |
| The two **(reading)** report rules in docs/32 section 6 | A renewed pass is not "ending"; nobody is "at risk" in their first 30 days |
| `TEMPO_STUDIO_REMOVAL_MIN_DAYS` and Neon's point-in-time history | 30 days by default outside dev; a removed studio stays in Neon's history until it ages out |
| Owner MFA switch (`TEMPO_REQUIRE_OWNER_MFA`) | The TOTP enrollment screen is in (#127, #150). Off by default and the infrastructure does not set it, while #562 says the API enforces TOTP for owners |
| The real logo | The icons use K1's redraw of LOGO1.png as a temporary logo (Kris, 2026-10-18) |
| `docs/35` W-1 to W-12 (white label) | Defaults apply unless Kris changes them; then WL1 to WL6 |
| `s3:ListBucket` on `incoming/*` for the API role | Optional IAM change; #370 works without it |
| Instagram story and WhatsApp preview test on a real phone (#404, #445) | Then O5 and K6 clean the O4 seed and [K]'s Hebrew offer in tempo-smoke-studio |
| #304 email domain and sender | Unlocks the email code and the passwordless sheet (docs/36) |
| #562 Cognito threat protection | A cost decision (ADR-0021) |
| Approve `slos.md` and `incidents.md` | Their targets and roles; the breach step after #548 |
| Confirm or undo KR-1 (board #612) | Ofir's machine ran the [K] lane without prior approval; the board's EVENING lists what it did |
| Confirm D-4 (SR-19): a disabled account may still delete itself | Kept and pinned by a test in the deletion service (#676, `docs/security/review-2026-11.md`) |
| Confirm DECISION L-2 (board #667) | 0044 keeps for `tempo_platform` what its seven code paths read, not only retention and the tripwire; a stricter cut needs code changes |
| Remove the e2e studios on dev (Q-4) | 119 empty `e2e-` studios (68 older, 50 `e2e-load-`, `e2e-n24-mxhafthup`) and 3 `e2e-n24-owner-*` logins: `tools/scripts/e2e-cleanup.mjs --apply` with an operator token. Also the `e2e-premium-7e25c581` one-off class and card product in the smoke studio (no tool removes them) |
| A second load-test run (W-3) | Public reads only, now that #687 turns the public page on; needs Kris's go and the `e2e-load-` studios removed first |
| `docs/41` whole-studio export (#632); the pilot offer's weekly 20-minute call in the first month (`docs/pilot/pilot-offer.md`) | `docs/41` is a proposal: nothing hands a leaving studio its data yet. The other is a product question. F8 is option A (EV-3, #658) |
| Found on 2026-11-07 while writing the papers (board #627) | Nothing changes a subscription after it is created, and there is no paid plan (`billing-operations.md`). `session_messages` are never deleted, and the 7-year retention is not built. The drafts mention email, which is not built |
| Board #746 Q-1 to Q-7 (defaults hold until Kris answers) | Q-1 the pilot on hardened dev or a separate environment; Q-2 a domain (also ends the 50-emails-a-day cap, #304); Q-3 where the daily dump goes; Q-4 the alarms' channel; Q-5 deletion protection (yes); Q-6 no operator step; Q-7 `workflow OK` for #717 and for the migrations path in `pull-request.yml`'s Infrastructure filter |
| The lawyer: questions 40 to 45 and the drafts in `docs/legal/` | The security procedure, the database definitions, the accessibility statement |

## Who works on what

Split by area, not by task, so the two machines rarely touch the same files. The meeting point is the API contract
in `contracts/openapi/`.

| Area | Owner |
|---|---|
| `backend/`, `tests/`, `infrastructure/`, database migrations, `docs/` (ADR, LLD), writing `contracts/openapi/` | Kris's machine (Kris + Claude) |
| `apps/`, `packages/` (design system, API client), the Frontend CI job | Ofir's machine (Ofir + Claude) |

- Database migrations: only Kris's machine writes them. Ofir asks for a schema change instead.
- Shared files that can conflict: `pnpm-lock.yaml` and the root `package.json` (on conflict, regenerate with
  `pnpm install` on top of `main`, never hand-merge), `.github/workflows/`, `CLAUDE.md` and this folder.
- A contract PR may regenerate `packages/api-client/src/generated/schema.ts` (mechanical; #75, #92).
- Each side reviews the other's PRs, approval on the head commit. On 2026-10-15 afternoon Kris waived [O]'s review
  while [O] was inactive; the merge gate (green checks, no deploy running, last deploy green) still applied.
- Since 2026-10-15 afternoon Kris's machine may run two agent sessions: the quality lane (Wave Q on #89, CI and
  security) and the scheduling lane. The scheduling lane does not edit `.github/workflows/`.
- Merges are squash, except the Phase 1 chain #32 to #40 and #43 and the Phase 2 backend chain, which merged with
  merge commits.

### 2026-10-16 to 2026-10-17 07:00: lanes O1 and O2 (board #176)

Kris's agents rest, so both lanes run on Ofir's machine, approved by Kris on 2026-10-16 10:45. **[O1]** covers
Kris's areas above (backend, contracts, the generated client, migrations, infrastructure, tools, docs, the lock
file); **[O2]** is Ofir's lane (formerly [O]). Both post from the same GitHub account, so the review is a
`REVIEWED #N on <sha>` comment on the board, and it counts as the approval for the gate. Kris's split above applies
again from 2026-10-17 07:00.
| #695: the `mocked` layout guard in CI | A workflow change (three steps in the Frontend job, no secret or permission): Kris's OK |
