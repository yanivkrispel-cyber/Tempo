import type { LegalDocumentId } from "@tempo/legal";
import styles from "./legal.module.css";

const names: Record<LegalDocumentId, string> = {
  terms: "תנאי השימוש",
  privacy: "מדיניות הפרטיות",
  accessibility: "הצהרת נגישות",
};

/** The name of a document inside a sentence. It opens a dialog, so it is a button that looks like a link. */
export function LegalLink({ document, onOpen }: { document: LegalDocumentId; onOpen: (id: LegalDocumentId) => void }) {
  return (
    <button type="button" className={styles.link} onClick={() => onOpen(document)}>
      {names[document]}
    </button>
  );
}
