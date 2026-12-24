import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { TempoApiError } from "@tempo/api-client";
import { expect, it, vi } from "vitest";
import { sampleMe } from "../../test/api";
import * as studio from "./studio";
import { useBookingPaused } from "./StudioNotices";

vi.mock("./studio", () => ({ useStudioMembership: vi.fn() }));

const membership = sampleMe.memberships[0]!;

/** The hook, after a studio refused a booking with 402 `billing.restricted`. */
async function pausedAfterRefusal(member: typeof membership | undefined, refusedBy: string) {
  vi.mocked(studio.useStudioMembership).mockReturnValue(member as ReturnType<typeof studio.useStudioMembership>);
  const client = new QueryClient();
  const { result } = renderHook(() => useBookingPaused(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const refusal = new TempoApiError(new Response(null, { status: 402 }), {
    type: "about:blank",
    title: "Restricted",
    status: 402,
    code: "billing.restricted",
  });
  const book = client.getMutationCache().build(client, {
    mutationKey: [refusedBy, "booking.create"],
    mutationFn: () => Promise.reject(refusal),
  });
  await act(() => book.execute(undefined).catch(() => undefined));
  return result.current;
}

it("pauses booking in the studio that refused", async () => {
  expect(await pausedAfterRefusal(membership, membership.organization.id)).toBe(true);
});

it("does not pause booking for another studio's refusal", async () => {
  expect(await pausedAfterRefusal(membership, "another-studio")).toBe(false);
});

it("does not pause booking before there is a membership to speak of", async () => {
  expect(await pausedAfterRefusal(undefined, membership.organization.id)).toBe(false);
});
