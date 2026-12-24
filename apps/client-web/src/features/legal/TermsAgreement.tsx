import type { LegalDocumentId } from "@tempo/legal";
import { Checkbox } from "../../shared/design-system";
import { LegalLink } from "./LegalLink";

/**
 * The agreement inside a sheet that joins or books before the app's own screens, where <TermsGate> stands (docs/43
 * section 2). The sheet renders the <LegalDialog> beside itself, not inside: a dialog traps Tab for all it holds.
 */
export function TermsAgreement({
  checked,
  onChange,
  onRead,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  onRead: (id: LegalDocumentId) => void;
}) {
  return (
    <div className="tp-stack" style={{ gap: 6 }}>
      <Checkbox
        label="קראתי ואני מסכים/ה לתנאי השימוש ולמדיניות הפרטיות"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <p className="tp-caption">
        לקריאה: <LegalLink document="terms" onOpen={onRead} />, <LegalLink document="privacy" onOpen={onRead} />
      </p>
    </div>
  );
}
