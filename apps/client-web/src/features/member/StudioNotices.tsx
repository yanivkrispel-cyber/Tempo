import { subscriptionStateOf } from "../../account/account";
import { codeMessage } from "../../api/errors";
import { useProblemCode } from "../../api/problems";
import { Banner } from "../../shared/design-system";
import { useStudioMembership } from "./studio";

/**
 * Booking is paused in the member's studio: GET /me says its subscription is `restricted` (docs/28 section 4), or a
 * request already answered 402 `billing.restricted` (before GET /me carries `subscriptionState`, or since it
 * changed). Reads and cancelling still work; only new bookings stop. Only this studio's requests count: a member of two
 * studios may have one paused and one open.
 */
export function useBookingPaused(): boolean {
  const membership = useStudioMembership();
  const failed = useProblemCode(["billing.restricted"], membership?.organization.id);
  // Without a membership there is no studio to scope by, and every studio's refusals would count.
  return membership !== undefined && (subscriptionStateOf(membership) === "restricted" || failed);
}

/** The states that block the member's studio as a whole, under each screen's heading. */
export function StudioNotices() {
  const paused = useBookingPaused();
  // An owner or admin who also uses the member app, before turning on MFA (docs/27 section 3.6, A-5).
  const mfa = useProblemCode(["auth.mfa_required"]);
  if (!paused && !mfa) return null;
  return (
    <>
      {mfa && (
        <Banner tone="warning" icon="info">
          {codeMessage("auth.mfa_required")}
        </Banner>
      )}
      {paused && (
        <Banner tone="warning" icon="info">
          {codeMessage("billing.restricted")}
        </Banner>
      )}
    </>
  );
}
