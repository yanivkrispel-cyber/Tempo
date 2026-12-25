import { join } from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { e2eRoot } from "../../support/env";
import { mockedSlug, origins, ownerAccount, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";
import { permissionsFor } from "../../../../apps/admin-web/src/test/permissions";

// Board #708: the console's settings and people screens on a computer, with the longest values a studio really has.
// Nothing is cut off, at the narrowest computer width (1024) and at a laptop's (1280).

const long = {
  displayName: "אלכסנדרה-מרגלית בן-שושן הכהן",
  primaryEmail: "a.very.long.address.for.a.member@some-company.example.com",
  primaryPhone: "+972501234567",
  tags: ["חדשות", "שיקום אחרי לידה", "VIP"].map((name, color) => ({ id: `tag-${color}`, name, color })),
};

async function open(browser: Browser, width: number, path: string) {
  const data = mockedData(Date.now());
  const [first, ...rest] = data["/people"]().items;
  const person = { ...first!, ...long };
  const account = ownerAccount();
  const memberships = account.memberships.map((membership) => ({
    ...membership,
    permissions: [...new Set([...membership.permissions, "people.manage", "people.tags.manage", "billing.view"])],
  }));
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
  });
  await serveApp(context, "admin-web", async (route, url) => {
    const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
    if (key === "/session") return route.fulfill({ json: { ...account, memberships } });
    if (url.endsWith(".webmanifest"))
      return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
    if (key === "/people") return route.fulfill({ json: { items: [person, ...rest], nextBefore: null } });
    if (key === `/people/${person.id}`)
      return route.fulfill({ json: { ...person, contactPoints: [], consents: [], relationships: [] } });
    if (key.endsWith("/health-declaration")) return route.fulfill({ json: { status: "missing" } });
    await route.fulfill({ json: (key in data ? data[key as MockedPath]() : null) ?? { items: [], nextBefore: null } });
  });
  const page = await context.newPage();
  await page.goto(`${origins["admin-web"]}/o/${mockedSlug}/${path.replace(":person", person.id)}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return page;
}

for (const width of [1024, 1280]) {
  const picture = (name: string) =>
    process.env.E2E_SCREENSHOTS
      ? { path: join(e2eRoot, "test-results", "screens", `${name}-${width}.png`) }
      : { path: undefined };

  test(`the people table fits, and a phone number keeps its line (${width})`, async ({ browser }, testInfo) => {
    const page = await open(browser, width, "people");
    const table = page.getByRole("table", { name: "אנשים" });
    const phone = table.getByText("050-123-4567");
    await expect(phone).toBeVisible();
    await page.screenshot(picture("people"));
    const cut = await table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth);
    expect(cut, "the table is not cut off").toBeLessThanOrEqual(0);
    expect((await phone.boundingBox())!.height, "the phone is on one line").toBeLessThan(30);
    await expect(page.getByRole("main")).toHaveCount(1);
    await expectNoSeriousA11yViolations(page, testInfo, `people ${width}`);
  });

  test(`the settings' index shows every section (${width})`, async ({ browser }, testInfo) => {
    const page = await open(browser, width, "settings");
    const index = page.getByRole("navigation", { name: "חלקי ההגדרות" });
    await expect(index.getByRole("link")).toHaveCount(9);
    await page.screenshot(picture("settings"));
    expect(
      await index.evaluate((el) => el.scrollWidth - el.clientWidth),
      "the index is not cut off",
    ).toBeLessThanOrEqual(0);
    // A section opened from the index starts under it, not behind it.
    await index.getByRole("link", { name: "תגיות" }).click();
    const heading = page.getByRole("heading", { level: 2, name: "תגיות" });
    await expect(heading).toBeInViewport();
    const under = async () =>
      (await heading.boundingBox())!.y - ((await index.boundingBox())!.y + (await index.boundingBox())!.height);
    await expect.poll(under).toBeGreaterThanOrEqual(0);
    await expectNoSeriousA11yViolations(page, testInfo, `settings ${width}`);
  });

  test(`the settings read well: no endless lines, the app's name from its start, the menu in one line (${width})`, async ({
    browser,
  }) => {
    const page = await open(browser, width, "settings");
    const long = await page.getByRole("main").evaluate((main) =>
      [...main.querySelectorAll<HTMLElement>("p, .tp-field__help")]
        .filter((text) => text.textContent!.length > 100)
        .map((text) => ({
          text: text.textContent!.slice(0, 40),
          // An average Hebrew letter is a little under half the font's size.
          letters: Math.round(
            text.getBoundingClientRect().width / (parseFloat(getComputedStyle(text).fontSize) * 0.47),
          ),
        }))
        .filter(({ letters }) => letters > 100),
    );
    expect(long, "no line of more than about 100 letters").toEqual([]);

    const name = page.getByRole("figure", { name: "תצוגה במסך הבית" }).getByText("Mock Studio", { exact: true });
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth), "the whole name shows").toBeLessThanOrEqual(0);
    // A Latin name too long for its place is cut at its end, not at its start.
    await page.getByRole("textbox", { name: "שם האפליקציה" }).fill("Mom Womb WOW");
    const wide = page.getByRole("figure", { name: "תצוגה במסך הבית" }).getByText("Mom Womb WOW", { exact: true });
    const cut = await wide.evaluate((el) => {
      const first = document.createRange();
      first.setStart(el.firstChild!, 0);
      first.setEnd(el.firstChild!, 1);
      return {
        by: el.scrollWidth - el.clientWidth,
        start: first.getBoundingClientRect().left - el.getBoundingClientRect().left,
      };
    });
    expect(cut.by, "the name is too long for its place").toBeGreaterThan(0);
    expect(cut.start, "its first letter shows").toBeGreaterThanOrEqual(-1);

    const right = async (link: string) => {
      const box = (await page
        .locator("#console-menu")
        .getByRole("link", { name: link })
        .locator(".tp-icon")
        .boundingBox())!;
      return box.x + box.width;
    };
    expect(
      Math.abs((await right("עזרה ויצירת קשר")) - (await right("הגדרות"))),
      "one line of icons",
    ).toBeLessThanOrEqual(2);
  });

  test(`the way back from a person stands at the start of the line (${width})`, async ({ browser }) => {
    const page = await open(browser, width, "people/:person");
    await page.screenshot(picture("person"));
    const link = page.getByRole("main").getByRole("link", { name: "אנשים" });
    const back = (await link.locator(".tp-icon").boundingBox())!;
    const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    // Right to left: both end at the right edge; the link's own padding is the difference.
    expect(Math.abs(back.x + back.width - (title.x + title.width))).toBeLessThanOrEqual(24);
  });
}

