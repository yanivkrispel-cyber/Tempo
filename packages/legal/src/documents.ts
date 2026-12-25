import accessibilityMarkdown from "../../../docs/legal/accessibility-statement.md?raw";
import privacyMarkdown from "../../../docs/legal/privacy-policy.md?raw";
import termsMarkdown from "../../../docs/legal/terms-members.md?raw";
import { fills } from "./fills";
import { parseLegal, unusedFills, type LegalSection } from "./parse";

export type LegalDocumentId = "terms" | "privacy" | "accessibility";

export interface LegalDocument {
  title: string;
  sections: LegalSection[];
  /**
   * The line over the text in place of the terms' version: the accessibility statement is not accepted, so it has no
   * version, and it says it is a draft until the lawyer answers (board #746, O1-2).
   */
  stamp?: string;
}

export const legalDocuments: Record<LegalDocumentId, LegalDocument> = {
  terms: { title: "תנאי השימוש", sections: parseLegal(termsMarkdown, fills) },
  privacy: { title: "מדיניות הפרטיות", sections: parseLegal(privacyMarkdown, fills) },
  accessibility: {
    title: "הצהרת נגישות",
    sections: parseLegal(accessibilityMarkdown, fills),
    stamp: "טיוטה שעוד לא אושרה משפטית. עודכנה לאחרונה ב-25.12.2026",
  },
};

export const fillsNotUsed = () => unusedFills([termsMarkdown, privacyMarkdown, accessibilityMarkdown], fills);
