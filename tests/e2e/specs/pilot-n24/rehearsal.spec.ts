import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  acceptTerms,
  confirmSignUp,
  deleteUser,
  newUser,
  signIn,
  userExists,
  userPoolId,
  type User,
} from "../../support/accounts";
import { adminUrl, clientUrl, e2eRoot } from "../../support/env";
import { measureFit, openScreen, SCREENS, settle, type Screen } from "../../support/screens";
import { studioDay } from "../../support/studio";

/**
 * Pilot rehearsal (board #667, O2-2 and O2-3), against the dev API and the dev sites, as a new studio owner and a new
 * member would go: `docs/pilot/owner-first-hour.md` step by step, then the member's first visit (the join link, a self
 * sign-up through the allow list, the health declaration, a booking and a cancellation).
 *
 * One run is one screen: `E2E_REHEARSAL=computer` (1280, the default) or `E2E_REHEARSAL=phone` (390, touch). Both actors
 * use it. Every step leaves a screenshot in `test-results/pilot-n24/<screen>/`, and every word the pilot kit puts in
 * bold for that step is looked up on the screen: the misses go to `kit-check.json` there (a finding, not a failure).
 *
 * The sign-ups are real Hosted UI sign-ups; only the emailed code is replaced by `admin-confirm-sign-up`, because the
 * e2e addresses (`e2e-n24-…@example.com`, on the dev allow list) receive no mail. Fictional data only. The Cognito
 * users are deleted at the end; the studio `e2e-n24-…` stays for the operator's cleanup (never `--apply` from here).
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
const owner = newUser("n24", "owner", run);
const member = newUser("n24", "member", run);
const slug = `e2e-n24-${run}`;
const studioName = `e2e-n24 סטודיו ${run}`;
const typeName = "e2e-n24-class";
const productName = "e2e-n24-card";
const memberName = "e2e-n24 מתאמנת";
const classDay = studioDay(1);
const classTime = "10:00";

const outDir = join(e2eRoot, "test-results", "pilot-n24", screen.name);
const misses: { step: string; word: string }[] = [];
const notes: string[] = [];
let shots = 0;
let poolId = "";
let ownerPage: Page;
let memberPage: Page;
let joinLink = "";

const admin = (path: string) => `${adminUrl}/o/${slug}${path}`;
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** A full-page picture; `fullPage: false` for a form being filled (a full-page shot resizes the viewport). */
async function shot(page: Page, name: string, fullPage = true) {
  shots += 1;
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, `${String(shots).padStart(2, "0")}-${name}.png`), fullPage });
}

/**
 * The pilot kit's bold words for a step, looked up in the page's text, labels and options (hidden menus included).
 * `shownOnlyWhen` names the words the screen shows only in some states (a browser feature, a choice in the form):
 * when one is not there, the run notes why instead of counting a kit miss (board #686, the same five on every run).
 */
async function kit(page: Page, step: string, words: string[], shownOnlyWhen: Record<string, string> = {}) {
  const read = () =>
    page.evaluate(() => {
      const parts = [document.body.textContent ?? ""];
      for (const el of document.querySelectorAll("[aria-label],[title],[placeholder]")) {
        parts.push(
          el.getAttribute("aria-label") ?? "",
          el.getAttribute("title") ?? "",
          el.getAttribute("placeholder") ?? "",
        );
      }
      return parts.join(" ").replace(/\s+/g, " ");
    });
  // A part of the screen can arrive after the rest: look again for up to 5 s before calling a word missing.
  let missing = words;
  for (let tries = 0; tries < 10 && missing.length > 0; tries++) {
    if (tries > 0) await page.waitForTimeout(500);
    const text = await read();
    missing = words.filter((word) => !text.includes(word));
  }
  for (const word of missing) {
    if (word in shownOnlyWhen) notes.push(`${step}: "${word}" not shown here, it appears only ${shownOnlyWhen[word]}`);
    else misses.push({ step, word });
  }
}

