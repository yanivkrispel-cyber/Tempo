import { useQueryClient } from "@tanstack/react-query";
import type { Schemas } from "@tempo/api-client";
import { TermsView, termsVersion } from "@tempo/legal";
import { meKey } from "../../account/account";
import { errorMessage } from "../../api/errors";
import { useAuth } from "../../auth/AuthProvider";
import { Banner, Button } from "../../shared/design-system";
import { useAcceptTerms } from "./useAcceptTerms";

/**
 * The terms and the privacy policy with one action. It accepts the version of the text on this screen, never another
 * one: when the API's current version differs, this build is not the current one and only a refresh can show the text.
 */
export function TermsScreen({ terms }: { terms: Schemas["TermsStatus"] | undefined }) {
  const accept = useAcceptTerms();
  const queryClient = useQueryClient();
  const { client } = useAuth();
  const leave = (
    <Button variant="ghost" block onClick={() => client?.signOut()}>
      התנתקות
    </Button>
  );

  if (terms?.currentVersion !== termsVersion) {
    return (
      <TermsView
        actions={
          <>
            <Button size="lg" block onClick={() => window.location.reload()}>
              {terms ? "רענון" : "ניסיון נוסף"}
            </Button>
            {leave}
          </>
        }
      >
        <Banner tone="info" icon="info">
          {terms
            ? "הנוסח התעדכן. רעננו את העמוד כדי לקרוא ולאשר את הנוסח החדש. אם ההודעה חוזרת, נסו שוב בעוד כמה דקות."
            : "לא הצלחנו לטעון את תנאי השימוש. נסו שוב."}
        </Banner>
      </TermsView>
    );
  }

  return (
    <TermsView
      actions={
        <>
          {accept.isError && (
            <Banner tone="danger" icon="info">
              {errorMessage(accept.error, "האישור לא נשמר. נסו שוב.")}
            </Banner>
          )}
          <Button
            size="lg"
            block
            loading={accept.isPending}
            onClick={() =>
              accept.mutate(undefined, {
                // 409: the version changed while the text was open, so the account is read again.
                onError: () => void queryClient.invalidateQueries({ queryKey: meKey }),
              })
            }
          >
            קראתי ואני מסכים/ה
          </Button>
          {leave}
        </>
      }
    />
  );
}
