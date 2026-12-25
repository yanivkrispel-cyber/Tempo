import { legalDocuments, LegalText } from "@tempo/legal";
import { Link } from "react-router";
import styles from "./legal.module.css";

/**
 * `/accessibility`: the accessibility statement on its own page, open before signing in (board #746, O1-2). A
 * draft until the lawyer answers; the text says so over its first section.
 */
export function AccessibilityPage() {
  const { title } = legalDocuments.accessibility;
  return (
    <main className={`tp-page ${styles.page}`}>
      <Link to="/" className={styles.back}>
        חזרה לאפליקציה
      </Link>
      <h1>{title}</h1>
      <LegalText document="accessibility" heading={2} />
    </main>
  );
}
