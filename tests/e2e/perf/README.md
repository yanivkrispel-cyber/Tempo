# Performance scripts

Plain Node scripts on Playwright, outside the test runner. They measure the deployed dev apps on Cloudflare Pages
on a mid-range phone profile (Pixel 7, Slow 4G, CPU slowed 4x). They're for comparing before and after a change,
not a CI gate.

| Script                       | What it measures                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `screens-perf.mjs [outFile]` | Each key screen of both apps, first and repeat visit: FCP, LCP, CLS, API calls, JS bytes. `PERF_RUNS` (default 3) |
| `inp.mjs`                    | Tap responsiveness (Event Timing, what INP reports) on the member tabs and the console menu                       |
| `cls-debug.mjs`              | Which elements shift during load on one screen                                                                    |

`baseline-2026-10-20.json` is the baseline from the perf audit of 2026-10-20 (3 runs per screen).
`baseline-2026-10-25.json` (screens) and `baseline-2026-10-25-inp.json` (taps) are the "before" of board #511, on
`main` `ee17780`. The "after" of boards #511 and #523 is `after-2026-10-26.json` (screens) and
`after-2026-10-26-inp.json` (taps), on `main` `4cb7dcd`, with both waves of #523 deployed.
The "after" of board #530 is `after-2026-10-27.json` and `after-2026-10-27-inp.json` (the median of 3 tap runs), on
`main` `b198e59`, with the member app's time zone from the session, the tab prefetch and the referral card's read.
The "after" of board #612 is `after-2026-11-06.json` and `after-2026-11-06-inp.json` (the median of 3 tap runs), on
`main` `f903c0a`. From this file on, each screen also has `preflights` and `preflightMs` (CDP, `docs/39`).
The "after" of board #667 is `after-2026-12-09.json`, on `main` `70f9406`, measured from Ofir's machine: the HTML's
TTFB was about 620 ms against about 270 ms on 2026-11-06 on every screen, so compare FCP-to-LCP and API times, not
the first visit's totals (#683; Today's layout shift is #682).

The "after" of board #686 is `after-2026-12-10.json`, on `main` `0e93b32` (#682's fix deployed), from Kris's machine
with the warm-up below: Today's CLS 0.002 with the live card in 2 of 3 runs, `member/bookings` back to 2,348 ms.

The "after" of board #708 is `after-2026-12-24.json`, on `main` `359ce6d`, from Kris's machine: no layout shift left
(#701). The home's LCP waits for its one read since then, about 260 ms later than on 2026-12-10.

From board #686 on (#683), `screens-perf.mjs` first visits every screen once, unthrottled and unmeasured, so the
measured runs meet warm functions and an awake database (`PERF_WARM=0` skips it). `apiDone` leaves out the studio's
`manifest.webmanifest`, which no screen waits for; `apiDoneWithManifest` is the old measure, the one the files before
#686 hold, so compare like with like.

They need `.auth/smoke-user.json` signed in on the **deployed** apps. `screens-perf.mjs` checks the state first: when
it holds no session for the two pages.dev origins (it was saved on the local Vite servers, or there is none), it runs
the sign-in project against them itself (`E2E_ADMIN_URL` / `E2E_CLIENT_URL`, so Playwright starts no local server).
A run in which any screen ends on `/login`, `/auth/...` or the Hosted UI writes no file and exits 1. The other two
scripts still need the state made by hand:

```sh
E2E_ADMIN_URL=https://tempo-studio-console.pages.dev E2E_CLIENT_URL=https://tempo-members.pages.dev \
  npx playwright test --project=sign-in
node perf/screens-perf.mjs perf/result.json   # from tests/e2e
```

`.auth/` holds tokens and is ignored by git.
