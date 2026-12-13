/* global window, PerformanceObserver */ // addInitScript and evaluate bodies run in the browser
import { devices, expect, test, type Route } from "@playwright/test";
import {
  consoleBuild,
  delay,
  mockedMembershipId,
  mockedOrigin,
  mockedSlug,
  ownerAccount,
  serveConsole,
} from "../../support/mocked-console";

// #682: Today's layout shift rose from 0.027 to 0.318 on dev between 2026-11-06 and 2026-12-09 with no change to the
// screen's code. The seventh API call of the slow runs (`sessions/:id/spots`) shows why: the smoke studio had a class
// within 90 minutes, so the live card appeared at the top of the page once the day's classes arrived, after the sales
// and occupancy cards were already on screen, and pushed them down. Here the day's classes answer last, with a class
// that starts in half an hour, and the page must not move by more than 0.1 while it loads.

const minute = 60_000;

interface Shift {
  value: number;
  hadRecentInput: boolean;
}

function jerusalemDate(at: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(at);
}

function api(now: number, sessionsAfterMs: number, soon: boolean) {
  const today = jerusalemDate(now);
  const live = {
    id: "00000000-0000-4000-8000-0000000000a1",
    localDate: today,
    startsAt: new Date(now + 30 * minute).toISOString(),
    endsAt: new Date(now + 90 * minute).toISOString(),
    classType: {
      id: "00000000-0000-4000-8000-0000000000b1",
      name: "פילאטיס מכשירים",
      category: "pilates",
      color: "sage",
    },
    instructor: { membershipId: mockedMembershipId, displayName: "Dana Owner" },
    room: { id: "00000000-0000-4000-8000-0000000000c1", name: "חדר גדול", spotSelection: true },
    capacity: 12,
    bookedCount: 9,
    waitlistCount: 1,
    status: "scheduled",
    version: "1",
  };
  const later = {
    ...live,
    id: "00000000-0000-4000-8000-0000000000a2",
    startsAt: new Date(now + 5 * 60 * minute).toISOString(),
    endsAt: new Date(now + 6 * 60 * minute).toISOString(),
  };
  return async (route: Route, path: string, method: string) => {
    const json = (body: unknown) => route.fulfill({ status: 200, json: body });
    if (path === "/api/v1/session" && method === "POST") return json(ownerAccount());
    const rest = path.replace(/^\/api\/v1\/organizations\/[^/]+/, "");
    if (rest === "/sessions") {
      await delay(sessionsAfterMs);
      return json({ items: soon ? [live, later] : [later] });
    }
    if (rest === "/insights/sales") {
      await delay(300);
      return json({
        month: today.slice(0, 7),
        timeZone: "Asia/Jerusalem",
        soFarAgorot: 1_250_000,
        previousToDateAgorot: 1_100_000,
        forecastAgorot: 2_400_000,
        passesSold: 14,
        unpricedCount: 0,
        days: [1, 2, 3, 4, 5].map((day) => ({ day: `${today.slice(0, 8)}0${day}`, cumulativeAgorot: day * 250_000 })),
      });
    }
    if (rest === "/insights/occupancy") {
      await delay(300);
      return json({
        weekStart: today,
        timeZone: "Asia/Jerusalem",
        places: 40,
        capacity: 60,
        previousPlaces: 35,
        previousCapacity: 60,
        cells: [],
      });
    }
    if (/\/sessions\/[^/]+\/spots$/.test(rest)) {
      await delay(200);
      return json({ sessionId: live.id, spotSelection: true, mirrorFront: false, spots: [] });
    }
    // Suggestions, the activity feed, notifications and anything else Today does not need: an empty list.
    await delay(300);
    return json({ items: [] });
  };
}

for (const [name, device, soon] of [
  ["Pixel 7", devices["Pixel 7"], true],
  ["1280", { viewport: { width: 1280, height: 900 } }, true],
  ["Pixel 7", devices["Pixel 7"], false],
] as const) {
  const what = soon ? "a class starting soon" : "no class soon";
  test(`Today does not shift while it loads, the day with ${what} arriving last (${name})`, async ({ browser }) => {
    test.setTimeout(180_000);
    consoleBuild();
    const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
    await serveConsole(context, api(Date.now(), 1_200, soon));
    await context.addInitScript(() => {
      const shifts: Shift[] = [];
      (window as unknown as { __shifts: Shift[] }).__shifts = shifts;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) shifts.push(entry as unknown as Shift);
      }).observe({ type: "layout-shift", buffered: true });
    });
    const page = await context.newPage();
    await page.goto(`${mockedOrigin}/o/${mockedSlug}/today`);
    // The live card when a class starts within 90 minutes; otherwise the later class in the day's list.
    await expect(page.getByRole("heading", { name: "פילאטיס מכשירים", level: 2 })).toBeVisible({ visible: soon });
    await expect(page.getByRole("heading", { name: "היום בסטודיו" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "מכירות החודש" })).toBeVisible();
    await page.waitForTimeout(1_500);
    const cls = await page.evaluate(() =>
      (window as unknown as { __shifts: Shift[] }).__shifts
        .filter((shift) => !shift.hadRecentInput)
        .reduce((sum, shift) => sum + shift.value, 0),
    );
    console.log(`Today, ${name}, ${what}: layout shift ${cls.toFixed(3)}`);
    expect(cls).toBeLessThan(0.1);
    await context.close();
  });
}
