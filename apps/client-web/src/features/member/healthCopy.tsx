import type { ReactNode } from "react";

/**
 * What the member reads before signing the health declaration (docs/legal/consents.md, consents 1 and 2; N-7 on
 * board #708). It is the proposed wording, until the lawyer answers: the answer replaces this file and nothing else.
 */
export const healthNoticeTitle = "למה הסטודיו שואל, ומה קורה עם התשובות";

/** Consent 1, a paragraph each. `privacy` is the link to the privacy policy. */
export function healthNotice(studioName: string, privacy: ReactNode): ReactNode[] {
  const studio = <bdi>{studioName}</bdi>;
  return [
    <>{studio} מבקש ממך למלא הצהרת בריאות לפני שמתחילים להתאמן. המטרה: לדעת אם צריך אישור רפואי לפני האימון.</>,
    <>
      התשובות הן מידע רפואי. הן נשמרות מוצפנות. רק {studio}, ורק מי שהסטודיו הרשה לכך, יכול לפתוח אותן. כל פתיחה נרשמת.
    </>,
    <>אין חובה חוקית למסור את המידע. בלי הצהרה חתומה, הסטודיו רשאי לא לאפשר לך להתאמן.</>,
    <>
      ההצהרה בתוקף שנה. היא נשמרת כל עוד יש לך רשומה בסטודיו, ונמחקת כשהרשומה נמחקת. הצהרה ישנה נמחקת 90 יום אחרי שחתמת
      על חדשה.
    </>,
    <>
      את המידע מחזיק עבור הסטודיו צוות <bdi>Tempo</bdi>, שמפעיל את האפליקציה. פרטים נוספים ב{privacy}.
    </>,
  ];
}

/** Under the notice: what a yes leads to. */
export const healthYesHint = 'אם עניתם "כן" על שאלה, הסטודיו יבקש אישור רפואי.';

/** Consent 2, the checkbox of the signature: the draft wording until the consent texts are approved (P-4). */
export const healthConfirmation = "קראתי את השאלות, התשובות נכונות, ואעדכן את הסטודיו אם משהו ישתנה.";
