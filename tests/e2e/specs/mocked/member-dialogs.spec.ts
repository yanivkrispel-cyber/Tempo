import { expect, test, type BrowserContext } from "@playwright/test";
import { expectDialogReads } from "../../support/dialogs";
import { memberAccount, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";
import { settle } from "../../support/screens";

// The member app's dialogs; member-axe.spec.ts opens the screens behind them (board #708).

const now = Date.now();
const sessions = mockedData(now)["/sessions"]().items;
const bookable = sessions[2]!;

const phone = { locale: "he-IL", timezoneId: "Asia/Jerusalem", reducedMotion: "reduce", hasTouch: true } as const;

async function serveMember(context: BrowserContext) {
  const data = mockedData(now);
  let booking: object | null = null;
  await serveApp(context, "client-web", async (route, url, method) => {
    if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
    if (url.endsWith(".webmanifest"))
      return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
    const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
    if (method === "POST" && key === `/sessions/${bookable.id}/bookings`) {
      booking = {
        ...data["/me/bookings"]().items[0]!,
        id: "00000000-0000-4000-8000-000000000999",
        session: bookable,
        status: "booked",
      };
      return route.fulfill({ status: 201, json: booking });
    }
    if (key === `/sessions/${bookable.id}`) return route.fulfill({ json: bookable });
    await route.fulfill({ json: key in data ? data[key as MockedPath]() : { items: [] } });
  });
}

test("member profile: every dialog reads, fits and can be tapped (390, 1280)", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const context = await browser.newContext(phone);
  await serveMember(context);
  const page = await context.newPage();
  await page.goto(`${origins["client-web"]}/profile`);
  await settle(page);
  for (const [title, button] of [
    ["עריכת פרטים", "עריכת פרטים"],
    ["הפרטים שלי", /^הפרטים שלי/],
    ["יעד חודשי", /^יעד חודשי/],
    ["מחיקת החשבון", /^מחיקת החשבון/],
  ] as const) {
    await page.getByRole("main").getByRole("button", { name: button }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await expectDialogReads(page, testInfo, `client-web ${title}`, dialog);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await context.close();
});

test("member booking: the sheet and its confirmation read, fit and can be tapped (390, 1280)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(60_000);
  const context = await browser.newContext(phone);
  await serveMember(context);
  const page = await context.newPage();
  await page.goto(`${origins["client-web"]}/classes/${bookable.id}`);
  await settle(page);
  await page
    .getByRole("main")
    .getByRole("button", { name: /הרשמה לשיעור|שריון/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: /^הרשמה לשיעור/ });
  await expect(sheet).toBeVisible();
  await expectDialogReads(page, testInfo, "client-web booking sheet", sheet);
  await sheet.getByRole("button", { name: /^אישור ההרשמה/ }).click();
  const booked = page.getByRole("dialog", { name: /^שמרנו לך מקום/ });
  await expect(booked).toBeVisible();
  await expectDialogReads(page, testInfo, "client-web booked", booked);
  await context.close();
});
