import type { Schemas } from "@tempo/api-client";
import type { ReactNode } from "react";
import { Card } from "../../shared/design-system";
import { displayPhone } from "../../shared/utilities/phones";
import styles from "./member.module.css";

/** "יצירת קשר עם הסטודיו" (docs/43 section 3, N-5): what the studio filled in, and nothing when it filled in nothing. */
export function StudioContactCard({ contact }: { contact: Schemas["StudioContact"] | undefined }) {
  if (!contact) return null;
  const { phone, whatsapp, email, address } = contact;
  if (!phone && !whatsapp && !email && !address) return null;
  return (
    <Card as="section" tone="cream" className={styles.settings} aria-labelledby="studio-contact">
      <h2 id="studio-contact" className={`tp-label tp-muted ${styles.settingsTitle}`}>
        יצירת קשר עם הסטודיו
      </h2>
      {phone && (
        <Row href={`tel:${phone}`} label="טלפון">
          {displayPhone(phone)}
        </Row>
      )}
      {whatsapp && (
        <Row href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`} label="וואטסאפ" newTab>
          {displayPhone(whatsapp)}
        </Row>
      )}
      {email && (
        // Encoded, so nothing in the address can add a subject or another recipient to the mail.
        <Row href={`mailto:${encodeURIComponent(email).replaceAll("%40", "@")}`} label="מייל">
          {email}
        </Row>
      )}
      {address && (
        <div className={`tp-setting ${styles.contactRow}`}>
          <span>כתובת</span>
          <span className={`tp-muted ${styles.contactValue}`}>
            <bdi>{address}</bdi>
          </span>
        </div>
      )}
    </Card>
  );
}

function Row({
  href,
  label,
  newTab,
  children,
}: {
  href: string;
  label: string;
  newTab?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={`tp-setting ${styles.contactRow}`}
      {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})}
    >
      <span>{label}</span>{" "}
      <span className={`${styles.contactValue} ${styles.contactLink}`}>
        <bdi>{children}</bdi>
      </span>
    </a>
  );
}