/** A click on the console's menu, as a person goes from screen to screen (the drawer on a narrow screen). */
async function goTo(page: Page, label: string, heading: string | RegExp) {
  const link = page.getByRole("navigation", { name: "ניהול הסטודיו" }).getByRole("link", { name: label, exact: true });
  // On a phone the menu is a drawer, and the last one may still be closing: open it when the link is not usable.
  const clicked = await link
    .click({ timeout: 2_000 })
    .then(() => true)
    .catch(() => false);
  if (!clicked) {
    await page.getByRole("button", { name: "התפריט של הסטודיו" }).click();
    await link.click();
  }
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  await settle(page);
}

/** The Hosted UI's sign-up form, from wherever the app sent the page (its sign-in form links to it). */
async function hostedSignUp(page: Page, user: User): Promise<string> {
  await page.waitForURL((url) => url.hostname.endsWith(".amazoncognito.com"), { timeout: 30_000 });
  if (!page.url().includes("/signup"))
    await page
      .getByRole("link", { name: /sign up/i })
      .first()
      .click();
  await page.waitForURL((url) => url.pathname.includes("/signup"));
  const form = page
    .locator("form")
    .filter({ has: page.locator('input[name="password"]:visible') })
    .first();
  await form.locator('input[name="username"], input[name="email"]').first().fill(user.email);
  await form.locator('input[name="password"]').fill(user.password);
  await shot(page, `signup-form-${user.email.includes("owner") ? "owner" : "member"}`);
  await form.locator('[name="signUpButton"], button[type="submit"], input[type="submit"]').first().click();
  await page.waitForLoadState("load");
  await page.waitForTimeout(1500);
  return page.url();
}

/**
 * The member app's own sign-up (WL5): email and password, then the code screen. Returns null when the code screen
 * opened, or the text the form showed instead (a refusal).
 */
async function brandedSignUp(page: Page, user: User): Promise<string | null> {
  const heading = page.getByRole("heading", { name: "הרשמה", exact: true });
  const fromSignIn = page.getByText("אין לכם חשבון? להרשמה", { exact: true });
  await expect(heading.or(fromSignIn)).toBeVisible({ timeout: 20_000 });
  if (!(await heading.isVisible())) await fromSignIn.click();
  await expect(heading).toBeVisible();
  await page.getByRole("textbox", { name: "אימייל" }).fill(user.email);
  await page.locator('input[type="password"]').fill(user.password);
  await page.getByRole("button", { name: "יצירת חשבון" }).click();
  const codeScreen = page.getByRole("heading", { name: "אימות האימייל" });
  const shown = await codeScreen
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (shown) return null;
  return (await page.locator("form").first().innerText()).replace(/\s+/g, " ").slice(0, 300);
}

test.beforeAll(async ({ browser }) => {
  poolId = userPoolId();
  test.skip(!poolId || !process.env.E2E_API_URL, "The dev user pool or API is not resolved: sign in to AWS first.");
  ownerPage = await (await openScreen(browser, screen)).newPage();
  memberPage = await (await openScreen(browser, screen)).newPage();
});

test.afterAll(async () => {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, "kit-check.json"),
    JSON.stringify({ run, slug, screen: screen.name, misses, notes }, null, 2),
  );
  console.log(
    `N24 ${screen.name}: ${shots} screenshots, ${misses.length} kit words not found, studio ${slug} left on dev.`,
  );
  for (const user of [owner, member]) if (poolId && userExists(poolId, user)) deleteUser(poolId, user);
});

