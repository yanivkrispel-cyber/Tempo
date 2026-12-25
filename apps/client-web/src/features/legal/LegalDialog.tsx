import type { LegalDocumentId, LegalText } from "@tempo/legal";
import { useEffect, useRef, useState } from "react";
import { Banner, Button, Dialog, Skeleton } from "../../shared/design-system";

const titles: Record<LegalDocumentId, string> = {
  terms: "תנאי השימוש",
  privacy: "מדיניות הפרטיות",
  accessibility: "הצהרת נגישות",
};

export interface LegalDialogProps {
  document: LegalDocumentId;
  onClose: () => void;
  /** Tests pass one that fails. */
  load?: () => Promise<{ LegalText: typeof LegalText }>;
}

const loadLegal = () => import("@tempo/legal");

/**
 * The terms or the privacy policy over the screen, so a form under it keeps what was filled. The text is a chunk,
 * loaded here and not with `React.lazy`: a chunk that fails (offline, or an old page after a deploy) would throw to
 * the route and take the form with it, and `lazy` never tries again.
 */
export function LegalDialog({ document, onClose, load = loadLegal }: LegalDialogProps) {
  const [text, setText] = useState<{ Text: typeof LegalText } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The focus starts on the text: the dialog's only button comes after all of it.
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let open = true;
    load().then(
      (module) => open && setText({ Text: module.LegalText }),
      () => open && setFailed(true),
    );
    return () => {
      open = false;
    };
  }, [load, attempt]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={titles[document]}
      initialFocus={top}
      actions={<Button onClick={onClose}>סגירה</Button>}
    >
      {/* data-keep-page: a chunk that fails while this is open must not reload the page (main.tsx). */}
      <div ref={top} tabIndex={-1} style={{ outline: "none" }} data-keep-page>
        {text ? (
          <text.Text document={document} />
        ) : failed ? (
          <div className="tp-stack">
            <Banner tone="danger" icon="info">
              {attempt === 0
                ? "לא הצלחנו לטעון את הטקסט. בדקו את החיבור ונסו שוב."
                : "הטקסט עדיין לא נטען. אם החיבור תקין, כנראה עלתה גרסה חדשה וצריך לרענן את העמוד. מה שמילאתם ולא נשמר יימחק."}
            </Banner>
            <Button
              variant="secondary"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              ניסיון נוסף
            </Button>
            {attempt > 0 && (
              <Button variant="ghost" onClick={() => window.location.reload()}>
                רענון העמוד
              </Button>
            )}
          </div>
        ) : (
          <Skeleton height={320} />
        )}
      </div>
    </Dialog>
  );
}
