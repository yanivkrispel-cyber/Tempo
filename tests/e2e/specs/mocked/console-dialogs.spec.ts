import { expect, test } from "@playwright/test";
import { expectDialogReads } from "../../support/dialogs";
import { mockedSlug, origins } from "../../support/mocked-console";
import { person, serveOwner, session } from "../../support/mocked-owner";
import { settle } from "../../support/screens";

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
    ],
  },
  {
    name: "person's health and consents",
    path: `/people/${person.id}`,
    dialogs: [
      ["רישום אישור רפואי", "רישום אישור רפואי"],
      [/^התשובות של/, "הצגת התשובות"],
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
      await expectDialogReads(page, testInfo, `admin-web ${name} ${n + 1}`, dialog);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
    expect(errors, "no script error").toEqual([]);
    expect([...unknown], "every read has a made-up answer").toEqual([]);
    await context.close();
  });
