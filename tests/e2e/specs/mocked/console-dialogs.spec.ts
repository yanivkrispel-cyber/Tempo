import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { e2eRoot } from "../../support/env";
import { mockedSlug, origins } from "../../support/mocked-console";
import { person, serveOwner, session } from "../../support/mocked-owner";
import { settle, TOUCH_MIN } from "../../support/screens";

// The console's dialogs, where an owner does the work; console-axe.spec.ts opens the screens behind them (board #708).

/** The dialog's title, and the button (or the row's menu and its entry) that opens it. */
type Opens = [title: string | RegExp, button: string | RegExp, entry?: string];
const screens: { name: string; path: string; dialogs: Opens[] }[] = [
  {
    name: "members",
    path: "",
    dialogs: [
      [/^פרופיל מדריך/, "פרופיל המדריך שלי"],
      ["שינוי תפקיד", /^פעולות עבור אלכסנדרה/, "שינוי תפקיד"],
      ["העברת הבעלות", "פעולות עבור Gal Manager", "העברת הבעלות"],
      ["הסרה מהסטודיו", /^פעולות עבור אלכסנדרה/, "הסרה מהסטודיו"],
    ],
  },
  {
    name: "schedule",
    path: "/schedule",
    dialogs: [
      ["שיעור חדש", "שיעור חדש"],
      ["הודעה לכל הסטודיו", "הודעה לכל הסטודיו"],
    ],
  },
  {
    name: "class",
    path: `/schedule/sessions/${session.id}`,
    dialogs: [
      ["הודעה לרשומים", "הודעה לרשומים"],
      ["עריכת השיעור", "עריכה"],
      ["לבטל את השיעור?", "ביטול השיעור"],
      ["רישום מתאמן.ת לשיעור", "רישום מתאמן.ת"],
      [/^העברה של אלכסנדרה/, /^העברה של אלכסנדרה/],
      [/^לבטל את ההרשמה של אלכסנדרה/, /^ביטול ההרשמה של אלכסנדרה/],
    ],
  },
  {
    name: "weekly classes",
    path: "/weekly-classes",
    dialogs: [
      [/^עריכת /, /^עריכה: /],
      [/^לסיים את /, /^סיום/],
    ],
  },
  {
    name: "class types",
    path: "/class-types",
    dialogs: [
      ["סוג שיעור חדש", "סוג שיעור חדש"],
      [/^להעביר את .* לארכיון/, /^לארכיון: /],
    ],
  },
  {
    name: "rooms",
    path: "/rooms",
    dialogs: [
      ["חדר חדש", "חדר חדש"],
      [/^מפת החדר/, "מפת החדר חדר גדול"],
    ],
  },
  {
    name: "passes",
    path: "/passes",
    dialogs: [
      ["מוצר חדש", "מוצר חדש"],
      [/^להפסיק למכור/, /^לארכיון: /],
    ],
  },
  { name: "people", path: "/people", dialogs: [["אדם חדש", "אדם חדש"]] },
  {
    name: "person",
    path: `/people/${person.id}`,
    dialogs: [
      ["עריכת פרטים", "עריכה"],
      ["למחוק את ההערה?", "מחיקה"],
      [/^מתן כרטיסייה או מנוי/, "מתן כרטיסייה או מנוי"],
      [/^הקפאת /, /^הקפאה: /],
      [/^לבטל את כרטיסייה 10/, /^ביטול כרטיסייה 10/],
      [/^התשובות של/, "הצגת התשובות"],
      ["רישום אישור רפואי", "רישום אישור רפואי"],
      ["היסטוריית הסכמות", "היסטוריה"],
      ["רישום בחירה", "רישום בחירה"],
      ["הוספת קשר", "הוספת קשר"],
      ["מחיקת הנתונים", "מחיקת הנתונים"],
    ],
  },
  { name: "invitations", path: "/invitations", dialogs: [["הזמנה חדשה", "הזמנה חדשה"]] },
  {
    name: "settings",
    path: "/settings",
    dialogs: [
      ["תגית חדשה", "תגית חדשה"],
      ["למחוק את התגית חדשות?", "מחיקת התגית חדשות"],
    ],
  },
  { name: "account security", path: "/account/security", dialogs: [["מחיקת החשבון", "מחיקת החשבון"]] },
];

for (const { name, path, dialogs } of screens)
  test(`console ${name}: every dialog reads, fits and can be tapped (1280, 390)`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({
      locale: "he-IL",
      timezoneId: "Asia/Jerusalem",
      reducedMotion: "reduce",
      hasTouch: true,
    });
    const unknown = await serveOwner(context);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origins["admin-web"]}${path === "/account/security" ? "" : `/o/${mockedSlug}`}${path}`);
    await settle(page);

    for (const [n, [title, button, entry]] of dialogs.entries()) {
      const main = page.getByRole("main");
      await main.getByRole("button", { name: button, exact: true }).first().click();
      if (entry) await page.getByRole("menuitem", { name: entry }).click();
      const dialog = page.getByRole("dialog", { name: title });
      await expect(dialog).toBeVisible();
      await settle(page);
      for (const width of [1280, 390]) {
        const where = `${title} at ${width}`;
        await page.setViewportSize({ width, height: 844 });
        if (process.env.E2E_SCREENSHOTS) {
          await page.waitForTimeout(400);
          const file = `dialog-${name.replaceAll(" ", "-")}-${n + 1}-${width}.png`;
          await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file) });
        }
        const found = await dialog.evaluate((box, min) => {
          const problems: string[] = [];
          const edge = box.getBoundingClientRect();
          if (edge.top < 0 || edge.bottom > window.innerHeight) problems.push("runs off the screen");
          if (box.scrollWidth > box.clientWidth) problems.push("scrolls sideways");
          for (const control of box.querySelectorAll("button, input:not([type=hidden]), select, textarea")) {
            const target = (control.matches("[type=checkbox], [type=radio]") && control.closest("label")) || control;
            const { width: w, height: h } = target.getBoundingClientRect();
            if (w > 0 && !control.closest(".tp-sr-only") && (w < min || h < min))
              problems.push(`${Math.round(w)}x${Math.round(h)} ${control.ariaLabel ?? control.textContent}`);
          }
          const parts = [...box.children].filter((part) => part.getBoundingClientRect().height > 0);
          const text = parts.findIndex((part) => part.matches(".tp-dialog__body"));
          const next = text < 0 ? undefined : parts[text + 1];
          if (next && next.getBoundingClientRect().top - parts[text]!.getBoundingClientRect().bottom < 12)
            problems.push("the text touches what follows it");
          // Fields one under the other start on one line, also when some share a row.
          const starts = [...box.querySelectorAll(".tp-field")].map((field) =>
            Math.round(edge.right - field.getBoundingClientRect().right),
          );
          if (new Set(starts.filter((start) => start < 48)).size > 1) problems.push(`fields start at ${starts}`);
          return problems;
        }, TOUCH_MIN);
        expect.soft(found, where).toEqual([]);
        await expectNoSeriousA11yViolations(page, testInfo, `admin-web dialog ${where}`);
        expect.soft(await faintTexts(page), `${where}: every text is readable`).toEqual([]);
        await page.setViewportSize({ width: 1280, height: 844 });
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
    expect(errors, "no script error").toEqual([]);
    expect([...unknown], "every read has a made-up answer").toEqual([]);
    await context.close();
  });
