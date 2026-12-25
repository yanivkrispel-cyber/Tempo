import { expect, test, type BrowserContext } from "@playwright/test";
import { expectDialogReads } from "../../support/dialogs";
import { memberAccount, mockedSlug, origins, serveApp } from "../../support/mocked-console";
import { mockedData, type MockedPath } from "../../support/mocked-data";
import { settle } from "../../support/screens";

// The member app's dialogs; member-axe.spec.ts opens the screens behind them (board #708).

/** Ten in the morning in Israel: "היום" and "מחר" are the same at any hour the check runs. */
const now = Date.parse("2026-12-24T08:00:00Z");
const data = mockedData(now);
const pass = data["/me/passes"]().items[0]!;
const passPreview = {
  id: pass.id,
  name: pass.product.name,
  kind: pass.product.kind,
  endsOn: pass.endsOn,
  entriesLeft: 6,
};
const sessions = data["/sessions"]().items.map((session) => ({ ...session, passPreview }));
const bookable = sessions[2]!;
const booked = sessions.find((session) => session.myBooking)!;

const phone = { locale: "he-IL", timezoneId: "Asia/Jerusalem", reducedMotion: "reduce", hasTouch: true } as const;

/** Opens the page as the member; `problems` lists its script errors and the calls with no made-up answer. */
async function openAsMember(context: BrowserContext, path: string) {
  const problems: string[] = [];
  await serveApp(context, "client-web", async (route, url, method) => {
    if (url === "/api/v1/session") return route.fulfill({ json: memberAccount() });
    if (url.endsWith(".webmanifest"))
      return route.fulfill({ json: { name: "Mock Studio", start_url: "/", display: "standalone", icons: [] } });
    const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
    if (method === "POST" && key === `/sessions/${bookable.id}/bookings`) {
      const booking = {
        ...data["/me/bookings"]().items[0]!,
        id: "00000000-0000-4000-8000-000000000999",
        session: bookable,
        status: "booked",
      };
      return route.fulfill({ status: 201, json: booking });
    }
    if (key === "/me/share-link")
      return route.fulfill({ json: { ...data["/me/share-link"]().link, channel: "member_card", showName: true } });
    // The story picture's class, as a visitor sees it.
    if (url === `/api/v1/public/studios/${mockedSlug}/sessions/${bookable.id}`)
      return route.fulfill({ json: { ...bookable, minutes: 55, roomName: "חדר גדול", coverUrl: null } });
    if (key === "/me/checkin-code")
      return route.fulfill({
        json: {
          code: "mocked-checkin-code",
          validForSeconds: 30,
          openClass: { ...booked, className: booked.classType.name, opensAt: booked.startsAt, spotLabel: "7" },
          nextClass: null,
        },
      });
    const session = sessions.find(({ id }) => key === `/sessions/${id}`);
    if (session) return route.fulfill({ json: session });
    const answer = method === "GET" && key in data ? data[key as MockedPath]() : undefined;
    if (answer === undefined || answer === null) problems.push(`no answer for ${method} ${key}`);
    await route.fulfill({ json: answer ?? { items: [] } });
  });
  await context.clock.setFixedTime(now);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(`${origins["client-web"]}${path}`);
  await settle(page);
  return { page, problems };
}

test("member profile: every dialog reads, fits and can be tapped (390, 1280)", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const context = await browser.newContext(phone);
  const { page, problems } = await openAsMember(context, "/profile");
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
  expect(problems).toEqual([]);
  await context.close();
});

test("member booking: the sheet, its confirmation, the entry pass and the cancellation read, fit and can be tapped (390, 1280)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const context = await browser.newContext(phone);
  const { page, problems } = await openAsMember(context, `/classes/${bookable.id}`);
  await page
    .getByRole("main")
    .getByRole("button", { name: /הרשמה לשיעור|שריון/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: /^הרשמה לשיעור/ });
  await expect(sheet).toBeVisible();
  // The slider's letters are a gradient cut to their shape, which cannot be measured: muted ink on the sunken surface,
  // about 6 to 1, with a glint passing over it.
  await expectDialogReads(page, testInfo, "client-web booking sheet", sheet, ".tp-slide__label");
  await sheet.getByRole("button", { name: /^אישור ההרשמה/ }).click();
  const confirmation = page.getByRole("dialog", { name: /^שמרנו לך מקום/ });
  await expect(confirmation).toBeVisible();
  await expectDialogReads(page, testInfo, "client-web booked", confirmation);

  await page.goto(`${origins["client-web"]}/classes/${booked.id}`);
  await settle(page);
  await page.getByRole("main").getByRole("button", { name: "כרטיס כניסה" }).click();
  const entry = page.getByRole("dialog", { name: "כרטיס כניסה" });
  await expect(entry.getByRole("img", { name: /קוד לסריקה/ })).toBeVisible();
  await expectDialogReads(page, testInfo, "client-web entry pass", entry);
  await page.keyboard.press("Escape");
  await page.getByRole("main").getByRole("button", { name: "ביטול הרשמה" }).click();
  const cancel = page.getByRole("dialog", { name: "לבטל את ההרשמה?" });
  await expect(cancel).toBeVisible();
  await expectDialogReads(page, testInfo, "client-web cancel", cancel);
  expect(problems).toEqual([]);
  await context.close();
});
