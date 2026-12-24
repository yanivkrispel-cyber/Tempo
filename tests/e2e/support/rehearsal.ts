import { expect, type Page } from "@playwright/test";
import type { User } from "./accounts";
import { clientUrl } from "./env";
import { settle } from "./screens";

/**
 * The steps the pilot rehearsals (specs/pilot-n24, specs/pilot-n26) share: the console's menu, the two sign-up forms
 * and the member app's own sign-in. Each takes the page of the actor it acts for.
 */

/** A date the console's date field takes: DD.MM.YYYY from YYYY-MM-DD. */
export const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** A click on the console's menu, as a person goes from screen to screen (the drawer on a narrow screen). */
export async function goTo(page: Page, label: string, heading: string | RegExp) {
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

/**
 * The Hosted UI's sign-up form, from wherever the app sent the page (its sign-in form links to it). `filled` runs once
 * the form is filled, before it is sent (a screenshot). Answers the URL the page ended on.
 */
export async function hostedSignUp(page: Page, user: User, filled?: () => Promise<void>): Promise<string> {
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
  await filled?.();
  await form.locator('[name="signUpButton"], button[type="submit"], input[type="submit"]').first().click();
  await page.waitForLoadState("load");
  await page.waitForTimeout(1500);
  return page.url();
}

/**
 * The member app's own sign-up (WL5): email and password, then the code screen. Returns null when the code screen
 * opened, or the text the form showed instead (a refusal).
 */
export async function brandedSignUp(page: Page, user: User): Promise<string | null> {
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

/**
 * The member signs in on the app's own form, as after typing the emailed code: email, then the password, then the
 * passkey offer skipped (`offered` runs while it is on the screen). Ends once the page left /login; the terms are
 * left to the caller.
 */
export async function brandedSignIn(page: Page, user: User, offered?: () => Promise<void>) {
  await page.goto(`${clientUrl}/login`);
  await page.getByRole("textbox", { name: "אימייל" }).fill(user.email);
  await page.getByRole("button", { name: "המשך", exact: true }).click();
  const withPassword = page.getByRole("button", { name: "כניסה עם סיסמה" });
  const passwordHeading = page.getByRole("heading", { name: "הסיסמה שלכם" });
  await expect(withPassword.or(passwordHeading)).toBeVisible({ timeout: 20_000 });
  if (await withPassword.isVisible()) await withPassword.click();
  await page.locator('input[type="password"]').fill(user.password);
  await page.getByRole("button", { name: "כניסה", exact: true }).click();
  // The app then offers a passkey for next time; a member can skip it.
  const passkeyOffer = page.getByRole("heading", { name: "בפעם הבאה, בלי סיסמה" });
  await passkeyOffer.waitFor({ timeout: 15_000 }).catch(() => undefined);
  if (await passkeyOffer.isVisible()) {
    await offered?.();
    await page.getByRole("button", { name: "לא עכשיו", exact: true }).click();
  }
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}