test("O2-2 a. sign-up and a new studio (before everything)", async () => {
  await ownerPage.goto(`${adminUrl}/login`);
  await settle(ownerPage);
  await kit(ownerPage, "sign-up", ["הרשמה", "התחברות"]);
  await shot(ownerPage, "owner-login");
  await ownerPage.getByRole("button", { name: "הרשמה", exact: true }).click();
  const after = await hostedSignUp(ownerPage, owner);
  await shot(ownerPage, "owner-signup-sent");
  notes.push(`owner sign-up ended on ${new URL(after).pathname}`);
  confirmSignUp(poolId, owner);
  await signIn(ownerPage, adminUrl, owner);
  await expect(ownerPage.getByRole("heading", { level: 1, name: "הסטודיואים שלך" })).toBeVisible();
  await settle(ownerPage);
  await kit(ownerPage, "studios", ["הסטודיואים שלך", "פתיחת סטודיו חדש", "שם הסטודיו", "כתובת", "פתיחת הסטודיו"]);
  await shot(ownerPage, "owner-studios");
  await ownerPage.getByRole("textbox", { name: /שם הסטודיו/ }).fill(studioName);
  await ownerPage.getByRole("textbox", { name: /כתובת/ }).fill(slug);
  await ownerPage.getByRole("button", { name: "פתיחת הסטודיו" }).click();
  await ownerPage.waitForURL((url) => url.pathname.startsWith(`/o/${slug}`), { timeout: 30_000 });
  await settle(ownerPage);
  await kit(ownerPage, "after opening", ["חברי הסטודיו", "מכינים את הסטודיו", "אפשר אחר כך", "בוצע", "אבטחת החשבון"]);
  await shot(ownerPage, "owner-first-screen-checklist");
});

