import { join } from "node:path";
import { devices, expect, test, type BrowserContext } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { expectDialogReads } from "../../support/dialogs";
import { e2eRoot } from "../../support/env";
import { memberAccount, mockedSlug, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";
import { now, serveOwner } from "../../support/mocked-owner";
import { settle } from "../../support/screens";

// Closing the studio for a holiday (docs/44, board #746 O1-3): the console's dialogs and the week, and the member's
// closed day, at 390 and 1280. E2E_SCREENSHOTS=1 keeps the pictures for the PR.

const zone = "Asia/Jerusalem";
const day = 86_400_000;
const dateIn = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);
const tomorrow = dateIn(now + day);
const closure = {
  id: "00000000-0000-4000-8000-000000000950",
  startsOn: tomorrow,
  endsOn: dateIn(now + 2 * day),
  title: "חופשת חנוכה",
  summary: {
    sessions: 6,
    booked: 31,
    waitlisted: 2,
    passesExtended: 18,
    extendPasses: true,
    canUndo: true,
    createdAt: new Date(now - day).toISOString(),
  },
};
const preview = {
  sessions: mockedData(now)
    ["/sessions"]()
    .items.slice(0, 4)
    .map((session, n) => ({
      sessionId: session.id,
      startsAt: session.startsAt,
      localDate: session.localDate,
      classTypeName: session.classType.name,
      instructorName: n === 1 ? null : "נועה לוי",
      booked: 6 + n,
      waitlisted: n === 2 ? 2 : 0,
    })),
  totals: { sessions: 4, booked: 30, waitlisted: 2, people: 27, withoutLogin: 3, passes: 21 },
  scheduledThrough: dateIn(now + 56 * day),
  recipients: 240,
  maxRecipients: 500,
};

const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.E2E_SCREENSHOTS)
    await page.screenshot({ path: join(e2eRoot, "test-results", "screens", `${name}.png`), fullPage: true });
};

async function ownerContext(browser: import("@playwright/test").Browser): Promise<BrowserContext> {
  const context = await browser.newContext({
    locale: "he-IL",
    timezoneId: zone,
    reducedMotion: "reduce",
    hasTouch: true,
  });
  await serveOwner(context);
  // Registered after the console's own answers, so these win.
  await context.route(/\/api\/v1\/organizations\/[^/]+\/closures(\/preview)?(\?.*)?$/, (route) =>
    route.fulfill({ json: route.request().method() === "POST" ? preview : { items: [closure] } }),
  );
  return context;
}

test("console: the week shows the closure, and closing and undoing read on a phone and a computer", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const context = await ownerContext(browser);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origins["admin-web"]}/o/${mockedSlug}/schedule`);
  await settle(page);

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await settle(page);
    await expect(page.getByRole("note", { name: "הסטודיו סגור: חופשת חנוכה" })).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo, `admin-web schedule closure ${width}`);
    await shot(page, `closure-console-week-${width}`);
  }

  await page.getByRole("main").getByRole("button", { name: "סגירת הסטודיו", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "סגירת הסטודיו" });
  await dialog.getByRole("textbox", { name: /מיום/ }).fill("31.12.2026");
  await dialog.getByRole("textbox", { name: /עד יום/ }).fill("02.01.2027");
  await dialog.getByRole("textbox", { name: /שם הסגירה/ }).fill("חופשת סוף השנה");
  await dialog.getByRole("textbox", { name: /שם הסגירה/ }).press("Tab");
  await expect(dialog.getByTestId("closure-preview")).toContainText("4 שיעורים יתבטלו");
  await dialog.getByText("השיעורים שיתבטלו").click();
  await expectDialogReads(page, testInfo, "admin-web closure", dialog);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "ביטול הסגירה" }).click();
  await expectDialogReads(page, testInfo, "admin-web closure undo", page.getByRole("dialog", { name: "ביטול הסגירה" }));

  expect(errors, "no script error").toEqual([]);
  await context.close();
});

test("member: a closed day shows the closure in place of its cancelled classes (390, 1280)", async ({
  browser,
}, testInfo) => {
  const data = mockedData(now);
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
    locale: "he-IL",
    timezoneId: zone,
  });
  await serveApp(context, "client-web", async (route, url, method) => {
    if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
    if (url.endsWith(".webmanifest"))
      return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
    const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "") as MockedPath;
    if (key === "/closures") return route.fulfill({ json: { items: [{ ...closure, summary: null }] } });
    if (key === "/sessions")
      return route.fulfill({
        json: {
          items: data["/sessions"]().items.map((session) =>
            session.localDate >= closure.startsOn && session.localDate <= closure.endsOn
              ? { ...session, status: "cancelled" }
              : session,
          ),
        },
      });
    const answer = method === "GET" && key in data ? data[key]() : undefined;
    await route.fulfill({ json: answer ?? { items: [] } });
  });
  await context.clock.setFixedTime(now);
  const page = await context.newPage();
  await page.goto(`${origins["client-web"]}/book?day=${tomorrow}`);
  await expect(page.getByText("חופשת חנוכה").first()).toBeVisible();
  await expect(page.getByText("השיעור בוטל")).toHaveCount(0);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await settle(page);
    await expectNoSeriousA11yViolations(page, testInfo, `client-web book closed ${width}`);
    await shot(page, `closure-member-book-${width}`);
  }
  await context.close();
});
