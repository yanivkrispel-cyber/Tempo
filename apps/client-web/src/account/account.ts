import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TempoApiError, unwrap, type Schemas, type TempoClient } from "@tempo/api-client";
import { useApi } from "../api/ApiProvider";
import { useAuth } from "../auth/AuthProvider";

export type Me = Schemas["Me"];
export type MyMembership = Schemas["MyMembership"];

export const meKey = ["me"] as const;

/**
 * The signed-in caller's account and studios. The first load calls `POST /api/v1/session`, which creates the account
 * on first use and refreshes its email from Cognito, and returns the same body as `GET /me` (docs/26 section 2.3).
 * It is idempotent, so calling it again is harmless; the data stays fresh for half a day or until a change replaces it.
 */
export function useMe() {
  const { isSignedIn } = useAuth();
  return useQuery({ ...meQuery(useApi()), enabled: isSignedIn });
}

export const meQuery = (api: TempoClient) =>
  queryOptions({
    queryKey: meKey,
    queryFn: () => unwrap(api.POST("/api/v1/session")),
    // An app left open for days reads it again when it is looked at, so new terms are asked for there too (docs/43).
    staleTime: 12 * 3_600_000,
    // A 4xx (disabled account, rejected token) will not change on a retry; a network error or a 5xx might.
    retry: (failures, error) => failures < 1 && !(error instanceof TempoApiError && error.status < 500),
  });

/** The account, for screens under <RequireAccount>, which renders them only once it is loaded. */
export function useAccount(): Me {
  const { data } = useMe();
  if (!data) throw new Error("useAccount needs <RequireAccount> above it");
  return data;
}

export function useUpdateMe() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["UpdateMeRequest"]) => unwrap(api.PATCH("/api/v1/me", { body })),
    onSuccess: (me) => queryClient.setQueryData(meKey, me),
  });
}

/**
 * The studio's subscription state from GET /me (docs/28 section 4). The field is optional: dev sends it once the
 * billing API is deployed; until then, and for a studio without a subscription, this is null.
 */
export function subscriptionStateOf(membership: MyMembership | undefined): Schemas["SubscriptionState"] | null {
  return membership?.subscriptionState ?? null;
}

/** The studios the caller can use now: active memberships in active studios. */
export function activeMemberships(me: Me): MyMembership[] {
  return me.memberships.filter(
    (membership) => membership.status === "active" && membership.organization.status === "active",
  );
}

/** The name to show: the display name, else the part of the email before `@`. */
export function nameOf(me: Me): string {
  return me.displayName?.trim() || me.email.split("@")[0] || me.email;
}

const roleNames: Record<Schemas["Role"], string> = { owner: "בעלים", admin: "מנהל", staff: "צוות", client: "מתאמן" };

/** The system roles' Hebrew names, as migration 0005 stores them. */
export function roleName(role: Schemas["Role"]): string {
  return roleNames[role];
}

/**
 * The names of the caller's roles in a studio, from `roles` ("מתאמן", or "מנהל · מדריך"). The deprecated `role` field
 * is not read (contract, `MyMembership`).
 */
export function membershipRoleName(membership: MyMembership): string {
  return (membership.roles ?? []).map((role) => role.displayName).join(" · ") || "ללא תפקיד";
}
