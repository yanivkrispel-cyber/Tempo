import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { confirmSignUp, deleteUser, newUser, ok, signIn, userExists, userPoolId } from "../../support/accounts";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { adminUrl, clientUrl, e2eRoot } from "../../support/env";
import { brandedSignIn, brandedSignUp, ddmmyyyy, goTo, hostedSignUp } from "../../support/rehearsal";
import { openScreen, SCREENS, settle, type Screen } from "../../support/screens";
import { studioDay, studioParts } from "../../support/studio";
import { csvRecords, unzip } from "../../support/zip";

/**
 * Pilot rehearsal N26 (board #708, L2), against the dev API and the dev sites, as pilot-n24 goes, with what #708 added:
 *   1. A new owner signs up and meets the terms screen (A1) and accepts it there; follows the setup checklist to a
 *      bookable class (a class type, a weekly class starting soon, a punch card, the health gate); sets the studio's
 *      contact in the settings (A2); makes the join link.
 *   2. A new member opens the link, signs up, accepts the terms on their screen, joins; the owner gives a pass; the
 *      member sees the studio's contact on the profile (A2), opens the health declaration and finds the full health
 *      notice (A3, consent 1 of docs/legal/consents.md) inside the form, signs it, and books the class.
 *   3. The owner marks the member attended (attendance opens 30 minutes before the class, so it starts soon).
 *   4. The operator export of the studio holds the member and the booking. It needs the operator's own sign-in with
 *      MFA, younger than ten minutes (step-up): `E2E_OPERATOR_TOKEN` is its access token. Without it the step is
 *      skipped, marked "needs the operator sign-in". The zip is read in memory, never written to disk.
 *
 * One run is one screen: `E2E_REHEARSAL=computer` (1280, the default) or `E2E_REHEARSAL=phone` (390, touch), both
 * actors. Every step leaves a screenshot in `test-results/pilot-n26/<screen>/`. axe runs on the terms screen (both
 * apps), the contact settings and the member's profile.
 *
 * The sign-ups are real; only the emailed code is replaced by `admin-confirm-sign-up` (the `e2e-n26-…@example.com`
 * addresses get no mail). Fictional data only: the studio's phones are 03-0000000 and 050-0000000 (valid for
 * libphonenumber, nobody's number). The Cognito users are deleted at the end; the studio `e2e-n26-…` stays for the
 * operator's cleanup (`tools/scripts/e2e-cleanup.mjs`, never `--apply` from here), and its slug is printed.
 */
test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 20_000 });

const mode = process.env.E2E_REHEARSAL === "phone" ? "phone" : "computer";
const screen: Screen =
  mode === "phone"
    ? { name: "phone-390", width: 390, height: 844, touch: true, audit: true }
    : SCREENS.find((s) => s.name === "laptop-1280")!;
const run = `${Date.now().toString(36)}${mode === "phone" ? "p" : "c"}`;
const owner = newUser("n26", "owner", run);
const member = newUser("n26", "member", run);
const slug = `e2e-n26-${run}`;
const studioName = `e2e-n26 סטודיו ${run}`;
const typeName = "e2e-n26-class";
const productName = "e2e-n26-card";
const memberName = "e2e-n26 מתאמנת";
const contact = {
  phone: "03-0000000",
  phoneShown: "03-000-0000",
  phoneHref: "tel:+97230000000",
  whatsapp: "050-0000000",
  whatsappShown: "050-000-0000",
  whatsappHref: "https://wa.me/972500000000",
  email: `e2e-n26-studio-${run}@example.com`,
  address: "e2e-n26 רחוב הדוגמה 1, עיר לדוגמה",
};
/** consent 1 (docs/legal/consents.md), a sentence of its own: the notice is the full text, not a summary. */
const noticeTitle = "למה הסטודיו שואל, ומה קורה עם התשובות";
const noticeSentence = "אין חובה חוקית למסור את המידע. בלי הצהרה חתומה, הסטודיו רשאי לא לאפשר לך להתאמן.";
const termsHeading = "תנאי השימוש ומדיניות הפרטיות";
const acceptLabel = "קראתי ואני מסכים/ה";
/**
 * The class starts this many minutes after it is made: long enough for everything up to the booking (bookings close
 * at the start), short enough for attendance, which opens 30 minutes before.
 */
