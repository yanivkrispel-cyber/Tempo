import privacyMarkdown from "../../../docs/legal/privacy-policy.md?raw";
import termsMarkdown from "../../../docs/legal/terms-members.md?raw";
import { fills } from "./fills";
import { parseLegal, unusedFills, type LegalSection } from "./parse";

export type LegalDocumentId = "terms" | "privacy";

export interface LegalDocument {
  title: string;
  sections: LegalSection[];
}

export const legalDocuments: Record<LegalDocumentId, LegalDocument> = {
  terms: { title: "תנאי השימוש", sections: parseLegal(termsMarkdown, fills) },
  privacy: { title: "מדיניות הפרטיות", sections: parseLegal(privacyMarkdown, fills) },
};

export const fillsNotUsed = () => unusedFills([termsMarkdown, privacyMarkdown], fills);
