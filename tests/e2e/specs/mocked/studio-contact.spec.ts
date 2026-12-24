import { join } from "node:path";
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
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

// docs/43 section 3 (N-5): the studio writes how to reach it, and a member's profile offers it, on a phone and a
// computer. In a real browser, with the production builds.

interface Contact {
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
}
const none: Contact = { phone: null, whatsapp: null, email: null, address: null };
const full: Contact = {
  phone: "+97231234567",
  whatsapp: "+972501234567",
  email: "a.long.address.for.the.front.desk@mock-studio.example.com",
  address: "דרך מנחם בגין 132, מגדל עזריאלי העגול, קומה 12, תל אביב",
};
const widths = [
  ["390", { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } }],
  ["1280", { viewport: { width: 1280, height: 900 } }],
] as const;

const picture = (page: Page, name: string) =>
  process.env.E2E_SCREENSHOTS
    ? page.screenshot({ path: join(e2eRoot, "test-results", "screens", `${name}.png`) })
    : undefined;

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [width, device] of widths) {
  const open = async (
    browser: Browser,
    app: MockedApp,
    path: string,
    contact: Contact,
    patch?: (body: unknown) => { status: number; json: unknown },
  ) => {
    const data = mockedData(Date.now());
    const studio = { ...data[""](), contact };
    const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
    await serveApp(context, app, async (route, url, method) => {
      const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
      if (key === "/session") return route.fulfill({ json: app === "admin-web" ? ownerAccount() : memberAccount() });
      if (url.endsWith(".webmanifest"))
        return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
      if (key === "" && method === "PATCH" && patch) return route.fulfill(patch(route.request().postDataJSON()));
      if (key === "") return route.fulfill({ json: studio });
      await route.fulfill({ json: (key in data ? data[key as MockedPath]() : null) ?? { items: [] } });
    });
    const page = await context.newPage();
    await page.goto(`${origins[app]}${path}`);
    return page;
  };

  test(`the console writes the contact, and says what is wrong at the field (${width})`, async ({
    browser,
  }, testInfo) => {
    const sent: unknown[] = [];
    const page = await open(browser, "admin-web", `/o/${mockedSlug}/settings`, none, (body) => {
      sent.push(body);
      return sent.length === 1
        ? { status: 400, json: { title: "no", status: 400, code: "contact.whatsapp.invalid" } }
        : { status: 200, json: { ...mockedData(Date.now())[""](), contact: full, version: "2" } };
    });
    const card = page.getByRole("region", { name: "יצירת קשר" });
    await card.getByRole("textbox", { name: "טלפון" }).fill("03-123-4567");
    await card.getByRole("textbox", { name: "וואטסאפ" }).fill("03-123-4567");
    await card.getByRole("button", { name: "שמירה" }).click();
    await expect(card.getByText(/צריך מספר נייד תקין/)).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await picture(page, `contact-admin-error-${width}`);
    await expectNoSeriousA11yViolations(page, testInfo, `console contact error ${width}`);

    await card.getByRole("textbox", { name: "וואטסאפ" }).fill("050-123-4567");
    await card.getByRole("button", { name: "שמירה" }).click();
    await expect(page.getByText("פרטי הקשר נשמרו")).toBeVisible();
    expect(sent).toEqual([
      { contact: { phone: "03-123-4567", whatsapp: "03-123-4567", email: null, address: null } },
      { contact: { phone: "03-123-4567", whatsapp: "050-123-4567", email: null, address: null } },
    ]);
    await expect(card.getByRole("textbox", { name: "כתובת" })).toHaveValue(full.address!);
    await picture(page, `contact-admin-${width}`);
    expect(await sideways(page), "the page does not scroll sideways").toBeLessThanOrEqual(0);
    await page.context().close();
  });

  test(`the member's profile offers it, and nothing when it is empty (${width})`, async ({ browser }, testInfo) => {
    const page = await open(browser, "client-web", "/profile", full);
    const card = page.getByRole("region", { name: "יצירת קשר עם הסטודיו" });
    await expect(card.getByRole("link")).toHaveCount(3);
    await expect(card.getByRole("link", { name: /^טלפון/ })).toHaveAttribute("href", "tel:+97231234567");
    await expect(card.getByRole("link", { name: /^וואטסאפ/ })).toHaveAttribute("href", "https://wa.me/972501234567");
    // Each way to reach the studio is a full touch target.
    for (const link of await card.getByRole("link").all())
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await card.scrollIntoViewIfNeeded();
    await picture(page, `contact-client-${width}`);
    expect(await sideways(page), "a long email and address wrap").toBeLessThanOrEqual(0);
    await expectNoSeriousA11yViolations(page, testInfo, `profile contact ${width}`);
    await page.context().close();

    const empty = await open(browser, "client-web", "/profile", none);
    await expect(empty.getByRole("region", { name: "חשבון" })).toBeVisible();
    await expect(empty.getByRole("region", { name: "יצירת קשר עם הסטודיו" })).toHaveCount(0);
    await empty.context().close();
  });
}