const classLeadMinutes = 25;
const operatorToken = process.env.E2E_OPERATOR_TOKEN ?? "";

const outDir = join(e2eRoot, "test-results", "pilot-n26", screen.name);
let shots = 0;
let poolId = "";
let ownerPage: Page;
let memberPage: Page;
let joinLink = "";
let classDate = "";
let classStartsAt = 0;

/** A full-page picture; `fullPage: false` for a form being filled (a full-page shot resizes the viewport). */
async function shot(page: Page, name: string, fullPage = true) {
  shots += 1;
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, `${String(shots).padStart(2, "0")}-${name}.png`), fullPage });
}

/** The terms screen that stands before either app (docs/43 section 2): both texts, no menu, axe, then the accept. */
async function acceptOnTermsScreen(page: Page, label: string, behind: Locator) {
  await expect(page.getByRole("heading", { level: 1, name: termsHeading })).toBeVisible({ timeout: 30_000 });
  // Only now does its absence say anything: before the screen is drawn nothing is there.
  await expect(behind, "nothing of the app behind the terms").toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["תנאי השימוש", "מדיניות הפרטיות"]);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await settle(page);
  await shot(page, `${label}-terms`);
  await expectNoSeriousA11yViolations(page, test.info(), `${label} terms screen ${screen.name}`);
  const accept = page.getByRole("button", { name: acceptLabel });
  await expect(accept).toBeInViewport();
  await accept.click();
  await expect(accept).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  poolId = userPoolId();
  test.skip(!poolId || !process.env.E2E_API_URL, "The dev user pool or API is not resolved: sign in to AWS first.");
  ownerPage = await (await openScreen(browser, screen)).newPage();
  memberPage = await (await openScreen(browser, screen)).newPage();
});

test.afterAll(async () => {
  console.log(`N26 ${screen.name}: ${shots} screenshots, studio ${slug}.`);
  for (const user of [owner, member]) if (poolId && userExists(poolId, user)) deleteUser(poolId, user);
});

test("1a. the owner signs up, accepts the terms on their screen and opens a studio", async () => {
  await ownerPage.goto(`${adminUrl}/login`);
  await settle(ownerPage);
  await ownerPage.getByRole("button", { name: "הרשמה", exact: true }).click();
  await hostedSignUp(ownerPage, owner, () => shot(ownerPage, "owner-signup-form"));
  confirmSignUp(poolId, owner);
  await signIn(ownerPage, adminUrl, owner, { terms: "leave" });
  // Nothing of the console before the terms: not even the list of studios.
  await acceptOnTermsScreen(ownerPage, "owner", ownerPage.getByRole("heading", { level: 1, name: "הסטודיואים שלך" }));

  await expect(ownerPage.getByRole("heading", { level: 1, name: "הסטודיואים שלך" })).toBeVisible();
  await settle(ownerPage);
  await ownerPage.getByRole("textbox", { name: /שם הסטודיו/ }).fill(studioName);
  await ownerPage.getByRole("textbox", { name: /כתובת/ }).fill(slug);
  await ownerPage.getByRole("button", { name: "פתיחת הסטודיו" }).click();
  await ownerPage.waitForURL((url) => url.pathname.startsWith(`/o/${slug}`), { timeout: 30_000 });
  await settle(ownerPage);
  await expect(ownerPage.getByText("מכינים את הסטודיו").first()).toBeVisible();
  await shot(ownerPage, "owner-first-screen-checklist");
});

