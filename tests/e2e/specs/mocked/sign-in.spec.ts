/* global window */ // addInitScript bodies run in the browser
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { e2eRoot } from "../../support/env";
import { serveCognito, type CognitoAnswer } from "../../support/mocked-cognito";
import { mockedSlug, origins, serveApp } from "../../support/mocked-console";
import { measureFit } from "../../support/screens";

// Every step of the member app's own sign-in (docs/36), in a studio's app, at a phone's and a laptop's width (board
// #708). Cognito is made up: each step sets what it answers next.

/** Long enough to wrap: a real member has such an address. */
const email = "a.very.long.address.for.a.member@some-company.example.com";
const password = "Correct-Horse-9";
const code = "קוד בן שש ספרות";
const accents = ["sage", "olive", "ocean", "plum", "rose", "terracotta", "sand", "graphite"];

const challenge = (name: string, more = {}): CognitoAnswer => ({
  ChallengeName: name,
  Session: "mocked-session",
  ...more,
});
const choose = (...factors: string[]) => challenge("SELECT_CHALLENGE", { AvailableChallenges: factors });
const signedIn: CognitoAnswer = {
  AuthenticationResult: { AccessToken: "mocked", RefreshToken: "mocked", ExpiresIn: 3600 },
};

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const toPassword = async (page: Page, cognito: Map<string, CognitoAnswer>, ...factors: string[]) => {
  cognito.set("InitiateAuth", choose("PASSWORD", ...factors));
  await page.getByLabel("אימייל").fill(email);
  await press(page, "המשך");
};
const enterPassword = async (page: Page, cognito: Map<string, CognitoAnswer>, answer: CognitoAnswer) => {
  await toPassword(page, cognito);
  cognito.set("RespondToAuthChallenge", answer);
  await page.getByLabel("סיסמה").fill(password);
  await press(page, "כניסה");
};
const signUp = async (page: Page, cognito: Map<string, CognitoAnswer>, answer: CognitoAnswer) => {
  cognito.set("SignUp", answer);
  await press(page, "אין לכם חשבון? להרשמה");
  await page.getByLabel("אימייל").fill(email);
  await page.getByLabel("סיסמה").fill(password);
  await press(page, "יצירת חשבון");
};
const forgot = async (page: Page, cognito: Map<string, CognitoAnswer>) => {
  await toPassword(page, cognito);
  await press(page, "שכחתי סיסמה");
};

