import { devices, expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { memberAccount, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";

// #711: axe met the member home's next class only on a dev run that had one booked. Here every member screen has data
// (a booked class, passes, progress, messages) and gets the same check on every app change, at a phone's width.

const now = Date.now();
const bookable = mockedData(now)["/sessions"]().items[2]!;
const screens = [
  ["home", "/"],
  ["book", "/book"],
  ["class", `/classes/${bookable.id}`],
  ["bookings", "/bookings"],
  ["inbox", "/inbox"],
  ["milestone", "/milestone/10"],
  ["profile", "/profile"],
  ["notifications", "/profile/notifications"],
  ["health", "/profile/health"],
] as const;

for (const [name, path] of screens)
  test(`member ${name}: axe finds nothing serious (390)`, async ({ browser }, testInfo) => {
    const data = mockedData(now);
    const context = await browser.newContext({
      ...devices["Pixel 7"],
      viewport: { width: 390, height: 844 },
      locale: "he-IL",
      timezoneId: "Asia/Jerusalem",
    });
    const unknown = new Set<string>();
    await serveApp(context, "client-web", async (route, url, method) => {
      if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
      if (url.endsWith(".webmanifest"))
        return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
      if (url.endsWith(`/sessions/${bookable.id}`)) return route.fulfill({ json: bookable });
      const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "") as MockedPath;
      const answer = method === "GET" && key in data ? data[key]() : undefined;
      if (answer === undefined || answer === null) unknown.add(`${method} ${key}`);
      await route.fulfill({ json: answer ?? { items: [] } });
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origins["client-web"]}${path}`);
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `client-web ${name}`);
    // White on taupe is the reference image's own pair, kept as it is by the owner's choice (design-system.md).
    expect(await faintTexts(page, ".tp-card--base"), "every text is readable on what is really behind it").toEqual([]);
    expect(errors, "no script error on the screen").toEqual([]);
    expect([...unknown], "every read the screen makes has a made-up answer").toEqual([]);
    await context.close();
  });