test("1b. the checklist to a bookable class: a class type, a weekly class starting soon, a punch card", async () => {
  await goTo(ownerPage, "סוגי שיעורים", "סוגי שיעורים");
  await ownerPage.getByRole("button", { name: "סוג שיעור חדש" }).first().click();
  let dialog = ownerPage.getByRole("dialog", { name: "סוג שיעור חדש" });
  await dialog.getByRole("textbox", { name: /^שם/ }).fill(typeName);
  await dialog.getByRole("textbox", { name: /^משך בדקות/ }).fill("50");
  await dialog.getByRole("button", { name: "שמירה" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // A weekly class a few minutes ahead, with no room (docs/42 option A), so that attendance opens in this run.
  await goTo(ownerPage, "מערכת שבועית", "מערכת שבועית");
  await ownerPage.getByRole("button", { name: "שיעור חדש" }).first().click();
  dialog = ownerPage.getByRole("dialog", { name: "שיעור חדש" });
  await dialog.getByRole("combobox", { name: /סוג שיעור/ }).selectOption({ label: typeName });
  await dialog.getByRole("textbox", { name: /^מקומות/ }).fill("6");
  const start = studioParts(new Date(Date.now() + classLeadMinutes * 60_000));
  classDate = start.date;
  const day = dialog.getByRole("textbox", { name: /^תאריך/ });
  await day.fill(ddmmyyyy(start.date));
  await day.press("Tab");
  await dialog.getByRole("combobox", { name: /שעת התחלה/ }).fill(start.time);
  await dialog.getByRole("combobox", { name: /שעת התחלה/ }).press("Tab");
  await expect(dialog.getByRole("checkbox", { name: "שיעור קבוע בכל שבוע" })).toBeChecked();
  await shot(ownerPage, "owner-new-class-dialog", false);
  await dialog.getByRole("button", { name: "יצירת השיעור" }).click();
  await expect(ownerPage.getByText("השיעור נוצר ונפתח להרשמה")).toBeVisible();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  classStartsAt = Date.now() + (classLeadMinutes - 1) * 60_000;

  await goTo(ownerPage, "כרטיסיות ומנויים", "כרטיסיות ומנויים");
  await ownerPage.getByRole("button", { name: "מוצר חדש" }).first().click();
  dialog = ownerPage.getByRole("dialog", { name: "מוצר חדש" });
  await dialog.getByRole("button", { name: "כרטיסייה", exact: true }).click();
  await dialog.getByRole("textbox", { name: /^שם/ }).fill(productName);
  await dialog.getByRole("textbox", { name: /^כניסות/ }).fill("10");
  await dialog.getByRole("textbox", { name: /^תוקף בימים/ }).fill("90");
  await dialog.getByRole("button", { name: "שמירה" }).click();
  await expect(ownerPage.getByText("המוצר נוסף")).toBeVisible();
  await shot(ownerPage, "owner-passes");
});

test("1c. the studio's contact and the health gate in the settings, then the join link", async () => {
  await goTo(ownerPage, "הגדרות", "הגדרות הסטודיו");
  const card = ownerPage.getByRole("region", { name: "יצירת קשר" });
  await card.scrollIntoViewIfNeeded();
  await card.getByRole("textbox", { name: "טלפון" }).fill(contact.phone);
  await card.getByRole("textbox", { name: "וואטסאפ" }).fill(contact.whatsapp);
  await card.getByRole("textbox", { name: "מייל" }).fill(contact.email);
  await card.getByRole("textbox", { name: "כתובת" }).fill(contact.address);
  await card.getByRole("button", { name: "שמירה" }).click();
  await expect(ownerPage.getByText("פרטי הקשר נשמרו")).toBeVisible();

  // What the API stored, read again: phones shown as people here read them.
  await ownerPage.reload();
  await settle(ownerPage);
  await expect(card.getByRole("textbox", { name: "טלפון" })).toHaveValue(contact.phoneShown);
  await expect(card.getByRole("textbox", { name: "וואטסאפ" })).toHaveValue(contact.whatsappShown);
  await expect(card.getByRole("textbox", { name: "מייל" })).toHaveValue(contact.email);
  await expect(card.getByRole("textbox", { name: "כתובת" })).toHaveValue(contact.address);
  await card.scrollIntoViewIfNeeded();
  await shot(ownerPage, "owner-contact-settings", false);
  await expectNoSeriousA11yViolations(ownerPage, test.info(), `contact settings ${screen.name}`, "#settings-contact");

  // First week: bookings only with a signed health declaration, so the member meets the form.
  const gate = ownerPage.getByRole("switch", { name: "הרשמה רק עם הצהרת בריאות חתומה" });
  await ownerPage.getByText("הרשמה רק עם הצהרת בריאות חתומה", { exact: true }).click();
  await expect(ownerPage.getByText("מעכשיו הרשמה לשיעור דורשת הצהרת בריאות חתומה")).toBeVisible();
  await expect(gate).toBeChecked();

  await goTo(ownerPage, "הזמנות", "הזמנות");
  await ownerPage.getByRole("button", { name: "יצירת קישור" }).click();
  const field = ownerPage.getByRole("textbox", { name: "קישור ההצטרפות החדש" });
  await expect(field).toBeVisible();
  joinLink = await field.inputValue();
  expect(joinLink).toContain("/join#");
  await shot(ownerPage, "owner-join-link");
});

test("2a. the member: the join link, the sign-up, the terms on their screen, joining; the owner gives a pass", async () => {
  const code = joinLink.split("#")[1]!;
  await memberPage.goto(`${clientUrl}/join#${code}`);
  await settle(memberPage);
  await memberPage.getByRole("button", { name: "הרשמה", exact: true }).click();
  const answer = await brandedSignUp(memberPage, member);
  expect(answer, "the member's sign-up did not reach the code screen").toBeNull();
  confirmSignUp(poolId, member);
  await brandedSignIn(memberPage, member);
  if (!memberPage.url().includes("/join")) await memberPage.goto(`${clientUrl}/join#${code}`);
  // The join form waits behind the terms.
  await acceptOnTermsScreen(memberPage, "member", memberPage.getByRole("textbox", { name: /איך קוראים לך/ }));

  await settle(memberPage);
  await memberPage.getByRole("textbox", { name: /איך קוראים לך/ }).fill(memberName);
  await shot(memberPage, "member-join");
  await memberPage.getByRole("button", { name: "הצטרפות", exact: true }).click();
  await memberPage.waitForURL((url) => !url.pathname.startsWith("/join"), { timeout: 30_000 });
  await settle(memberPage);
  await shot(memberPage, "member-home-after-join");

  // The owner finds the new person, sees the acceptance on the card (A1) and gives the pass.
  await goTo(ownerPage, "אנשים", "אנשים");
  await ownerPage
    .getByRole("link", { name: new RegExp(memberName) })
    .first()
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1 })).toBeVisible();
  await settle(ownerPage);
  await expect(ownerPage.getByText(/^אושרו ב-/)).toBeVisible();
  await ownerPage.getByRole("button", { name: "מתן כרטיסייה או מנוי" }).click();
  const grant = ownerPage.getByRole("dialog", { name: /מתן כרטיסייה או מנוי ל/ });
  await grant.getByRole("combobox", { name: /^מוצר/ }).selectOption({ label: productName });
  await grant.getByRole("button", { name: "מתן", exact: true }).click();
  await expect(grant).toBeHidden({ timeout: 15_000 });
  await shot(ownerPage, "owner-person-card");
});