test("O2-2 b. steps 1 to 4: studio details, a class type, a weekly class, a punch card", async () => {
  // 1. Studio details.
  await goTo(ownerPage, "הגדרות", "הגדרות הסטודיו");
  await kit(ownerPage, "1 studio details", ["פרטי הסטודיו", "שם הסטודיו", "שפת ברירת המחדל", "אזור הזמן"]);
  await shot(ownerPage, "step1-settings");

  // 2. A class type.
  await goTo(ownerPage, "סוגי שיעורים", "סוגי שיעורים");
  await ownerPage.getByRole("button", { name: "סוג שיעור חדש" }).first().click();
  let dialog = ownerPage.getByRole("dialog", { name: "סוג שיעור חדש" });
  await expect(dialog).toBeVisible();
  await kit(ownerPage, "2 class type", ["קטגוריה", "משך בדקות", "צבע בלוח", "תיאור"]);
  await dialog.getByRole("textbox", { name: /^שם/ }).fill(typeName);
  await dialog.getByRole("textbox", { name: /^משך בדקות/ }).fill("50");
  await shot(ownerPage, "step2-class-type-dialog");
  await dialog.getByRole("button", { name: "שמירה" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // 3. A weekly class, tomorrow at 10:00, with no room (docs/42 option A).
  await goTo(ownerPage, "מערכת שבועית", "מערכת שבועית");
  await ownerPage.getByRole("button", { name: "שיעור חדש" }).first().click();
  dialog = ownerPage.getByRole("dialog", { name: "שיעור חדש" });
  await expect(dialog).toBeVisible();
  await kit(ownerPage, "3 weekly class", [
    "סוג שיעור",
    "שעת התחלה",
    "משך בדקות",
    "חדר",
    "מדריך.ה",
    "מקומות",
    "שיעור קבוע בכל שבוע",
    "בלי חדר",
  ]);
  await dialog.getByRole("combobox", { name: /סוג שיעור/ }).selectOption({ label: typeName });
  await dialog.getByRole("textbox", { name: /^מקומות/ }).fill("6");
  const day = dialog.getByRole("textbox", { name: /^תאריך/ });
  await day.fill(ddmmyyyy(classDay));
  await day.press("Tab");
  await dialog.getByRole("combobox", { name: /שעת התחלה/ }).fill(classTime);
  await dialog.getByRole("combobox", { name: /שעת התחלה/ }).press("Tab");
  await expect(dialog.getByRole("checkbox", { name: "שיעור קבוע בכל שבוע" })).toBeChecked();
  await shot(ownerPage, "step3-new-class-dialog");
  await dialog.getByRole("button", { name: "יצירת השיעור" }).click();
  await expect(ownerPage.getByText("השיעור נוצר ונפתח להרשמה")).toBeVisible();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await goTo(ownerPage, "שיעורים קבועים", "שיעורים קבועים");
  await shot(ownerPage, "step3-weekly-classes");

  // 4. A punch card (and a look at the membership's fields).
  await goTo(ownerPage, "כרטיסיות ומנויים", "כרטיסיות ומנויים");
  await kit(ownerPage, "4 passes page", ["מוצר חדש", "ייבוא כרטיסיות ומנויים"]);
  await ownerPage.getByRole("button", { name: "מוצר חדש" }).first().click();
  dialog = ownerPage.getByRole("dialog", { name: "מוצר חדש" });
  await expect(dialog).toBeVisible();
  await kit(ownerPage, "4 punch card", ["סוג המוצר", "כרטיסייה", "מנוי", "כניסות", "תוקף בימים", "מחיר בשקלים"]);
  await dialog.getByRole("button", { name: "מנוי לתקופה", exact: true }).click();
  await kit(ownerPage, "4 membership", ["שיעורים בשבוע", "ללא הגבלת שיעורים"], {
    "שיעורים בשבוע": 'when the membership has a weekly limit (not "ללא הגבלת שיעורים")',
  });
  await shot(ownerPage, "step4-membership-fields");
  await dialog.getByRole("button", { name: "כרטיסייה", exact: true }).click();
  await dialog.getByRole("textbox", { name: /^שם/ }).fill(productName);
  await dialog.getByRole("textbox", { name: /^כניסות/ }).fill("10");
  await dialog.getByRole("textbox", { name: /^תוקף בימים/ }).fill("90");
  await shot(ownerPage, "step4-punch-card-dialog");
  await dialog.getByRole("button", { name: "שמירה" }).click();
  await expect(ownerPage.getByText("המוצר נוסף")).toBeVisible();
});

test("O2-2 c. steps 5 and 6: the join link and the people screens; the health form is required", async () => {
  // 5. The join link.
  await goTo(ownerPage, "הזמנות", "הזמנות");
  await kit(ownerPage, "5 invitations", ["קישור הצטרפות למתאמנים", "יצירת קישור", "הזמנה חדשה"]);
  await ownerPage.getByRole("button", { name: "יצירת קישור" }).click();
  const field = ownerPage.getByRole("textbox", { name: "קישור ההצטרפות החדש" });
  await expect(field).toBeVisible();
  joinLink = await field.inputValue();
  expect(joinLink).toContain("/join#");
  await kit(ownerPage, "5 join link made", ["החלפת הקישור", "שיתוף", "העתקה"], {
    שיתוף: "where the browser can share (navigator.share: a phone, not headless Chromium)",
  });
  await shot(ownerPage, "step5-join-link");

  // 6. People: the import and the new-person screens.
  await goTo(ownerPage, "אנשים", "אנשים");
  await kit(ownerPage, "6 people", ["ייבוא מקובץ", "אדם חדש"]);
  await shot(ownerPage, "step6-people");
  await ownerPage.goto(admin("/people/import"));
  await settle(ownerPage);
  await shot(ownerPage, "step6-import");

  // First week: bookings only with a signed health declaration, so the member meets the form (O2-3).
  await goTo(ownerPage, "הגדרות", "הגדרות הסטודיו");
  await kit(
    ownerPage,
    "first week settings",
    ["הרשמה לשיעורים", "הרשמה רק עם הצהרת בריאות חתומה", "האפליקציה בטלפון ובמחשב", "התקנת האפליקציה"],
    {
      "האפליקציה בטלפון ובמחשב": "where the browser offers to install the console (the kit says so)",
      "התקנת האפליקציה": "where the browser offers to install the console (the kit says so)",
    },
  );
  const gate = ownerPage.getByRole("switch", { name: "הרשמה רק עם הצהרת בריאות חתומה" });
  await ownerPage.getByText("הרשמה רק עם הצהרת בריאות חתומה", { exact: true }).click();
  await expect(ownerPage.getByText("מעכשיו הרשמה לשיעור דורשת הצהרת בריאות חתומה")).toBeVisible();
  await settle(ownerPage);
  await ownerPage.reload();
  await settle(ownerPage);
  await expect(gate).toBeChecked();
  await shot(ownerPage, "first-week-booking-policy");
});

test("O2-3 a. the member: the join link, a refused stranger, the sign-up, joining", async () => {
  const code = joinLink.split("#")[1]!;
  await memberPage.goto(`${clientUrl}/join#${code}`);
  await settle(memberPage);
  await shot(memberPage, "member-join-signed-out");

  // An address that is not on the dev allow list is refused (#97 option B), on the app's own sign-up form (WL5).
  const stranger: User = { email: `e2e-n24-stranger-${run}@tempo-e2e.invalid`, password: member.password };
  await memberPage.getByRole("button", { name: "הרשמה", exact: true }).click();
  const strangerAnswer = await brandedSignUp(memberPage, stranger);
  notes.push(`stranger sign-up: ${strangerAnswer ?? "reached the code screen (NOT refused)"}`);
  await shot(memberPage, "member-stranger-refused");
  expect.soft(strangerAnswer, "a sign-up off the allow list was not refused").not.toBeNull();
  if (poolId && userExists(poolId, stranger)) deleteUser(poolId, stranger);

  // The member's own sign-up (example.com is on the list).
  await memberPage.goto(`${clientUrl}/join#${code}`);
  await settle(memberPage);
  await memberPage.getByRole("button", { name: "הרשמה", exact: true }).click();
  const memberAnswer = await brandedSignUp(memberPage, member);
  expect(memberAnswer, "the member's sign-up did not reach the code screen").toBeNull();
  await shot(memberPage, "member-signup-code-screen");
  confirmSignUp(poolId, member);
  // The member signs in on the app's own form, as after typing the emailed code: email, then the password.
  await memberPage.goto(`${clientUrl}/login`);
  await memberPage.getByRole("textbox", { name: "אימייל" }).fill(member.email);
  await memberPage.getByRole("button", { name: "המשך", exact: true }).click();
  const withPassword = memberPage.getByRole("button", { name: "כניסה עם סיסמה" });
  const passwordHeading = memberPage.getByRole("heading", { name: "הסיסמה שלכם" });
  await expect(withPassword.or(passwordHeading)).toBeVisible({ timeout: 20_000 });
  if (await withPassword.isVisible()) await withPassword.click();
  await memberPage.locator('input[type="password"]').fill(member.password);
  await memberPage.getByRole("button", { name: "כניסה", exact: true }).click();
  // The app then offers a passkey for next time; a member can skip it.
  const passkeyOffer = memberPage.getByRole("heading", { name: "בפעם הבאה, בלי סיסמה" });
  await passkeyOffer.waitFor({ timeout: 15_000 }).catch(() => undefined);
  if (await passkeyOffer.isVisible()) {
    await shot(memberPage, "member-passkey-offer");
    await memberPage.getByRole("button", { name: "לא עכשיו", exact: true }).click();
  }
  await memberPage.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
  await acceptTerms(memberPage);
  if (!memberPage.url().includes("/join")) await memberPage.goto(`${clientUrl}/join#${code}`);
  await settle(memberPage);
  await shot(memberPage, "member-join-signed-in");
  await memberPage.getByRole("textbox", { name: /איך קוראים לך/ }).fill(memberName);
  await memberPage.getByRole("button", { name: "הצטרפות", exact: true }).click();
  await memberPage.waitForURL((url) => !url.pathname.startsWith("/join"), { timeout: 30_000 });
  await settle(memberPage);
  await shot(memberPage, "member-home-after-join");

  // The owner gives the pass on the person card (step 6's last part).
  await goTo(ownerPage, "אנשים", "אנשים");
  await ownerPage
    .getByRole("link", { name: new RegExp(memberName) })
    .first()
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1 })).toBeVisible();
  await settle(ownerPage);
  await kit(ownerPage, "6 person card", ["כרטיסיות ומנויים", "מתן כרטיסייה או מנוי", "הזמנה לאפליקציה"], {
    "הזמנה לאפליקציה": "for a person with no account yet (this card is the member who just joined)",
  });
  await ownerPage.getByRole("button", { name: "מתן כרטיסייה או מנוי" }).click();
  const grant = ownerPage.getByRole("dialog", { name: /מתן כרטיסייה או מנוי ל/ });
  await grant.getByRole("combobox", { name: /^מוצר/ }).selectOption({ label: productName });
  await shot(ownerPage, "step6-grant-pass");
  await grant.getByRole("button", { name: "מתן", exact: true }).click();
  await expect(grant).toBeHidden({ timeout: 15_000 });
});

