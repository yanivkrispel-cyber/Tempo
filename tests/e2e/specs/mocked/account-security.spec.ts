/* global window */ // addInitScript bodies run in the browser
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { e2eRoot } from "../../support/env";
import { serveCognito, type CognitoAnswer } from "../../support/mocked-cognito";
import { origins, ownerAccount, serveConsole } from "../../support/mocked-console";
import { measureFit, settle } from "../../support/screens";

// The console's two-step sign-in setup in each of its states, at a phone's and a laptop's width (board #708). Cognito
// is made up. The page as most people open it, asking for a new sign-in, is in console-axe.spec.ts too.

const jwt = (payload: object) => `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const enroll = async (page: Page) => {
  await press(page, "הפעלת אימות דו־שלבי");
  await expect(page.getByRole("img", { name: /קוד QR/ })).toBeVisible();
};

const states: {
  name: string;
  shows: string | RegExp;
  scope?: string;
  user?: CognitoAnswer;
  reach?: (page: Page) => Promise<void>;
}[] = [
  { name: "needs a new sign-in", shows: "התחברות מחדש", scope: "openid" },
  { name: "cannot be read", shows: "ניסיון נוסף", user: { error: "TooManyRequestsException" } },
  { name: "off", shows: "אימות דו־שלבי כבוי" },
  { name: "on", shows: "אימות דו־שלבי פעיל", user: { UserMFASettingList: ["SOFTWARE_TOKEN_MFA"] } },
  { name: "adding the app", shows: "הוספת החשבון לאפליקציית האימות", reach: enroll },
  {
    name: "wrong code",
    shows: /הקוד לא תואם/,
    reach: async (page) => {
      await enroll(page);
      await page.getByLabel("הקוד מהאפליקציה").fill("123456");
      await press(page, "הפעלה");
    },
  },
];

for (const width of [390, 1280])
  for (const { name, shows, scope = "openid aws.cognito.signin.user.admin", user = {}, reach } of states)
    test(`account security ${name}: axe finds nothing serious, every text is readable (${width})`, async ({
      browser,
    }, testInfo) => {
      const touch = width < 500;
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        isMobile: touch,
        hasTouch: touch,
        locale: "he-IL",
        timezoneId: "Asia/Jerusalem",
        reducedMotion: "reduce",
      });
      await serveConsole(context, (route, url) =>
        route.fulfill({ json: url === "/api/v1/session" ? ownerAccount() : { items: [] } }),
      );
      const { answers, unknown } = await serveCognito(context);
      answers.set("GetUser", user);
      answers.set("AssociateSoftwareToken", { SecretCode: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSW" });
      answers.set("VerifySoftwareToken", { error: "CodeMismatchException" });
      await context.addInitScript(
        (accessToken) =>
          window.localStorage.setItem(
            "tempo.admin-web.session",
            JSON.stringify({ accessToken, refreshToken: "mocked", expiresAt: Date.now() + 3_600_000 }),
          ),
        jwt({ scope, auth_time: Math.floor(Date.now() / 1000) }),
      );
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origins["admin-web"]}/account/security`);
      await expect(page.getByRole("heading", { level: 1, name: "אימות דו־שלבי" })).toBeVisible();
      await reach?.(page);
      await expect(page.getByText(shows).first()).toBeVisible();
      await settle(page);
      if (process.env.E2E_SCREENSHOTS) {
        const file = `security-${name.replaceAll(" ", "-")}-${width}.png`;
        await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file), fullPage: true });
      }
      const fit = await measureFit(page, { name, width, height: 844, touch });
      expect.soft(fit.overflow, "no sideways scroll").toBe(0);
      expect.soft(fit.smallTargets, "every control is big enough for a finger").toEqual([]);
      await expectNoSeriousA11yViolations(page, testInfo, `admin-web account security ${name} ${width}`);
      expect.soft(await faintTexts(page), "every text is readable on what is really behind it").toEqual([]);
      expect(errors, "no script error on the page").toEqual([]);
      expect(unknown, "every call to Cognito has a made-up answer").toEqual([]);
      await context.close();
    });
