# Dev load test (#300)

`tools/scripts/load-test.mjs` puts a pilot-sized load on dev: many studios, many members, bookings and
cancellations in parallel, the staff and public reads. It was written on board #667 (O2-4) and **ran once, on 2026-12-10** (numbers at the end). Kris
held it on 2026-12-08 (N-3). Every run needs Kris's go, because its Neon compute
counts against the Free plan's 100 CU-hours a month that both developers share.

The small test that already ran is `tools/scripts/booking-load-test.mjs` (60 requests, one studio). This one is the
"full test" that `production-readiness.md` section 10 waits for, sized for dev, not for a production-like stage.

## Limits

They are enforced in `tools/scripts/lib/load-test.mjs` and pinned by its test (CI runs it).

| Limit | Value | Why |
| --- | --- | --- |
| Studios | at most 50, `e2e-load-01` to `e2e-load-50` | Kris's ceiling (board #667) |
| Members | at most 1,500 (30 a studio), `e2e-load-sNN-mNN@example.com` | Kris's ceiling |
| Owners | 17, `e2e-load-owner-NN@example.com` | `organization.creation_limit`: 3 studios an account |
| Parallel requests | steps of 5, 10, 20 and 30, each under 40 | the API function's reserved concurrency on dev is 40 |
| Neon compute | stop at 35% of the period's 100 CU-hours | the same rule as `perf-big` (S-5); read before every 5 studios and every step |
| Names | every write passes `assertLoadName`: only `e2e-load-…` | nothing outside the test is ever touched |

No reading of Neon's usage is a stop too. The script exits with code 3 and says to run the cleanup.

## Cost

$0. The owners are Cognito users inside the free tier, the requests (about 7,700 in all: 3,300 to seed, 2,600 in the
steps, 1,800 to clean up) are inside the Lambda and API Gateway free tiers, and nothing new is deployed. The real cost
is Neon compute: the database stays awake for the whole run, about an hour at the dev compute size. Expect 1 to 3
points of the monthly allowance; the 35% stop is the guard if that estimate is wrong.

## Before

1. Kris's go, in writing (a board comment or the chat).
2. Neon is below 25%: `node tools/scripts/load-test.mjs plan` prints the usage and the plan, and writes nothing.
3. The dev sign-up allow list keeps `@example.com` (`dev-sign-up-allow-list.md`). The owners are made with
   `admin-create-user`, so they pass anyway.
4. Nothing else heavy runs on dev: no e2e suite, no perf numbers, no deploy in progress.
5. `aws sso login --profile tempo` on the machine that runs it.

## Run

From the repository root, one phase at a time; read the output before the next one.

```sh
node tools/scripts/load-test.mjs plan                 # reads only
node tools/scripts/load-test.mjs seed --apply         # 17 owners, 50 studios, a class type, a card, 2 classes and 30 members each
node tools/scripts/load-test.mjs run --apply          # the steps
node tools/scripts/load-test.mjs cleanup --apply      # always, also after a stop
```

`seed` picks up where it stopped: a studio that exists is skipped. `--studios 10` makes a smaller test (owners and
members scale with it). Passwords are made fresh in each process and never written down.

**The steps.** Each step starts that many workers at once. A worker does 10 rounds of: book a member into one of
its studio's classes, read the staff timetable, read the public timetable (no sign-in), and cancel the booking. Every
booking is cancelled, so the cards keep their entries and a run can repeat. After each step the script prints, per
kind of request, p50, p95 and max in milliseconds, how many were throttled (503: the function's concurrency; 429:
the stage's 50 a second with a burst of 100) and how many failed otherwise.

## Read the numbers

- **The acceptance in `production-readiness.md`:** p95 under 1 s, where throttling starts, the Neon compute used.
- A **failed** count above zero is a bug to file (`qa` or `perf`), with the step and the request kind. Throttling is
  not a failure: note the first step where it appears.
- Cold starts land in the first step's max. Compare p95, not max.
- Write the numbers into `production-readiness.md` section 10, with the date and `main`'s commit.

## After

1. `cleanup --apply`: it cancels every class (entries come back), erases every `e2e-load-` member, archives the
   cards and deletes the 17 owners.
2. The 50 studios stay, empty. Studios cannot be deleted through the API: they go on Kris's list for the operator's
   `tools/scripts/e2e-cleanup.mjs --apply`, which removes studios whose slug starts with `e2e-`.
3. Read Neon's usage once more (`plan`) and write the difference next to the numbers.

## First run (2026-12-10, Kris's go in the chat, `main` `7cbea02`)

50 studios, 1,500 members, steps 5, 10, 20 and 30. Times in ms, p50 / p95 / max; "throttled" is 429 or 503.

| Step | Book | Cancel | Staff timetable | Throttled |
| --- | --- | --- | --- | --- |
| 5 | 200 / 3,789 / 3,820 | 178 / 410 / 717 | 131 / 346 / 371 | none |
| 10 | 184 / 451 / 3,144 | 145 / 376 / 3,014 | 141 / 348 / 3,183 | none |
| 20 | 181 / 484 / 3,109 | 156 / 368 / 474 | 136 / 350 / 3,412 | public reads only (80 of 200) |
| 30 | 69 / 425 / 3,482 | 131 / 345 / 447 | 69 / 267 / 366 | 177 of 300 bookings, 181 of 300 staff reads |

- **No failure** in bookings, cancellations or staff reads. p95 is under 1 s from step 10 on; step 5's p95 is the cold
  start (about 3.8 s, the 3 s maxima later are new Lambda instances).
- **Throttling starts at 30 parallel workers** (and at 20 for the fast public reads): the stage's 50 requests a second.
- **The public timetable was not measured:** every read answered 404 `studio.not_found`, because the seed did not turn
  the public page on. Fixed here: the seed turns it on.
- **The first clean-up stopped** at 403 `person.erase_self`: it tried to erase the owner's own person row. Fixed here:
  it erases only `e2e-load-sNN-mNN` members (`isLoadMember`). The second clean-up finished: 50 studios emptied, 17
  owners deleted.
- **Neon:** 11.7% before, and the reading stayed at 11.7% during the whole run; 11.9% about an hour after. Neon's
  project usage lags, so the 35% stop sees a run only after it. The test itself used about 0.2 points.

**A second run** needs the 50 `e2e-load-` studios removed first (operator token, `e2e-cleanup.mjs --apply`): their
owners are deleted, and a new owner cannot reuse the slugs.
