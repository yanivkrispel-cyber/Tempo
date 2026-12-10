import { devices, expect, test } from "@playwright/test";
import {
  delay,
  layoutShifts,
  memberAccount,
  mockedSlug,
  origins,
  ownerAccount,
  serveApp,
  watchLayoutShift,
  type MockedApp,
} from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";

// W-1 (board #686): #682 went unseen for a month because nothing measured Today's layout between two perf runs. Every
// other screen that #684 measures gets the same guard here: its reads answer one after another, in one order and then
// in the reverse one, so whatever arrives late arrives after the rest is on screen, and the page must not move by more
// than 0.1 while it loads. Today has its own spec (today-cls.spec.ts), with its class-starting-soon case.

interface Screen {
  app: MockedApp;
  name: string;
  path: string;
  /** The screen's own reads, which answer late and in turn; anything else answers at once. */
  reads: MockedPath[];
  /** Widths where the screen still shifts, each with its issue: the test is expected to fail there until its fix. */
  known?: { width: "Pixel 7" | "1280"; issue: string }[];
}

const screens: Screen[] = [
  {
    app: "client-web",
    name: "member/home",
    path: "/",
    reads: ["/me/home"],
    known: [{ width: "1280", issue: "#701 (the next-class hero grows 160 px, 0.100)" }],
  },
  { app: "client-web", name: "member/book", path: "/book", reads: ["/sessions", "/booking-policy", "/me/passes"] },
  { app: "client-web", name: "member/bookings", path: "/bookings", reads: ["/me/bookings", "/me/notifications"] },
  {
    app: "client-web",
    name: "member/profile",
    path: "/profile",
    reads: ["/me/profile", "/me/passes", "/me/progress", "/me/health-declaration", "/me/buddies", "/me/share-link"],
  },
  { app: "client-web", name: "member/inbox", path: "/inbox", reads: ["/me/notifications"] },
  { app: "admin-web", name: "console/schedule", path: `/o/${mockedSlug}/schedule`, reads: ["/sessions"] },
  { app: "admin-web", name: "console/people", path: `/o/${mockedSlug}/people`, reads: ["/people", "/tags"] },
  { app: "admin-web", name: "console/passes", path: `/o/${mockedSlug}/passes`, reads: ["/pass-products"] },
  {
    app: "admin-web",
    name: "console/reports",
    path: `/o/${mockedSlug}/reports`,
    reads: ["/reports/summary", "/reports/members-at-risk", "/reports/passes-ending", "/reports/sources"],
    known: [{ width: "1280", issue: "#701 (the summary arrives taller than its skeleton, 0.104)" }],
  },
];

// The first read answers after the shell has painted (about 0.5 s here), so late content always meets a painted page.
const first = 1_000;
const step = 700;

for (const screen of screens)
  for (const [width, device] of [
    ["Pixel 7", devices["Pixel 7"]],
    ["1280", { viewport: { width: 1280, height: 900 } }],
  ] as const)
    for (const order of ["in order", "reversed"] as const)
      test(`${screen.name} does not shift while it loads, reads ${order} (${width})`, async ({ browser }) => {
        test.setTimeout(120_000);
        const known = screen.known?.find((entry) => entry.width === width);
        test.fail(Boolean(known), `a known shift: ${known?.issue}`);
        const now = Date.now();
        const data = mockedData(now);
        const reads = order === "in order" ? screen.reads : [...screen.reads].reverse();
        const unknown = new Set<string>();
        const answered = new Set<string>();
        const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
        await serveApp(context, screen.app, async (route, path, method) => {
          if (path === "/api/v1/session" && method === "POST")
            return route.fulfill({ json: screen.app === "admin-web" ? ownerAccount() : memberAccount() });
          if (path.endsWith(".webmanifest"))
            return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
          const key = path.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "") as MockedPath;
          const answer = method === "GET" && key in data ? data[key]() : undefined;
          if (answer === undefined || answer === null) {
            unknown.add(`${method} ${key}`);
            return route.fulfill({ status: 200, json: { items: [] } });
          }
          const turn = reads.indexOf(key);
          await delay(turn < 0 ? 100 : first + turn * step);
          answered.add(key);
          await route.fulfill({ json: answer });
        });
        await watchLayoutShift(context);
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${origins[screen.app]}${screen.path}`);
        await expect.poll(() => screen.reads.filter((read) => !answered.has(read)), { timeout: 30_000 }).toEqual([]);
        await page.waitForTimeout(1_500);
        const { total: shift, moved } = await layoutShifts(page);
        console.log(`${screen.name}, ${width}, reads ${order}: layout shift ${shift.toFixed(3)}`);
        expect(errors, "no script error on the screen").toEqual([]);
        expect([...unknown], "every read the screen makes has a made-up answer").toEqual([]);
        expect(shift, `what moved:\n${moved.join("\n")}`).toBeLessThan(0.1);
        await context.close();
      });