test("O2-3 b. the member: the health form, a booking, a cancellation", async () => {
  const bookButton = () => memberPage.getByRole("button", { name: new RegExp(`^הרשמה .*${typeName}`) }).first();
  // The class is tomorrow; the timetable opens on today, so pick its day in the week strip.
  const openClassDay = async () => {
    const dayNumber = Number(classDay.slice(8, 10));
    await memberPage
      .getByRole("button", { name: new RegExp(`^\\S+ ${dayNumber},`) })
      .first()
      .click();
    await settle(memberPage);
  };
  await memberPage.goto(`${clientUrl}/book`);
  await settle(memberPage);
  await openClassDay();
  await shot(memberPage, "member-timetable");
  await bookButton().click();
  let sheet = memberPage.getByRole("dialog", { name: new RegExp(`הרשמה לשיעור.*${typeName}`) });
  await sheet.getByRole("button", { name: "אישור ההרשמה" }).click();
  await expect(sheet.getByText("הסטודיו מבקש הצהרת בריאות חתומה לפני ההרשמה לשיעורים.")).toBeVisible();
  await shot(memberPage, "member-health-required");
  await sheet.getByRole("link", { name: "למילוי הצהרת הבריאות" }).click();

  await expect(memberPage.getByRole("heading", { level: 1, name: "הצהרת בריאות" })).toBeVisible();
  await settle(memberPage);
  const questions = memberPage.getByRole("group", { name: "שאלות ההצהרה" }).getByRole("group");
  await expect(questions.first()).toBeVisible();
  const count = await questions.count();
  for (let index = 0; index < count; index++) {
    const no = questions.nth(index).getByRole("radio", { name: "לא" });
    await no.check();
    await expect(no).toBeChecked();
  }
  const signer = memberPage.getByRole("textbox", { name: /^שם מלא/ });
  await signer.fill(memberName);
  await expect(signer).toHaveValue(memberName);
  const read = memberPage.getByRole("checkbox", { name: /קראתי את השאלות/ });
  await read.check();
  notes.push(`health form: ${count} questions answered`);
  // A phone turned sideways, or a window made taller, must not empty a half-filled form.
  await memberPage.setViewportSize({ width: screen.width, height: screen.height + 300 });
  await memberPage.waitForTimeout(500);
  const kept = (await signer.inputValue()) === memberName && (await read.isChecked());
  notes.push(
    kept ? "health form kept its answers on a resize" : "FINDING: the health form empties on a viewport resize",
  );
  expect.soft(kept, "the health form lost its answers when the viewport changed size").toBe(true);
  await memberPage.setViewportSize({ width: screen.width, height: screen.height });
  if (!kept) {
    for (let index = 0; index < count; index++) await questions.nth(index).getByRole("radio", { name: "לא" }).check();
    await signer.fill(memberName);
    await read.check();
  }
  await read.scrollIntoViewIfNeeded();
  await shot(memberPage, "member-health-form", false);
  await memberPage.getByRole("button", { name: "חתימה ושליחה" }).click();
  await expect(memberPage.getByRole("region", { name: /המצב שלך/ })).toContainText(/חתומה|נשמרה/);
  await shot(memberPage, "member-health-signed");

  await memberPage.goto(`${clientUrl}/book`);
  await settle(memberPage);
  await openClassDay();
  await bookButton().click();
  sheet = memberPage.getByRole("dialog", { name: new RegExp(`הרשמה לשיעור.*${typeName}`) });
  await sheet.getByRole("button", { name: "אישור ההרשמה" }).click();
  await expect(memberPage.getByText(/נרשמת לשיעור\./)).toBeVisible();
  await shot(memberPage, "member-booked");

  // Step 7 on the owner's side: the checklist marks the first booking.
  await ownerPage.goto(admin(""));
  await settle(ownerPage);
  await shot(ownerPage, "step7-checklist-after-booking");

  // The cancellation, from the member's bookings.
  await memberPage.goto(`${clientUrl}/bookings`);
  await settle(memberPage);
  await shot(memberPage, "member-bookings");
  await memberPage
    .getByRole("link", { name: new RegExp(typeName) })
    .first()
    .click();
  await memberPage.waitForURL((url) => url.pathname.startsWith("/classes/"));
  await expect(memberPage.getByRole("button", { name: "ביטול הרשמה", exact: true })).toBeVisible();
  await settle(memberPage);
  await shot(memberPage, "member-class-page");
  await memberPage.getByRole("button", { name: "ביטול הרשמה", exact: true }).click();
  const confirm = memberPage.getByRole("dialog", { name: "לבטל את ההרשמה?" });
  await expect(confirm).toBeVisible();
  await shot(memberPage, "member-cancel-confirm");
  await confirm.getByRole("button", { name: "ביטול ההרשמה", exact: true }).click();
  await expect(confirm).toBeHidden({ timeout: 15_000 });
  await settle(memberPage);
  await shot(memberPage, "member-after-cancel");
});

