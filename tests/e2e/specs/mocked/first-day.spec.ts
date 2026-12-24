import { join } from "node:path";
import { devices, expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { e2eRoot } from "../../support/env";
import {
  memberAccount,
  mockedOrganizationId,
  mockedSlug,
  origins,
  ownerAccount,
  serveApp,
  type MockedApp,
} from "../../support/mocked-console";

// Board #708: a studio's first day. Every list is empty, and each empty screen offers the next step, on a phone and on
// a computer, with the production builds.

const console_ = (path: string) => `/o/${mockedSlug}/${path}`;
const screens: { app: MockedApp; name: string; path: string; title: string; next: string }[] = [
  {
    app: "admin-web",
    name: "people",
    path: console_("people"),
    title: "עוד אין אנשים בסטודיו.",
    next: "לקישור ההצטרפות",
  },
  {
    app: "admin-web",
    name: "passes",
    path: console_("passes"),
    title: "עוד אין כרטיסיות או מנויים.",
    next: "מוצר חדש",
  },
  { app: "admin-web", name: "rooms", path: console_("rooms"), title: "עוד אין חדרים.", next: "חדר חדש" },
  {
    app: "admin-web",
    name: "class-types",
    path: console_("class-types"),
    title: "עוד אין סוגי שיעורים.",
    next: "סוג שיעור חדש",
  },
  {
    app: "admin-web",
    name: "weekly-classes",
    path: console_("weekly-classes"),
    title: "עוד אין שיעורים קבועים.",
    next: "למערכת השבועית",
  },
  {
    app: "admin-web",
    name: "schedule",
    path: console_("schedule"),
    title: "אין שיעורים בשבוע הזה.",
    next: "שיעור חדש",
  },
  { app: "client-web", name: "book", path: "/book", title: "אין עוד שיעורים היום", next: "לשבוע הבא" },
  { app: "client-web", name: "bookings", path: "/bookings", title: "אין לך הזמנות קרובות", next: "למערכת השיעורים" },
];

/** The owner with what an owner may do on these screens. */
function owner() {
  const account = ownerAccount();
  const [membership] = account.memberships;
  const permissions = [...membership!.permissions, "people.manage", "people.import", "members.invite.staff"];
  return { ...account, memberships: [{ ...membership!, permissions: [...new Set(permissions)] }] };
}

for (const { app, name, path, title, next } of screens)
  for (const [width, device] of [
    ["390", { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } }],
    ["1280", { viewport: { width: 1280, height: 900 } }],
  ] as const)
    test(`${app} ${name} on a studio's first day offers the next step (${width})`, async ({ browser }, testInfo) => {
      const context = await browser.newContext({ ...device, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
      await serveApp(context, app, async (route, url) => {
        if (url === "/api/v1/session") return route.fulfill({ json: app === "admin-web" ? owner() : memberAccount() });
        if (url.endsWith(".webmanifest"))
          return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
        if (url.endsWith("/booking-policy"))
          return route.fulfill({ json: { freeCancelHours: 12, bookingHorizonDays: 14, version: "1" } });
        if (url === `/api/v1/organizations/${mockedOrganizationId}`)
          return route.fulfill({
            json: {
              id: mockedOrganizationId,
              slug: mockedSlug,
              displayName: "Mock Studio",
              timeZone: "Asia/Jerusalem",
              defaultLocale: "he-IL",
              joinLinkEnabled: false,
              version: "1",
            },
          });
        await route.fulfill({ json: { items: [], nextBefore: null } });
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origins[app]}${path}`);
      const empty = page.locator(".tp-empty", { hasText: title });
      const step = empty.getByRole("link", { name: next }).or(empty.getByRole("button", { name: next }));
      await expect(step).toBeVisible();
      // The step's icon is a button's icon, not the tile's large one.
      for (const icon of await step.locator(".tp-icon").all())
        expect((await icon.boundingBox())!.width).toBeLessThanOrEqual(24);
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(sideways, "the page does not scroll sideways").toBeLessThanOrEqual(0);
      if (process.env.E2E_SCREENSHOTS)
        await page.screenshot({ path: join(e2eRoot, "test-results", "screens", `first-${name}-${width}.png`) });
      await expectNoSeriousA11yViolations(page, testInfo, `first day ${app} ${name} ${width}`);
      await step.click();
      expect(errors, "no script error on the screen").toEqual([]);
      await context.close();
    });
