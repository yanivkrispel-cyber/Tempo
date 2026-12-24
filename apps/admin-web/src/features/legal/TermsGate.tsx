import { Suspense, type ReactNode } from "react";
import { useMe } from "../../account/account";
import { lazyNamed } from "../../app/lazyScreen";
import { Skeleton } from "../../shared/design-system";

const TermsScreen = lazyNamed(() => import("./TermsScreen"), "TermsScreen");

/**
 * Nothing under it opens until the account accepted the current terms (docs/43 section 2, N-1, N-2). An account that
 * comes without its terms counts as not accepted. While the account loads, or when it fails, the children say so.
 */
export function TermsGate({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  if (!me || me.terms?.accepted) return children;
  return (
    <Suspense
      fallback={
        <main className="tp-page" aria-busy="true">
          <Skeleton height={320} />
        </main>
      }
    >
      <TermsScreen terms={me.terms} />
    </Suspense>
  );
}
