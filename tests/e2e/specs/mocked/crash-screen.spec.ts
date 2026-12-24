import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { e2eRoot } from "../../support/env";
import { memberAccount, mockedSlug, origins, ownerAccount, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";

// A script error on a screen: in the real build, with an answer the screen cannot draw (board #708).
for (const [app, path, broken] of [
  ["client-web", "/book", "/sessions"],
  ["admin-web", `/o/${mockedSlug}/people`, "/people"],
] as const)
  for (const width of [390, 1280])
    test(`${app}: a crashed screen speaks Hebrew and keeps the menu (${width})`, async ({ browser }, testInfo) => {
      const data = mockedData(Date.now());
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        locale: "he-IL",
        timezoneId: "Asia/Jerusalem",
      });
      await serveApp(context, app, async (route, url) => {
        if (url === "/api/v1/session")
          return route.fulfill({ json: app === "client-web" ? memberAccount() : ownerAccount() });
        const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "").split("?")[0] as MockedPath;
        if (key === broken) return route.fulfill({ json: { items: [null] } });
        await route.fulfill({ json: (key in data ? data[key]() : null) ?? { items: [] } });
      });
      const page = await context.newPage();
      await page.goto(`${origins[app]}${path}`);
      await expect(page.getByRole("heading", { level: 1, name: "משהו השתבש" })).toBeFocused();
      await expect(page.getByText("Unexpected Application Error")).toHaveCount(0);
      await expect(page.getByRole("navigation").first()).toBeVisible();
      await expectNoSeriousA11yViolations(page, testInfo, `${app} crash ${width}`);
      if (process.env.E2E_SCREENSHOTS)
        await page.screenshot({ path: join(e2eRoot, "test-results", "screens", `crash-${app}-${width}.png`) });
      await context.close();
    });