const steps: {
  name: string;
  heading: string;
  /** What only this case shows, besides its heading. */
  shows?: string | RegExp;
  reach?: (page: Page, cognito: Map<string, CognitoAnswer>) => Promise<void>;
}[] = [
  { name: "email", heading: "שמחים לראות אתכם" },
  {
    name: "outage",
    heading: "שמחים לראות אתכם",
    shows: /משהו השתבש/,
    reach: async (page, cognito) => {
      cognito.set("InitiateAuth", { error: "InternalErrorException" });
      await page.getByLabel("אימייל").fill(email);
      await press(page, "המשך");
    },
  },
  {
    name: "passkey",
    heading: "כניסה מהירה",
    reach: (page, cognito) => toPassword(page, cognito, "WEB_AUTHN"),
  },
  {
    name: "password",
    heading: "הסיסמה שלכם",
    shows: "שלחו לי קוד במייל",
    reach: (page, cognito) => toPassword(page, cognito, "EMAIL_OTP"),
  },
  {
    name: "wrong password",
    heading: "הסיסמה שלכם",
    shows: "האימייל או הסיסמה לא נכונים.",
    reach: (page, cognito) => enterPassword(page, cognito, { error: "NotAuthorizedException" }),
  },
  {
    name: "email code",
    heading: "בדקו את המייל",
    reach: async (page, cognito) => {
      await toPassword(page, cognito, "EMAIL_OTP");
      cognito.set("RespondToAuthChallenge", challenge("EMAIL_OTP"));
      await press(page, "שלחו לי קוד במייל");
      await page.getByLabel(code).fill("123");
    },
  },
  {
    name: "authenticator code",
    heading: "קוד מאפליקציית האימות",
    reach: (page, cognito) => enterPassword(page, cognito, challenge("SOFTWARE_TOKEN_MFA")),
  },
  {
    name: "new password",
    heading: "בחירת סיסמה חדשה",
    reach: (page, cognito) => enterPassword(page, cognito, challenge("NEW_PASSWORD_REQUIRED")),
  },
  {
    name: "two-step setup",
    heading: "נדרש אימות דו־שלבי",
    reach: (page, cognito) => enterPassword(page, cognito, challenge("MFA_SETUP")),
  },
  {
    name: "passkey offer",
    heading: "בפעם הבאה, בלי סיסמה",
    reach: (page, cognito) => enterPassword(page, cognito, signedIn),
  },
  { name: "sign-up", heading: "הרשמה", reach: (page) => press(page, "אין לכם חשבון? להרשמה") },
  {
    name: "sign-up, password refused",
    heading: "הרשמה",
    reach: async (page, cognito) => {
      await signUp(page, cognito, { error: "InvalidPasswordException" });
      await expect(page.getByLabel("סיסמה")).toHaveAttribute("aria-invalid", "true");
    },
  },
  {
    name: "sign-up code",
    heading: "אימות האימייל",
    shows: /שלחו שוב בעוד/,
    reach: (page, cognito) => signUp(page, cognito, { Session: "mocked-session" }),
  },
  {
    name: "email never confirmed",
    heading: "אימות האימייל",
    shows: "שלחו קוד",
    reach: (page, cognito) => enterPassword(page, cognito, { error: "UserNotConfirmedException" }),
  },
  { name: "forgot password", heading: "איפוס סיסמה", reach: forgot },
  {
    name: "reset password",
    heading: "סיסמה חדשה",
    reach: async (page, cognito) => {
      await forgot(page, cognito);
      cognito.set("ForgotPassword", {});
      await press(page, "שליחת קוד");
    },
  },
];

for (const width of [390, 1280])
  for (const { name, heading, shows, reach } of steps)
    test(`sign-in ${name}: axe finds nothing serious, every text is readable (${width})`, async ({
      browser,
    }, testInfo) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        isMobile: width < 500,
        hasTouch: width < 500,
        locale: "he-IL",
        timezoneId: "Asia/Jerusalem",
        reducedMotion: "reduce",
      });
      const brand = { slug: mockedSlug, appName: "Mock Studio", accentId: "ocean", logoUrl: null };
      await serveApp(context, "client-web", (route, url) =>
        route.fulfill({ json: url.endsWith("/brand") ? brand : { items: [] } }),
      );
      const { answers: cognito, unknown } = await serveCognito(context);
      await context.addInitScript(() => window.localStorage.removeItem("tempo.client-web.session"));
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origins["client-web"]}/s/${mockedSlug}/login`);
      await expect(page.getByRole("heading", { level: 1, name: "שמחים לראות אתכם" })).toBeVisible();
      await reach?.(page, cognito);
      await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
      if (shows) await expect(page.getByText(shows).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      if (process.env.E2E_SCREENSHOTS) {
        const file = `sign-in-${name.replace(/\W+/g, "-")}-${width}.png`;
        await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file), fullPage: true });
      }
      const fit = await measureFit(page, { name, width, height: 844, touch: width < 500 });
      expect.soft(fit.overflow, "no sideways scroll").toBe(0);
      expect.soft(fit.smallTargets, "every control is big enough for a finger").toEqual([]);
      await expectNoSeriousA11yViolations(page, testInfo, `client-web sign-in ${name} ${width}`);
      // The studio's accent colors the links: every accent on the steps with the most of them and with an error.
      for (const accent of name === "wrong password" || name === "outage" ? accents : ["ocean"]) {
        await page.getByRole("main").evaluate((main, value) => main.setAttribute("data-accent", value), accent);
        expect.soft(await faintTexts(page), `every text is readable on what is behind it, ${accent}`).toEqual([]);
      }
      expect(errors, "no script error on the page").toEqual([]);
      expect(unknown, "every call to Cognito has a made-up answer").toEqual([]);
      await context.close();
    });