test("O2-2 d. what can wait: brand and a room; the phone fit", async () => {
  await goTo(ownerPage, "הגדרות", "הגדרות הסטודיו");
  await kit(ownerPage, "later brand", [
    "מיתוג",
    "שם האפליקציה",
    "לוגו",
    "צבע המותג",
    "סמל למסך הבית",
    "כך זה נראה בטלפון",
    "שמירת המיתוג",
  ]);
  await ownerPage.getByRole("radiogroup", { name: "צבע המותג" }).getByRole("radio").nth(2).click();
  await ownerPage.getByRole("button", { name: "שמירת המיתוג" }).click();
  await expect(ownerPage.getByText("המיתוג נשמר")).toBeVisible();
  await shot(ownerPage, "later-brand");

  await goTo(ownerPage, "חדרים", "חדרים");
  await ownerPage.getByRole("button", { name: "חדר חדש" }).first().click();
  const dialog = ownerPage.getByRole("dialog", { name: "חדר חדש" });
  await dialog.getByRole("textbox", { name: /^שם/ }).fill("e2e-n24-room");
  await dialog.getByRole("textbox", { name: /^מקומות/ }).fill("6");
  await dialog.getByRole("button", { name: "שמירה" }).click();
  const map = ownerPage.getByRole("dialog", { name: /מפת החדר/ });
  await expect(map).toBeVisible({ timeout: 15_000 });
  await settle(ownerPage);
  await shot(ownerPage, "later-room-map");
  await map.getByRole("button", { name: "שמירה" }).click();
  await expect(map).toBeHidden({ timeout: 15_000 });

  await ownerPage.goto(admin(""));
  await settle(ownerPage);
  await kit(ownerPage, "today", ["היום בסטודיו"]);
  await shot(ownerPage, "end-home");

  const fit = await measureFit(ownerPage, screen);
  expect.soft(fit.overflow, `the console home scrolls sideways at ${screen.width}px`).toBeLessThanOrEqual(0);
});
