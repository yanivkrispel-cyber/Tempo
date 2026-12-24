import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "@tempo/api-client";
import { termsVersion } from "@tempo/legal/version";
import { meKey, type Me } from "../../account/account";
import { useApi } from "../../api/ApiProvider";

/**
 * Accepts the terms and the privacy policy at the version this build shows (docs/43 section 2). Not in account.ts:
 * only lazy screens need it, and account.ts is in the first screen's code.
 */
export function useAcceptTerms() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/api/v1/me/terms/accept", { body: { version: termsVersion } })),
    onSuccess: (terms) => queryClient.setQueryData<Me>(meKey, (me) => me && { ...me, terms }),
  });
}
