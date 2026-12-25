/* global window */ // addInitScript bodies run in the browser
import { join } from "node:path";
import { devices, expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { expectDialogReads } from "../../support/dialogs";
import { e2eRoot } from "../../support/env";
import { serveCognito } from "../../support/mocked-cognito";
import { memberAccount, mockedOrganizationId, mockedSlug, origins, serveApp } from "../../support/mocked-console";

// The pages before sign-in (board #708): what a person sees first, from a shared link, with no account. The screens
// after sign-in are in member-axe.spec.ts.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Tomorrow at `hour` UTC, so every class is still ahead. */
const at = (hour: number) => {
  const day = new Date(Date.now() + 24 * 3_600_000);
  day.setUTCHours(hour, 0, 0, 0);
  return day.toISOString();
};
/** A studio's own photo can be anything, a white wall included. */
const white =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Crect width='8' height='8' fill='white'/%3E%3C/svg%3E";

const answers = (coverUrl: string | null) => {
  const session = (n: number, hour: number, name: string, more = {}) => ({
    id: id(n),
    startsAt: at(hour),
    minutes: 60,
    classType: { name, category: "yoga", color: "mauve" },
    roomName: "חדר גדול",
    coverUrl,
    instructor: { displayName: "Gal Coach", photoUrl: null, headline: "מורה ליוגה", instagramHandle: "gal.example" },
    availability: "open",
    spotsLeft: null,
    waitlistOpen: false,
    event: null,
    ...more,
  });
  const sessions = [
    session(301, 6, "יוגה זרימה"),
    session(302, 8, "פילאטיס מזרן", { availability: "few", spotsLeft: 2 }),
    session(303, 10, "כוח", { availability: "full", waitlistOpen: true }),
    session(304, 12, "מתיחות", { availability: "cancelled" }),
  ];
  const product = (n: number, name: string, more = {}) => ({
    id: id(n),
    name,
    kind: "punch_card",
    priceAgorot: 70_000,
    entries: 10,
    pricePerClassAgorot: 7_000,
    validDays: 180,
    newcomersOnly: false,
    publicUntil: null,
    blurb: null,
    ...more,
  });
  const products = [
    product(401, "3 שיעורי ניסיון", {
      priceAgorot: 9_900,
      entries: 3,
      pricePerClassAgorot: 3_300,
      newcomersOnly: true,
      publicUntil: at(6).slice(0, 10),
      blurb: "להכיר את הסטודיו.",
    }),
    product(402, "כרטיסייה"),
    product(403, "מנוי חודשי", { kind: "membership", entries: null, pricePerClassAgorot: null, validDays: 30 }),
  ];
  const studio = `/api/v1/public/studios/${mockedSlug}`;
  const organization = { id: mockedOrganizationId, displayName: "Mock Studio" };
  return new Map<string, unknown>([
    [
      studio,
      {
        slug: mockedSlug,
        name: "Mock Studio",
        appName: "Mock Studio",
        accentId: "ocean",
        logoUrl: null,
        coverUrl,
        timeZone: "Asia/Jerusalem",
        introOffer: { name: "שיעור ניסיון", priceAgorot: 4_500 },
        openJoin: true,
      },
    ],
    [`${studio}/brand`, { slug: mockedSlug, appName: "Mock Studio", accentId: "ocean", logoUrl: null }],
    [`${studio}/manifest.webmanifest`, { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] }],
    [`${studio}/sessions`, { items: sessions }],
    ...sessions.map((one) => [`${studio}/sessions/${one.id}`, one] as const),
    [`${studio}/products`, { items: products }],
    ...products.map((one) => [`${studio}/products/${one.id}`, { ended: false, product: one }] as const),
    ["/api/v1/session", { ...memberAccount(), memberships: [] }],
    ["/api/v1/join/preview", { organization }],
    [
      "/api/v1/invitations/preview",
      { organization, role: "client", invitedByDisplayName: "Dana Owner", expiresAt: at(6) },
    ],
  ]);
};

const app = `/s/${mockedSlug}`;
const pages: { name: string; path: string; signedIn?: boolean; photo?: boolean; longName?: string }[] = [
  { name: "studio", path: `${app}/` },
  { name: "studio on a white photo", path: `${app}/`, photo: true },
  { name: "week", path: `${app}/week/${at(6).slice(0, 10)}` },
  { name: "class", path: `${app}/c/${id(301)}` },
  { name: "class on a white photo", path: `${app}/c/${id(301)}`, photo: true },
  { name: "full class", path: `${app}/c/${id(303)}` },
  { name: "offer", path: `${app}/o/${id(401)}` },
  { name: "offer on a white photo", path: `${app}/o/${id(401)}`, photo: true },
  {
    name: "offer with a long name on a white photo",
    path: `${app}/o/${id(401)}`,
    photo: true,
    longName: "שלושה שיעורי היכרות עם פילאטיס מכשירים למתחילות ולמתקדמות אחרי לידה",
  },
  { name: "prices", path: `${app}/prices` },
  { name: "sign-in", path: "/login" },
  { name: "studio sign-in", path: `${app}/login` },
  { name: "invitation", path: "/invite#mocked-token-0000000000000000" },
  { name: "invitation, signed in", path: "/invite#mocked-token-0000000000000000", signedIn: true },
  { name: "join", path: "/join#mocked-join-code-000000" },
  { name: "join, signed in", path: "/join#mocked-join-code-000000", signedIn: true },
  { name: "accessibility statement", path: "/accessibility" },
  { name: "not found", path: "/no-such-page" },
];

