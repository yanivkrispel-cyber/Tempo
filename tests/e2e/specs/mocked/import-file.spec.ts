import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { e2eRoot } from "../../support/env";
import { mockedSlug, origins } from "../../support/mocked-console";
import { serveOwner } from "../../support/mocked-owner";
import { settle } from "../../support/screens";

// Board #746, O2-1: Excel's "Unicode Text" (UTF-16, tabs) read by a real browser, and the check's answers on screen.
// console-axe sees the import page only before a file is picked. Every name and number is made up.
const list = [
  ["שם", "שם משפחה", "מס' טלפון", "כתובת אימייל"],
  ["מאיה", "דמו", "050-2345678", "maya@example.com"],
  ["רון", "ניסיון", "9.72502E+11", ""],
  ["מאיה", "דמו", "972502345678", ""],
];
const unicodeText = Buffer.from(`\uFEFF${list.map((row) => row.join("\t")).join("\r\n")}\r\n`, "utf16le");

test("a Unicode Text file from Excel reads, and every refused row says why (1280, 390)", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({ locale: "he-IL", timezoneId: "Asia/Jerusalem" });
  await serveOwner(context);
  let sent: { rows: unknown[] } | undefined;
  await context.route("**/people/import", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent = route.request().postDataJSON() as typeof sent;
    await route.fulfill({
      json: {
        dryRun: true,
        importId: null,
        totals: { rows: 3, valid: 1, created: 0, exists: 0, duplicateInFile: 1, invalid: 1 },
        rows: [
          { line: 2, outcome: "valid", possibleDuplicate: false },
          { line: 3, outcome: "invalid", field: "phone", code: "phone.invalid", possibleDuplicate: false },
          { line: 4, outcome: "duplicate_in_file", duplicateOfLine: 2, possibleDuplicate: false },
        ],
      },
    });
  });
  const page = await context.newPage();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${origins["admin-web"]}/o/${mockedSlug}/people/import`);
    await page
      .getByLabel("בחירת קובץ")
      .setInputFiles({ name: "members.txt", mimeType: "text/plain", buffer: unicodeText });
    await page.getByRole("button", { name: "בדיקת 3 השורות" }).click();
    await expect(page.getByText(/^אקסל קיצר את המספר/)).toBeVisible();
    await expect(page.getByRole("table", { name: "התוצאה לכל שורה" }).getByText("רון ניסיון")).toBeVisible();
    expect(sent!.rows[0]).toEqual({
      line: 2,
      givenName: "מאיה",
      familyName: "דמו",
      phone: "050-2345678",
      email: "maya@example.com",
    });
    await settle(page);
    await expectNoSeriousA11yViolations(page, testInfo, `admin-web import results ${width}`);
    if (process.env.E2E_SCREENSHOTS) {
      await page.waitForTimeout(500);
      const file = `import-results-${width}.png`;
      await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file), fullPage: true });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await context.close();
});