test("2b. the member: the studio's contact on the profile, the full health notice, the signature", async () => {
  await memberPage.goto(`${clientUrl}/profile`);
  await settle(memberPage);
  const card = memberPage.getByRole("region", { name: "יצירת קשר עם הסטודיו" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("link", { name: /^טלפון/ })).toHaveAttribute("href", contact.phoneHref);
  await expect(card.getByRole("link", { name: /^טלפון/ })).toContainText(contact.phoneShown);
  await expect(card.getByRole("link", { name: /^וואטסאפ/ })).toHaveAttribute("href", contact.whatsappHref);
  await expect(card.getByRole("link", { name: /^מייל/ })).toHaveAttribute("href", `mailto:${contact.email}`);
  await expect(card).toContainText(contact.address);
  await card.scrollIntoViewIfNeeded();
  await shot(memberPage, "member-profile-contact");
  await expectNoSeriousA11yViolations(memberPage, test.info(), `member profile ${screen.name}`);

  await memberPage.getByRole("link", { name: /^הצהרת בריאות/ }).click();
  await expect(memberPage.getByRole("heading", { level: 1, name: "הצהרת בריאות" })).toBeVisible();
  await settle(memberPage);
  // Consent 1 in full, inside the form it explains, above the questions.
  const form = memberPage.getByRole("form", { name: "מילוי ההצהרה" });
  const notice = form.getByRole("region", { name: noticeTitle });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(noticeSentence);
  await expect(notice).toContainText(studioName);
  await shot(memberPage, "member-health-notice", false);

  const questions = form.getByRole("group", { name: "שאלות ההצהרה" }).getByRole("group");
  await expect(questions.first()).toBeVisible();
  const count = await questions.count();
  for (let index = 0; index < count; index++) {
    const no = questions.nth(index).getByRole("radio", { name: "לא" });
    await no.check();
    await expect(no).toBeChecked();
  }
  await form.getByRole("textbox", { name: /^שם מלא/ }).fill(memberName);
  const read = form.getByRole("checkbox", { name: /קראתי את השאלות/ });
  await read.check();
  await read.scrollIntoViewIfNeeded();
  await shot(memberPage, "member-health-form", false);
  await form.getByRole("button", { name: "חתימה ושליחה" }).click();
  await expect(memberPage.getByRole("region", { name: /המצב שלך/ })).toContainText(/חתומה|נשמרה/);
  await shot(memberPage, "member-health-signed");
});

test("2c. the member books the class", async () => {
  expect(Date.now(), "the class started before the member could book it; raise classLeadMinutes").toBeLessThan(
    classStartsAt,
  );
  await memberPage.goto(`${clientUrl}/book`);
  await settle(memberPage);
  // The timetable opens on today; a class past midnight is on tomorrow's day in the week strip.
  if (classDate !== studioDay(0)) {
    await memberPage
      .getByRole("button", { name: new RegExp(`^\\S+ ${Number(classDate.slice(8, 10))},`) })
      .first()
      .click();
    await settle(memberPage);
  }
  await shot(memberPage, "member-timetable");
  await memberPage
    .getByRole("button", { name: new RegExp(`^הרשמה .*${typeName}`) })
    .first()
    .click();
  const sheet = memberPage.getByRole("dialog", { name: new RegExp(`הרשמה לשיעור.*${typeName}`) });
  await sheet.getByRole("button", { name: "אישור ההרשמה" }).click();
  await expect(memberPage.getByText(/נרשמת לשיעור\./)).toBeVisible();
  await shot(memberPage, "member-booked");
});

test("3. the owner marks the member attended", async () => {
  await goTo(ownerPage, "מערכת שבועית", "מערכת שבועית");
  await ownerPage
    .getByRole("link", { name: new RegExp(typeName) })
    .first()
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: typeName })).toBeVisible();
  await settle(ownerPage);
  const roster = ownerPage.getByRole("region", { name: "משתתפים" });
  await expect(roster).toContainText(memberName);
  const present = roster.getByRole("button", { name: "הגיע.ה", exact: true });
  await present.click();
  await expect(present).toHaveAttribute("aria-pressed", "true");
  await shot(ownerPage, "owner-attendance");
});

