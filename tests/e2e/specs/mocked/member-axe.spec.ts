import { join } from "node:path";
import { devices, expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { e2eRoot } from "../../support/env";
import { memberAccount, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";

// #711: axe met the member home's next class only on a dev run that had one booked. Here every member screen has data
// (a booked class, passes, progress, messages) and gets the same check on every app change, at a phone's width.

const now = Date.now();
const bookable = mockedData(now)["/sessions"]().items[2]!;
const screens = [
  ["home", "/"],
  ["book", "/book"],
  ["class", `/classes/${bookable.id}`],
  ["bookings", "/bookings"],
  ["inbox", "/inbox"],
  ["milestone", "/milestone/10"],
  ["profile", "/profile"],
  ["notifications", "/profile/notifications"],
  ["health", "/profile/health"],
] as const;

for (const [name, path] of screens)
  test(`member ${name}: axe finds nothing serious (390)`, async ({ browser }, testInfo) => {
    const data = mockedData(now);
    const context = await browser.newContext({
      ...devices["Pixel 7"],
      viewport: { width: 390, height: 844 },
      locale: "he-IL",
      timezoneId: "Asia/Jerusalem",
    });
    const unknown = new Set<string>();
    await serveApp(context, "client-web", async (route, url, method) => {
      if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
      if (url.endsWith(".webmanifest"))
        return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
      if (url.endsWith(`/sessions/${bookable.id}`)) return route.fulfill({ json: bookable });
      const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "") as MockedPath;
      const answer = method === "GET" && key in data ? data[key]() : undefined;
      if (answer === undefined || answer === null) unknown.add(`${method} ${key}`);
      await route.fulfill({ json: answer ?? { items: [] } });
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origins["client-web"]}${path}`);
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    if (name === "profile") {
      // The email reads left to right, but starts under the name, at the page's right edge.
      const right = (text: string) =>
        page.getByText(text, { exact: true }).evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getBoundingClientRect().right;
        });
      const { displayName, email } = memberAccount();
      expect(Math.abs((await right(email)) - (await right(displayName)))).toBeLessThan(2);
    }
    await expectNoSeriousA11yViolations(page, testInfo, `client-web ${name}`);
    // White on taupe is the reference image's own pair, kept as it is by the owner's choice (design-system.md).
    expect(await faintTexts(page, ".tp-card--base"), "every text is readable on what is really behind it").toEqual([]);
    expect(errors, "no script error on the screen").toEqual([]);
    expect([...unknown], "every read the screen makes has a made-up answer").toEqual([]);
    await context.close();
  });

// A studio's own photo can be anything, a white wall included, and the hero's text sits on it (#722's review).
const white =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Crect width='8' height='8' fill='white'/%3E%3C/svg%3E";
for (const [name, path] of [
  ["home", "/"],
  ["class", `/classes/${bookable.id}`],
] as const)
  for (const [title, className] of [
    ["a short name", null],
    ["a name of three lines", "פילאטיס מכשירים למתחילות ולמתקדמות אחרי לידה"],
  ] as const)
    for (const width of [390, 1280])
      test(`member ${name}: the hero's text is readable on a white photo, ${title} (${width})`, async ({ browser }) => {
        const data = mockedData(now);
        const covered = <T>(answer: T): T =>
          JSON.parse(
            JSON.stringify(answer, (key, value: unknown) =>
              key === "classType"
                ? { ...(value as object), coverUrl: white, ...(className && { name: className }) }
                : value,
            ),
          ) as T;
        const context = await browser.newContext({
          viewport: { width, height: 844 },
          locale: "he-IL",
          timezoneId: "Asia/Jerusalem",
        });
        await serveApp(context, "client-web", async (route, url) => {
          if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
          if (url.endsWith(`/sessions/${bookable.id}`)) return route.fulfill({ json: covered(bookable) });
          const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "") as MockedPath;
          await route.fulfill({ json: covered(key in data ? data[key]() : { items: [] }) });
        });
        const page = await context.newPage();
        await page.goto(`${origins["client-web"]}${path}`);
        await expect(page.locator(".tp-hero__photo")).toBeVisible();
        if (process.env.E2E_SCREENSHOTS) {
          await page.waitForTimeout(600);
          await page.locator(".tp-hero").screenshot({
            path: join(e2eRoot, "test-results", "screens", `hero-${name}-${className ? "long" : "short"}-${width}.png`),
          });
        }
        const [chips, text] = await Promise.all(
          [".tp-hero__top", ".tp-hero__text"].map((part) => page.locator(part).first().boundingBox()),
        );
        expect(text!.y, "the text stays below the chips at the top").toBeGreaterThanOrEqual(chips!.y + chips!.height);
        // The text's shade reaches above it; a tap there is a tap on the photo, not on the text's link.
        const above = { x: text!.x + text!.width / 2, y: text!.y - 24 };
        const tapped = await page.evaluate(
          ({ x, y }) => document.elementFromPoint(x, y)?.closest(".tp-hero__text") !== null,
          above,
        );
        expect(tapped, "the shade above the text takes no taps").toBe(false);
        const faint = await faintTexts(page, ".tp-card--base");
        expect(faint, "every text is readable on what is really behind it").toEqual([]);
        await context.close();
      });
