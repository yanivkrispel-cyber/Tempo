import { join } from "node:path";
import { devices, expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { e2eRoot } from "../../support/env";
import {
  memberAccount,
  mockedSlug,
  origins,
  ownerAccount,
  serveApp,
  type MockedApp,
} from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";

// docs/43 section 2 (N-1 to N-3): nothing of either app opens before the current terms are accepted, by a link as by
// the front door, and one tap opens the page that was asked for. In a real browser, with the production build.

const accept = "קראתי ואני מסכים/ה";
const widths = [
  ["390", { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } }],
  ["1280", { viewport: { width: 1280, height: 900 } }],
] as const;
const apps: { app: MockedApp; path: string; inside: string }[] = [
  { app: "client-web", path: "/bookings", inside: "/me/bookings" },
  { app: "admin-web", path: `/o/${mockedSlug}/people`, inside: "/people" },
];

const picture = (page: Page, name: string) =>
  process.env.E2E_SCREENSHOTS
    ? page.screenshot({ path: join(e2eRoot, "test-results", "screens", `${name}.png`) })
    : undefined;

for (const { app, path, inside } of apps)
  for (const [width, device] of widths)
    test(`${app}: the terms hold the app shut, and accepting opens the page asked for (${width})`, async ({
      browser,
    }, testInfo) => {
      const data = mockedData(Date.now());
      const account = app === "admin-web" ? ownerAccount() : memberAccount();
      const version = account.terms.currentVersion;
      let terms: unknown = { currentVersion: version, accepted: false, acceptedAt: null };
      const calls: string[] = [];
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      await serveApp(context, app, async (route, url, method) => {
        const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
        calls.push(`${method} ${key}`);
        if (key === "/session") return route.fulfill({ json: { ...account, terms } });
        if (key === "/me/terms/accept") {
          expect(route.request().postDataJSON()).toEqual({ version });
          terms = { currentVersion: version, accepted: true, acceptedAt: new Date().toISOString() };
          return route.fulfill({ json: terms });
        }
        if (url.endsWith(".webmanifest"))
          return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
        await route.fulfill({ json: (key in data ? data[key as MockedPath]() : null) ?? { items: [] } });
      });
      const page = await context.newPage();
      await page.goto(`${origins[app]}${path}`);

      const button = page.getByRole("button", { name: accept });
      await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
      await expect(page.getByRole("heading", { level: 1 }), "a title wears no focus ring").toHaveCSS(
        "box-shadow",
        "none",
      );
      await expect(button).toBeInViewport();
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(["תנאי השימוש", "מדיניות הפרטיות"]);
      await expect(page.getByRole("navigation")).toHaveCount(0);
      const sideways = await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      });
      expect(sideways, "the page does not scroll sideways").toBeLessThanOrEqual(0);
      await picture(page, `terms-${app}-${width}`);
      await expectNoSeriousA11yViolations(page, testInfo, `${app} terms ${width}`);
      // The button stays in view at the end of the text too, and no studio data was read behind it.
      await page.getByRole("heading", { level: 3 }).last().scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
      expect(calls.filter((call) => call !== "POST /session" && !call.endsWith(".webmanifest"))).toEqual([]);

      await button.click();
      await expect(button).toHaveCount(0);
      await expect(page).toHaveURL(`${origins[app]}${path}`);
      await expect.poll(() => calls).toContain(`GET ${inside}`);
      await expect(page.getByRole("navigation").first()).toBeVisible();
      // The button is gone with its screen: the focus goes to the title of the page that opened, and it is in view.
      await expect(page.locator("h1").first()).toBeFocused();
      await expect(page.locator("h1").first()).toBeInViewport();
      await expect(page.locator("h1").first()).toHaveCSS("box-shadow", "none");

      // The acceptance is the login's: the next visit asks nothing.
      await page.reload();
      await expect(page.getByRole("navigation").first()).toBeVisible();
      await expect(button).toHaveCount(0);
      await context.close();
    });