test("4. the operator export holds the member and the booking (needs the operator sign-in)", async ({ request }) => {
  test.skip(
    !operatorToken,
    "Needs the operator sign-in: set E2E_OPERATOR_TOKEN to the access token of an operator sign-in with MFA, younger than ten minutes.",
  );
  const me = await ok<{ memberships: { organization: { id: string; slug: string } }[] }>(ownerPage, "GET", "/me");
  const organizationId = me.memberships.find((item) => item.organization.slug === slug)?.organization.id;
  expect(organizationId, `the owner is not a member of ${slug}`).toBeTruthy();

  const response = await request.post(
    `${process.env.E2E_API_URL}/api/v1/platform/organizations/${organizationId}/export`,
    { headers: { Authorization: `Bearer ${operatorToken}` } },
  );
  // Only the status and the API's problem code are shown: never the token or the request.
  expect(
    response.status(),
    `the export answered ${response.status()}: ${response.ok() ? "" : (await response.text()).slice(0, 300)}`,
  ).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/zip");
  expect(response.headers()["x-tempo-export-counts"]).toContain("bookings=1");

  // In memory only: the zip holds members' data and has no place on disk.
  const files = unzip(await response.body());
  const people = csvRecords(files.get("people.csv") ?? Buffer.alloc(0));
  expect(
    people.map((person) => person.display_name),
    "people.csv holds the member",
  ).toContain(memberName);
  const bookings = csvRecords(files.get("bookings.csv") ?? Buffer.alloc(0));
  expect(bookings, "bookings.csv holds one row").toHaveLength(1);
  expect(bookings[0]).toMatchObject({ person_name: memberName, class_name: typeName, attended: "true" });
});

test("5. cleanup: the two logins go, the studio stays for the operator's cleanup", async () => {
  // As pilot-n24: the Cognito users are deleted here (and in afterAll when a step failed before this one); the studio
  // and what it holds stay on dev for tools/scripts/e2e-cleanup.mjs, which matches the `e2e-` slug.
  for (const user of [owner, member]) deleteUser(poolId, user);
  for (const user of [owner, member]) expect(userExists(poolId, user), `${user.email} is still there`).toBe(false);
  console.log(`N26 ${screen.name}: studio ${slug} left on dev for the operator's cleanup.`);
});
