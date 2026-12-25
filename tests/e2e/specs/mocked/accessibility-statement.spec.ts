/* global window */ // addInitScript bodies run in the browser
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { expectDialogReads } from "../../support/dialogs";
import { e2eRoot } from "../../support/env";
import { mockedSlug, origins, serveApp } from "../../support/mocked-console";
import { serveOwner } from "../../support/mocked-owner";
import { settle } from "../../support/screens";

// The accessibility statement (board #746, O1-2): its own page in the member app, open before signing in, and the
// console's help screen, at 390 and 1280. visitor-axe.spec.ts also reads the page with the other pages before sign-in.

test("member: the statement's page reads before signing in (390, 1280)", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ locale: "he-IL", timezoneId: "Asia/Jerusalem", reducedMotion: "reduce" });
  await serveApp(context, "client-web", (route) => route.fulfill({ status: 401, json: {} }));
  await context.addInitScript(() => window.localStorage.removeItem("tempo.client-web.session"));
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origins["client-web"]}/accessibility`);
  await expect(page.getByRole("heading", { level: 1, name: "הצהרת נגישות" })).toBeVisible();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await settle(page);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), "no sideways scroll").toBe(width);
    await expectNoSeriousA11yViolations(page, testInfo, `client-web accessibility ${width}`);
    if (process.env.E2E_SCREENSHOTS)
      await page.screenshot({
        path: join(e2eRoot, "test-results", "screens", `accessibility-member-${width}.png`),
        fullPage: true,
      });
  }
  expect(errors, "no script error").toEqual([]);
  await context.close();
});

test("console: the help screen opens the statement (390, 1280)", async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
    reducedMotion: "reduce",
    hasTouch: true,
  });
  await serveOwner(context);
  const page = await context.newPage();
  await page.goto(`${origins["admin-web"]}/o/${mockedSlug}/help`);
  await settle(page);
  await page.getByRole("button", { name: "הצהרת נגישות" }).click();
  const dialog = page.getByRole("dialog", { name: "הצהרת נגישות" });
  await expect(dialog.getByRole("heading", { level: 3 }).first()).toBeVisible();
  await expectDialogReads(page, testInfo, "admin-web accessibility", dialog);
  await context.close();
});
