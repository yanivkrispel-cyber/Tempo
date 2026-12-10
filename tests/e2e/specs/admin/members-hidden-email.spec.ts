import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { hasSession, noSessionMessage, sessionStatePath, studioSlug } from "../../support/env";

test.skip(!hasSession(sessionStatePath), noSessionMessage);

// #657: since migration 0042 (#631) the API gives a removed or suspended member an empty email. The browser adds one
// made-up suspended member with no display name to the real list, so nothing is written to dev.
const hidden = {
  id: "0199e5a1-0000-7000-8000-000000000657",
  userAccountId: "0199e5a1-0000-7000-8000-000000000658",
  email: "",
  displayName: null,
  role: "client",
  roles: [{ id: "00000000-0000-7000-8000-000000000004", key: "client", displayName: "לקוח", isSystem: true }],
  personId: null,
  status: "suspended",
  joinedAt: "2026-11-02T08:00:00Z",
  version: "1",
};

for (const width of [360, 390, 1280]) {
  test(`a member with no name and a hidden email at ${width} px (#657)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 360 ? 780 : width === 390 ? 844 : 900 });
    await page.route(/\/api\/v1\/organizations\/[^/]+\/members(\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const body = (await response.json()) as { items: unknown[]; nextBefore: string | null };
      await route.fulfill({ response, json: { ...body, items: [...body.items, hidden] } });
    });

    await page.goto(`/o/${studioSlug}`);
    const table = page.getByRole("table", { name: "חברי הסטודיו" });
    await expect(table).toBeVisible();
    const row = table.getByRole("row").filter({ hasText: "מושעה" }).last();
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`members-${width}.png`), fullPage: true });
    await row.screenshot({ path: testInfo.outputPath(`row-${width}.png`) });

    await expect(row.getByRole("cell", { name: "ללא שם", exact: true })).toBeVisible();
    await expect(row.getByText("מוסתר")).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `members with a hidden email, ${width} px`);

    // D15: nothing runs past the screen's edge.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
