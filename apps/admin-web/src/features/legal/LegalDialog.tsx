import type { LegalDocumentId } from "@tempo/legal";
import { Suspense } from "react";
import { lazyNamed } from "../../app/lazyScreen";
import { Button, Dialog, Skeleton } from "../../shared/design-system";

const LegalText = lazyNamed(() => import("@tempo/legal"), "LegalText");

const titles: Record<LegalDocumentId, string> = { terms: "תנאי השימוש", privacy: "מדיניות הפרטיות" };

/** The terms or the privacy policy over the screen, so a form under it keeps what was filled. The text is a chunk. */
export function LegalDialog({ document, onClose }: { document: LegalDocumentId; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title={titles[document]} actions={<Button onClick={onClose}>סגירה</Button>}>
      <Suspense fallback={<Skeleton height={320} />}>
        <LegalText document={document} />
      </Suspense>
    </Dialog>
  );
}
