import type { Fills } from "./parse";

const later = "הסעיף הזה עוד לא נקבע. כשהוא ייקבע, נבקש ממך לאשר את הנוסח המלא.";

/**
 * What the apps write in the blanks of docs/legal until the lawyer and Kris fill them there (N-3, board #708). One
 * login accepts one text for all its studios (N-1), so nothing here names a studio. A longer phrase wins over the
 * blanks inside it. When a draft's blank gets its real text, its fill goes (documents.test.tsx says so).
 */
export const fills: Fills = {
  "[שם הסטודיו]": "הסטודיו שלך",
  "[שם המפעיל]": "צוות `Tempo`",
  " [קישור]": "",

  // privacy-policy.md, section 1: the studio's and the operator's details.
  "פרטי הסטודיו: [שם הסטודיו], [מספר עוסק או חברה של הסטודיו], [כתובת הסטודיו], [דרך יצירת קשר עם הסטודיו].":
    "את הפרטים המלאים של הסטודיו אפשר לקבל ממנו.",
  'פרטי המפעיל: [שם המפעיל], [מספר חברה של המפעיל], [כתובת דוא"ל לפניות].': "אפשר לפנות למפעיל דרך הסטודיו.",
  // Section 5: no email provider yet (docs/30 D-1).
  "[ספק משלוח מיילים]": null,
  "[מיקום]": null,
  // Section 7.
  "[7 שנים]": "7 שנים",
  "[90 יום]": "עד 90 יום",
  "[6 שעות]": "6 שעות",
  // Section 8.
  'פניות: [דרך יצירת קשר עם הסטודיו]. אם הסטודיו לא עונה, אפשר לפנות למפעיל: [כתובת דוא"ל לפניות].':
    "פניות: לסטודיו. אפשר לבקש ממנו להעביר את הפנייה גם למפעיל.",
  // Section 9.
  "[18]": "18",

  // terms-members.md, section 4.
  "לפי כללי הסטודיו: [כללי הביטול של הסטודיו, או קישור אליהם]":
    "לפי כללי הסטודיו. המועד האחרון לביטול חינם מופיע באפליקציה לפני ההרשמה",
  // Sections 11 and 13 are the lawyer's to write.
  "[נוסח הגבלת אחריות, לעורך הדין]": later,
  "[הדין החל ומקום השיפוט, לעורך הדין]": later,
  // Section 14.
  "[דרך יצירת קשר עם הסטודיו]": "פונים לסטודיו",
  '[כתובת דוא"ל לפניות]': "פונים לסטודיו, והוא יעביר אלינו",
};
