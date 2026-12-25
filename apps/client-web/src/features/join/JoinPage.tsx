import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TempoApiError, unwrap } from "@tempo/api-client";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { meKey, useMe } from "../../account/account";
import { useApi } from "../../api/ApiProvider";
import { errorMessage } from "../../api/errors";
import { useAuth } from "../../auth/AuthProvider";
import { SignInButtons } from "../../auth/SignInButtons";
import { Banner, Button, ButtonLink, Skeleton, useToast } from "../../shared/design-system";
import { InvalidLink } from "../../shared/InvalidLink";
import { NameField, nameMissing, needsName } from "../../shared/NameField";
import { TermsGate } from "../legal/TermsGate";
import { chooseStudio } from "../member/studioChoice";
import { AccessibilityLink } from "../legal/AccessibilityLink";
import { useLinkSecret } from "../../shared/utilities/linkSecret";

/** Join codes are base64url (docs/26 section 5.3); the API takes 16 to 64 characters. */
const looksLikeCode = (code: string) => /^[\w-]{16,64}$/.test(code);

const notFound = "הקישור לא תקין או שהוחלף בקישור חדש. בקשו מהסטודיו את הקישור העדכני.";

export function JoinPage() {
  const { secret, clear } = useLinkSecret("join");
  const { isSignedIn } = useAuth();

  if (!secret || !looksLikeCode(secret)) return <InvalidLink />;

  if (!isSignedIn) {
    return (
      <main className="tp-page tp-page--center">
        <div className="tp-card tp-stack">
          <h1>הצטרפות לסטודיו</h1>
          <p className="tp-muted">כדי להצטרף, התחברו או הירשמו.</p>
          <SignInButtons returnTo="/join" />
          <AccessibilityLink />
        </div>
      </main>
    );
  }

  return (
    <TermsGate>
      <Join code={secret} onUsed={clear} />
    </TermsGate>
  );
}

function Join({ code, onUsed }: { code: string; onUsed: () => void }) {
  const api = useApi();
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const askName = needsName(me.data?.displayName);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();

  // Preview needs the account, so it waits for POST /session.
  const preview = useQuery({
    queryKey: ["join-preview", code],
    queryFn: () => unwrap(api.POST("/api/v1/join/preview", { body: { code } })),
    enabled: Boolean(me.data),
    retry: false,
  });

  const join = useMutation({
    mutationFn: async () => {
      // The name first: joining makes the studio's person from the account's name (P3 F3).
      if (askName) await unwrap(api.PATCH("/api/v1/me", { body: { displayName: name.trim() } }));
      return unwrap(api.POST("/api/v1/join", { body: { code } }));
    },
    onSuccess: async (membership) => {
      onUsed();
      // The generic app opens on the studio just joined (docs/35 W-5).
      chooseStudio(membership.organization.id);
      await queryClient.invalidateQueries({ queryKey: meKey });
      toast.show({ tone: "success", icon: "check", message: `הצטרפת ל${membership.organization.displayName}` });
      void navigate("/", { replace: true });
    },
  });

  // A replaced or unknown code will not come back: forget it.
  const gone = isNotFound(preview.error) || isNotFound(join.error);
  useEffect(() => {
    if (gone) onUsed();
  }, [gone, onUsed]);

  const error = me.error ?? preview.error;
  if (error) {
    return (
      <main className="tp-page tp-page--center tp-stack">
        <Banner tone="danger" icon="info">
          {isNotFound(error) ? notFound : errorMessage(error, "לא הצלחנו לטעון את פרטי הסטודיו. נסו שוב.")}
        </Banner>
        <ButtonLink to="/" variant="secondary">
          לדף הבית
        </ButtonLink>
      </main>
    );
  }

  if (!preview.data) {
    return (
      <main className="tp-page tp-page--center" aria-busy="true">
        <span className="tp-sr-only">טוענים את פרטי הסטודיו…</span>
        <Skeleton height={200} />
      </main>
    );
  }

  return (
    <main className="tp-page tp-page--center">
      <div className="tp-card tp-stack">
        <span className="tp-eyebrow">הצטרפות לסטודיו</span>
        <h1>הצטרפות ל{preview.data.organization.displayName}</h1>
        <p className="tp-muted">אחרי ההצטרפות אפשר לראות את מערכת השיעורים ולהירשם.</p>
        {askName && !gone && (
          <NameField
            value={name}
            onChange={(value) => {
              setName(value);
              setNameError(undefined);
            }}
            error={nameError}
          />
        )}
        {join.isError && (
          <Banner tone="danger" icon="info">
            {isNotFound(join.error) ? notFound : errorMessage(join.error, "לא הצלחנו לצרף אותך. נסו שוב.")}
          </Banner>
        )}
        {!gone && (
          <Button
            block
            loading={join.isPending}
            onClick={() => (askName && !name.trim() ? setNameError(nameMissing) : join.mutate())}
          >
            הצטרפות
          </Button>
        )}
        <ButtonLink to="/" variant="ghost" block>
          לא עכשיו
        </ButtonLink>
      </div>
    </main>
  );
}

function isNotFound(error: unknown): boolean {
  return error instanceof TempoApiError && error.status === 404;
}