for (const { name, path, signedIn = false, photo = false, longName } of pages)
  test(`visitor ${name}: axe finds nothing serious, every text is readable (390)`, async ({ browser }, testInfo) => {
    const known = answers(photo ? white : null);
    const context = await browser.newContext({
      ...devices["Pixel 7"],
      viewport: { width: 390, height: 844 },
      locale: "he-IL",
      timezoneId: "Asia/Jerusalem",
    });
    const unknown = new Set<string>();
    await serveApp(context, "client-web", async (route, url, method) => {
      if (!known.has(url)) unknown.add(`${method} ${url}`);
      const answer = known.get(url) ?? { items: [] };
      const named = JSON.stringify(answer, (key, value: unknown) =>
        key === "product" && longName ? { ...(value as object), name: longName } : value,
      );
      await route.fulfill({ json: JSON.parse(named) as unknown });
    });
    if (!signedIn) await context.addInitScript(() => window.localStorage.removeItem("tempo.client-web.session"));
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origins["client-web"]}${path}`);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    if (longName) await expect(page.getByRole("heading", { level: 1 })).toContainText(longName);
    if (process.env.E2E_SCREENSHOTS) {
      await page.waitForTimeout(600);
      const file = `visitor-${name.replace(/\W+/g, "-")}.png`;
      await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file), fullPage: true });
    }
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), "no sideways scroll").toBe(390);
    await expectNoSeriousA11yViolations(page, testInfo, `client-web visitor ${name}`);
    expect(await faintTexts(page), "every text is readable on what is really behind it").toEqual([]);
    expect(errors, "no script error on the page").toEqual([]);
    expect([...unknown], "every read the page makes has a made-up answer").toEqual([]);
    await context.close();
  });

test("visitor sheet: signing up, its code, joining and a taken offer read, fit and can be tapped (390, 1280)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const known = answers(null);
  const context = await browser.newContext({
    locale: "he-IL",
    timezoneId: "Asia/Jerusalem",
    reducedMotion: "reduce",
    hasTouch: true,
  });
  let terms: object = memberAccount().terms;
  let next: string | null = null;
  await serveApp(context, "client-web", async (route, url, method) => {
    if (url === "/api/v1/session") return route.fulfill({ json: { ...memberAccount(), terms, memberships: [] } });
    if (method === "POST" && url.endsWith("/join"))
      return route.fulfill({
        json: {
          organizationId: mockedOrganizationId,
          membershipId: id(600),
          created: true,
          introPass: { passId: id(601), productName: "3 שיעורי ניסיון", toPayAtStudio: true },
          next,
          booking: next ? null : { bookingId: id(602), sessionId: id(301), status: "waitlisted" },
        },
      });
    await route.fulfill({ json: known.get(url) ?? { items: [] } });
  });
  const cognito = await serveCognito(context);
  cognito.answers.set("SignUp", { UserConfirmed: false, UserSub: id(603), Session: "mocked" });

  const visitor = await context.newPage();
  await visitor.addInitScript(() => window.localStorage.removeItem("tempo.client-web.session"));
  await visitor.goto(`${origins["client-web"]}${app}/c/${id(301)}?reserve=1`);
  const signUp = visitor.getByRole("dialog");
  await expect(signUp.getByLabel("שם מלא")).toBeVisible();
  await expectDialogReads(visitor, testInfo, "client-web sheet sign-up", signUp);
  await signUp.getByLabel("שם מלא").fill("Noa Member");
  await signUp.getByRole("textbox", { name: /מייל/ }).fill("a.long.address.of.a.new.member@example.com");
  await signUp.getByLabel("סיסמה").fill("Mocked-password-1");
  await signUp.getByRole("checkbox").check({ force: true });
  await signUp.getByRole("button", { name: "שלחו קוד ושריינו" }).click();
  await expect(signUp.getByRole("button", { name: "אישור ושריון" })).toBeVisible();
  await expectDialogReads(visitor, testInfo, "client-web sheet code", signUp);
  const gap = await signUp.evaluate((box) => {
    const [title, body] = [".tp-dialog__body", "form"].map((part) => box.querySelector(part)!.getBoundingClientRect());
    return body!.top - title!.bottom;
  });
  expect(gap, "the form follows the title's text at one distance, not two").toBeLessThan(24);
  expect(cognito.unknown, "every call to the made-up Cognito has an answer").toEqual([]);
  await visitor.close();

  const page = await context.newPage();
  terms = { ...memberAccount().terms, accepted: false, acceptedAt: null };
  await page.goto(`${origins["client-web"]}${app}/c/${id(301)}?reserve=1`);
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "הצטרפות לסטודיו והמשך" })).toBeVisible();
  await expectDialogReads(page, testInfo, "client-web sheet join", sheet);

  terms = memberAccount().terms;
  for (const answer of [null, "health_declaration"]) {
    next = answer;
    await page.goto(`${origins["client-web"]}${app}/o/${id(401)}?reserve=1`);
    await sheet.getByRole("button", { name: "לקחת את המבצע ולשריין" }).click();
    await expect(sheet.getByRole("heading", { name: "המבצע שלכם" })).toBeVisible();
    await expectDialogReads(page, testInfo, `client-web sheet offer ${answer ?? "waitlisted"}`, sheet);
  }
  await context.close();
});
