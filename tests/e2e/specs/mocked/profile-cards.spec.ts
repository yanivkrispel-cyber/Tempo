import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { e2eRoot } from "../../support/env";
import { memberAccount, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";
import { settle } from "../../support/screens";

// The profile's cards that end in buttons (friends, bring a friend): a button never touches the text beside it.
for (const width of [390, 1280])
  test(`profile: the friends' cards keep their buttons apart from their text (${width})`, async ({ browser }) => {
    const data = mockedData(Date.now());
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      locale: "he-IL",
      timezoneId: "Asia/Jerusalem",
    });
    await serveApp(context, "client-web", async (route, url) => {
      if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
      const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "") as MockedPath;
      await route.fulfill({ json: key in data ? data[key]() : { items: [] } });
    });
    const page = await context.newPage();
    await page.goto(`${origins["client-web"]}/profile`);
    await expect(page.getByRole("button", { name: "יצירת קוד לחברה" })).toBeVisible();
    await settle(page);
    if (process.env.E2E_SCREENSHOTS)
      await page.screenshot({
        path: join(e2eRoot, "test-results", "screens", `profile-cards-${width}.png`),
        fullPage: true,
      });
    for (const card of ["buddies", "referral"]) {
      const tight = await page.locator(`section[aria-labelledby="${card}"]`).evaluate((section) => {
        const parts = [...section.children].map((part) => ({
          name: part.textContent!.trim().slice(0, 30),
          // A row keeps its own space inside it, and a title belongs with the line under it.
          loose: part.matches("h2, p, .tp-setting"),
          box: part.getBoundingClientRect(),
        }));
        const under = parts.flatMap((part, n) => {
          const above = parts[n - 1];
          return above && !part.loose && part.box.top - above.box.bottom < 10 ? [`${above.name} / ${part.name}`] : [];
        });
        const last = parts.at(-1)!;
        return section.getBoundingClientRect().bottom - last.box.bottom < 14
          ? [...under, `${last.name} / edge`]
          : under;
      });
      expect.soft(tight, `${card}: nothing touches a button`).toEqual([]);
    }
    await context.close();
  });
