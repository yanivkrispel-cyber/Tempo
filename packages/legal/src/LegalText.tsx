import { Fragment, type ReactNode } from "react";
import { legalDocuments, type LegalDocumentId } from "./documents";
import styles from "./legal.module.css";
import type { LegalBlock } from "./parse";
import { termsUpdated, termsVersion } from "./version";

export interface LegalTextProps {
  document: LegalDocumentId;
  /** The sections' heading level: 3 inside a dialog, 2 on a page. */
  heading?: 2 | 3;
}

/** The text of one document of docs/legal, without its title: the screen or the dialog around it shows that. */
export function LegalText({ document, heading = 3 }: LegalTextProps) {
  const Heading = `h${heading}` as const;
  return (
    <div className={styles.text}>
      <p className="tp-caption tp-muted">
        {legalDocuments[document].stamp ?? (
          <>
            גרסה <bdi>{termsVersion}</bdi>, עודכנה לאחרונה ב-{termsUpdated}
          </>
        )}
      </p>
      {legalDocuments[document].sections.map((section) => (
        <section key={section.title} className={styles.section}>
          <Heading className={styles.heading}>{section.title}</Heading>
          {section.blocks.map((block, index) => (
            <Block key={index} block={block} />
          ))}
        </section>
      ))}
    </div>
  );
}

function Block({ block }: { block: LegalBlock }) {
  if (block.kind === "paragraph")
    return (
      <p>
        <Marked text={block.text} />
      </p>
    );
  if (block.kind === "list")
    return (
      <ul>
        {block.items.map((item, index) => (
          <li key={index}>
            <Marked text={item} />
          </li>
        ))}
      </ul>
    );
  // A table of sentences does not fit a phone: each row is a term and its details, on every width.
  return (
    <dl>
      {block.rows.map(([term = "", ...details], row) => (
        <div key={row} className={styles.row}>
          <dt>
            <Marked text={term} />
          </dt>
          {details.map((detail, index) => (
            <dd key={index}>
              {details.length > 1 && <span className="tp-muted">{block.head[index + 1]}: </span>}
              <Marked text={detail} />
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

/** `**bold**`, and a `` `Latin name` `` kept apart from the Hebrew around it. */
function Marked({ text }: { text: string }) {
  return split(text, "**", (part) => <strong>{latin(part)}</strong>, latin);
}

const latin = (text: string) =>
  split(
    text,
    "`",
    (part) => <bdi>{part}</bdi>,
    (part) => part,
  );

function split(text: string, mark: string, inside: (part: string) => ReactNode, outside: (part: string) => ReactNode) {
  return text
    .split(mark)
    .map((part, index) => <Fragment key={index}>{index % 2 === 1 ? inside(part) : outside(part)}</Fragment>);
}
