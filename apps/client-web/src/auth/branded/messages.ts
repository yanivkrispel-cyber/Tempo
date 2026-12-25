import { CognitoSignInError, type CognitoSignInErrorCode } from "@tempo/api-client/auth";

/** The password policy of the pool (infrastructure, docs/36 section 4.1), in words under the field. */
export const PASSWORD_POLICY = "לפחות 12 תווים, עם אות גדולה ואות קטנה באנגלית, ספרה וסימן.";

/**
 * The one Hebrew text for each sign-in error (docs/36 section 4.1). None of them says whether an email exists:
 * an unknown email and a wrong password read the same.
 */
export function signInErrorText(code: CognitoSignInErrorCode): string {
  switch (code) {
    case "not_authorized":
      return "האימייל או הסיסמה לא נכונים.";
    case "code_mismatch":
      return "הקוד לא נכון. בדקו ונסו שוב.";
    case "code_expired":
      return "הקוד פג. נסו שוב עם קוד חדש.";
    case "invalid_password":
      return PASSWORD_POLICY;
    case "invalid_parameter":
      return "בדקו את הפרטים ונסו שוב.";
    case "too_many_attempts":
      return "יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.";
    case "daily_email_limit":
      // It opens at 09:00 UTC, which is 11:00 or 12:00 in Israel.
      return "כרגע אי אפשר לשלוח עוד מיילים. השליחה נפתחת מחדש כל יום ב־12:00 בצהריים. נסו שוב אז, או פנו לסטודיו.";
    case "delivery_failed":
      return "לא הצלחנו לשלוח קוד. נסו שוב.";
    case "sign_up_refused":
      return "ההרשמה כאן היא בהזמנה בלבד. בקשו מהסטודיו להוסיף את המייל שלכם, ונסו שוב.";
    case "passkey_cancelled":
      return "הכניסה המהירה בוטלה. אפשר לנסות שוב או להיכנס עם סיסמה.";
    default:
      return "משהו השתבש. אפשר להיכנס גם בדרך הרגילה.";
  }
}

/** After an expired code: sends a new one, and answers with what happened to it. */
export async function resendExpired(send: () => Promise<void>): Promise<string> {
  try {
    await send();
  } catch (error) {
    const code = error instanceof CognitoSignInError ? error.code : "failed";
    // Cognito refuses a resend to a confirmed account; saying so would tell that the address is taken (docs/36 T-2).
    if (code !== "invalid_parameter") {
      const wait = code === "daily_email_limit" || code === "too_many_attempts";
      return `הקוד פג, ולא נשלח קוד חדש. ${wait ? signInErrorText(code) : "נסו שוב."}`;
    }
  }
  return "הקוד פג. שלחנו קוד חדש.";
}
