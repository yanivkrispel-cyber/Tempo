import type { Schemas } from "@tempo/api-client";

/**
 * The four system roles' fixed ids (migration 0005, docs/27 section 3.2). Phase 2 has no custom roles (A-1), so the
 * role editor can name a role without asking the API first.
 */
export const systemRoleIds: Record<Schemas["Role"], string> = {
  owner: "00000000-0000-7000-8000-000000000001",
  admin: "00000000-0000-7000-8000-000000000002",
  staff: "00000000-0000-7000-8000-000000000003",
  client: "00000000-0000-7000-8000-000000000004",
};

/** What each permission allows, in Hebrew (docs/27 section 3.1). Keys the app does not know show as they are. */
const permissionLabels: Record<string, string> = {
  "organization.view": "צפייה בפרטי הסטודיו",
  "organization.settings.manage": "עריכת הגדרות הסטודיו",
  "members.view": "צפייה ברשימת החברים",
  "members.invite.staff": "הזמנת צוות ומתאמנים, וניהול קישור ההצטרפות",
  "members.invite.admin": "הזמנת מנהלים",
  "members.manage": "השעיה, הסרה ושינוי תפקיד של חברים בתפקיד נמוך יותר",
  "roles.manage": "יצירה ועריכה של תפקידים מותאמים, ומתן כל תפקיד חוץ מבעלים",
  "audit.view": "צפייה ביומן הפעולות",
  "people.view": "צפייה באנשים",
  "people.manage": "הוספה ועריכה של אנשים, פרטי קשר וקשרי משפחה",
  "people.merge": "איחוד רשומות כפולות",
  "people.export": "ייצוא הנתונים של אדם",
  "people.erase": "מחיקת הנתונים של אדם",
  "people.import": "ייבוא אנשים מקובץ",
  "people.tags.manage": "ניהול התגיות",
  "people.notes.view": "צפייה בהערות הצוות",
  "people.notes.manage": "כתיבת הערות צוות ומחיקת ההערות שלו",
  "people.notes.moderate": "מחיקת הערות של כל אחד בצוות",
  "consent.manage": "רישום הסכמות בשם אחרים",
  "health.view": "צפייה בתשובות של הצהרות הבריאות ורישום אישור רפואי",
  "schedule.view": "צפייה במערכת השיעורים",
  "schedule.manage": "ניהול המערכת, השיעורים הקבועים, סוגי השיעורים, החדרים וכללי ההרשמה",
  "bookings.manage": "רישום וביטול הרשמות בשם מתאמנים, וצפייה ברשימת הנרשמים לכל שיעור",
  "attendance.mark": "סימון נוכחות בכל שיעור",
  "passes.view": "צפייה בכרטיסיות ובמנויים, גם של כל מתאמן",
  "passes.manage": "יצירת כרטיסיות ומנויים, הענקה למתאמנים וביטול",
  "reports.view": "צפייה בדוחות",
  "marketing.publish": "יצירת סטורי וקישורים לפרסום של כל שיעור",
  "marketing.publish.own": "יצירת סטורי וקישורים לפרסום של השיעורים שלו בלבד",
  "billing.view": "צפייה במנוי של הסטודיו ל־Tempo",
  "billing.manage": "ניהול המנוי של הסטודיו ל־Tempo",
  "ownership.transfer": "העברת הבעלות על הסטודיו",
};

export function permissionLabel(key: string): string {
  return permissionLabels[key] ?? key;
}

const catalogOrder = Object.keys(permissionLabels);

/** The catalog's order (studio, members, roles, audit, people, health, classes, passes, reports, billing, ownership); keys the app does not know last. */
export function inCatalogOrder(keys: readonly string[]): string[] {
  const rank = (key: string) => (catalogOrder.includes(key) ? catalogOrder.indexOf(key) : catalogOrder.length);
  return [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
