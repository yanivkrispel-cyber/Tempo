import { useEffect, useRef, type ReactNode } from "react";
import { legalDocuments, type LegalDocumentId } from "./documents";
import { focusNextTitle } from "./focusTitle";
import styles from "./legal.module.css";
import { LegalText } from "./LegalText";

const order: LegalDocumentId[] = ["terms", "privacy"];

/**
 * The page that stands before the app until the current terms are accepted (docs/43 section 2): both documents in
 * full, and the app's own buttons in a bar that stays in view. `children` replaces the documents when there is
 * something else to say. The focus goes to its title when it takes a screen's place, and to the next title after it.
 */
export function TermsView({ actions, children }: { actions: ReactNode; children?: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  const told = Boolean(children);
  // Again when the documents give way to a message: the button that was pressed went with them.
  useEffect(() => title.current?.focus(), [told]);
  useEffect(() => focusNextTitle, []);

  return (
    <main className={`tp-page ${styles.page}`}>
      <header className="tp-stack" style={{ gap: 8 }}>
        <h1 ref={title} tabIndex={-1} style={{ outline: "none", boxShadow: "none" }}>
          תנאי השימוש ומדיניות הפרטיות
        </h1>
        <p className="tp-muted">
          לפני שממשיכים צריך לקרוא ולאשר אותם. האישור תקף לכל הסטודיואים שלך, ונבקש אותו שוב רק אם הנוסח ישתנה.
        </p>
      </header>
      {children ??
        order.map((id) => (
          <section key={id} className="tp-card tp-stack" aria-labelledby={`legal-${id}`}>
            <h2 id={`legal-${id}`}>{legalDocuments[id].title}</h2>
            <LegalText document={id} />
          </section>
        ))}
      <div className={styles.bar}>{actions}</div>
    </main>
  );
}
