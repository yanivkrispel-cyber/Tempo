import { devices, expect, test, type Browser } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { memberAccount, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";

// Board #708 A3: the privacy policy opens over a half-filled health form, and its text is a chunk. When that chunk does
// not load, `vite:preloadError` would reload the page (main.tsx) and the answers would be gone, which jsdom cannot show.

const question = "האם רופא אמר לך אי פעם שיש לך מחלת לב?";
const form = {
  version: 1,
  locale: "he-IL",
  questions: [{ id: "q1", text: question, yesNeedsMedicalClearance: true }],
};

/** The form with its one question answered "no". */
async function answeredForm(browser: Browser, viewport: { width: number; height: number }) {
  const data = mockedData(Date.now());
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    viewport,
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
  });
  await serveApp(context, "client-web", (route, url) => {
    const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
    if (key === "/session") return route.fulfill({ json: memberAccount() });
    if (key === "/me/health-declaration")
      return route.fulfill({ json: { declaration: { status: "missing" }, form, required: true } });
    return route.fulfill({ json: (key in data ? data[key as MockedPath]() : null) ?? { items: [] } });
  });
  const page = await context.newPage();
  await page.goto(`${origins["client-web"]}/profile/health`);
  const no = page.getByRole("group", { name: question }).getByRole("radio", { name: "לא" });
  await no.check({ force: true });
  return { context, page, no };
}

test("the privacy policy over the health form: a failed load keeps the answers, and a second try opens it at the top", async ({
  browser,
}, testInfo) => {
  const { context, page, no } = await answeredForm(browser, { width: 390, height: 844 });
  await expectNoSeriousA11yViolations(page, testInfo, "client-web health form");

  await page.route("**/assets/*.js", (route) => route.abort());
  await page.getByRole("button", { name: "מדיניות הפרטיות" }).click();
  const dialog = page.getByRole("dialog", { name: "מדיניות הפרטיות" });
  await expect(dialog.getByText("לא הצלחנו לטעון את הטקסט")).toBeVisible();

  await page.unroute("**/assets/*.js");
  await dialog.getByRole("button", { name: "ניסיון נוסף" }).click();
  await expect(dialog.getByRole("heading", { level: 3 }).first()).toBeInViewport();
  await expect(dialog.getByRole("heading", { level: 2 })).toBeInViewport();
  await expectNoSeriousA11yViolations(page, testInfo, "client-web privacy policy");
  await dialog.getByRole("button", { name: "סגירה" }).click();
  await expect(no).toBeChecked();
  await context.close();
});

test("turning a tablet over the health form, or resizing its window, keeps the answers and the open policy", async ({
  browser,
}) => {
  const { context, page, no } = await answeredForm(browser, { width: 820, height: 1180 });
  const menu = page.getByRole("navigation");
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(menu.getByRole("link", { name: "התראות" }), "the side menu took over").toBeVisible();
  await expect(no).toBeChecked();

  await page.getByRole("button", { name: "מדיניות הפרטיות" }).click();
  const dialog = page.getByRole("dialog", { name: "מדיניות הפרטיות" });
  await expect(dialog.getByRole("heading", { level: 3 }).first()).toBeVisible();
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(menu.getByRole("link", { name: "התראות" }), "the tab bar is back").toHaveCount(0);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "סגירה" }).click();
  await expect(no).toBeChecked();
  await context.close();
});