// The longest menu there is: every section, for an owner of two studios.
for (const height of [720, 800, 1000, 1100])
  test(`the whole menu shows on a laptop, "sign out" too (1280 by ${height})`, async ({ browser }) => {
    const owner = ownerAccount();
    const first = { ...owner.memberships[0]!, permissions: permissionsFor.owner };
    const second = {
      ...first,
      membershipId: "00000000-0000-4000-8000-000000000999",
      organization: { ...first.organization, id: "00000000-0000-4000-8000-000000000998", slug: "second" },
    };
    const context = await browser.newContext({ viewport: { width: 1280, height }, locale: "he-IL" });
    await serveApp(context, "admin-web", (route, url) =>
      route.fulfill({ json: url.endsWith("/session") ? { ...owner, memberships: [first, second] } : { items: [] } }),
    );
    const page = await context.newPage();
    await page.goto(`${origins["admin-web"]}/o/${mockedSlug}/help`);
    const menu = page.locator("#console-menu");
    await expect(menu.getByRole("link", { name: "החלפת סטודיו" })).toBeVisible();
    await expect(menu.getByRole("navigation").getByRole("link"), "every section").toHaveCount(15);
    if (process.env.E2E_SCREENSHOTS)
      await page.screenshot({ path: join(e2eRoot, "test-results", "screens", `menu-${height}.png`) });
    await expect(menu.getByRole("button", { name: "התנתקות" })).toBeInViewport({ ratio: 1 });
    expect(await menu.evaluate((el) => el.scrollHeight - el.clientHeight), "the menu does not scroll").toBe(0);
    await context.close();
  });
