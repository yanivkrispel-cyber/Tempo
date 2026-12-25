// The member's studio on the real API: the timetable, bookings, waitlist, passes and the inbox (docs/29 sections 6
// and 9). Every key starts with the studio's id, so two studios never share a cache entry.
import { queryOptions, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TempoApiError, unwrap, type Schemas, type TempoClient } from "@tempo/api-client";
import { activeMemberships, useAccount, type MyMembership } from "../../account/account";
import { useApi } from "../../api/ApiProvider";
import { useStudioPath } from "../../app/studioPath";
import { currentSource } from "../public/source";
import type { IsoDate } from "../../shared/utilities/dates";
import { useNow } from "./clock";
import { useChosenStudio } from "./studioChoice";
import { defaultTimeZone, studioToday } from "./studioTime";

export type Session = Schemas["Session"];
export type Booking = Schemas["Booking"];
export type MyBooking = Schemas["MyBooking"];
export type Pass = Schemas["Pass"];
export type PassSummary = Schemas["PassSummary"];
export type BookingPolicy = Schemas["BookingPolicy"];
export type InboxItem = Schemas["InboxItem"];
export type Closure = Schemas["Closure"];

/** The studio the member app shows. */
export interface Studio {
  id: string;
  slug: string;
  name: string;
}

/**
 * A studio's own app (`/s/<slug>/`) shows that studio, and nothing when the member has no active membership there.
 * The generic app shows the studio this device chose in the switcher, else the first active membership (docs/35 W-5).
 */
export function useStudio(): Studio | null {
  return pickStudio(activeMemberships(useAccount()), useStudioPath(), useChosenStudio());
}

/** The member's own membership in `useStudio`'s studio, for what the studio alone does not say (the role, the plan). */
export function useStudioMembership(): MyMembership | undefined {
  const memberships = activeMemberships(useAccount());
  const studio = useStudio();
  return memberships.find((membership) => membership.organization.id === studio?.id);
}

/** `useStudio` outside React: the studio of a studio's own app (`path`), else the chosen one, else the first. */
export function pickStudio(memberships: MyMembership[], path: string | null, chosen: string | null): Studio | null {
  const studio = path
    ? memberships.find((membership) => membership.organization.slug === path)
    : (memberships.find((membership) => membership.organization.id === chosen) ?? memberships[0]);
  return studio ? studioOf(studio) : null;
}

export const studioOf = ({ organization }: MyMembership): Studio => ({
  id: organization.id,
  slug: organization.slug,
  name: organization.displayName,
});

export const studioKeys = {
  /** Everything a booking or a cancellation can change: sessions, bookings, passes. */
  schedule: (organizationId: string) => ["studio", organizationId, "schedule"] as const,
  sessions: (organizationId: string, from: IsoDate, to: IsoDate) =>
    ["studio", organizationId, "schedule", "sessions", from, to] as const,
  session: (organizationId: string, sessionId: string) =>
    ["studio", organizationId, "schedule", "session", sessionId] as const,
  closures: (organizationId: string, from: IsoDate, to: IsoDate) =>
    ["studio", organizationId, "schedule", "closures", from, to] as const,
  myBookings: (organizationId: string, scope: "upcoming" | "past") =>
    ["studio", organizationId, "schedule", "my-bookings", scope] as const,
  myPasses: (organizationId: string) => ["studio", organizationId, "schedule", "my-passes"] as const,
  policy: (organizationId: string) => ["studio", organizationId, "booking-policy"] as const,
  organization: (organizationId: string) => ["studio", organizationId, "organization"] as const,
  inbox: (organizationId: string) => ["studio", organizationId, "inbox"] as const,
};

const org = (organizationId: string) => ({ params: { path: { organizationId } } });

/** A 4xx will not change on a retry; a network error or a 5xx might. */
const retryOnce = (failures: number, error: unknown) =>
  failures < 1 && !(error instanceof TempoApiError && error.status < 500);

/**
 * The studio's IANA time zone. The session's membership carries it (#524), so a screen doesn't wait a round for the
 * studio record; an older API leaves it out, and then the record is read, with the API's default until it loads or
 * when it cannot be read. A record already in the cache (seeded by `/me/home`) wins.
 */
export function useStudioTimeZone(organizationId: string): string {
  const api = useApi();
  const fromSession =
    useAccount().memberships.find((membership) => membership.organization.id === organizationId)?.organization
      .timeZone ?? null;
  const query = useQuery({
    queryKey: studioKeys.organization(organizationId),
    queryFn: () => unwrap(api.GET("/api/v1/organizations/{organizationId}", org(organizationId))),
    enabled: fromSession === null,
    staleTime: Infinity,
    retry: retryOnce,
  });
  return query.data?.timeZone ?? fromSession ?? defaultTimeZone;
}

/** The studio's record, which `/me/home` leaves in the cache. One try only: the profile waits for it (its contact). */
export function useStudioRecord(organizationId: string | undefined) {
  return useQuery({ ...studioRecordQuery(useApi(), organizationId ?? ""), enabled: organizationId !== undefined });
}

export const studioRecordQuery = (api: TempoClient, organizationId: string) =>
  queryOptions({
    queryKey: studioKeys.organization(organizationId),
    queryFn: () => unwrap(api.GET("/api/v1/organizations/{organizationId}", org(organizationId))),
    staleTime: 5 * 60_000,
    retry: false,
  });

/** The studio's time zone, the current moment and today's date in the studio. */
export function useStudioClock(organizationId: string): { timeZone: string; now: Date; today: IsoDate } {
  const timeZone = useStudioTimeZone(organizationId);
  const now = useNow();
  return { timeZone, now, today: studioToday(timeZone, now) };
}

/** Sessions from `from` to `to` (local dates, inclusive), with the caller's own place and the pass a booking would use. */
export function useSessions(organizationId: string, from: IsoDate, to: IsoDate, enabled = true) {
  return useQuery({ ...sessionsQuery(useApi(), organizationId, from, to), enabled });
}

export const sessionsQuery = (api: TempoClient, organizationId: string, from: IsoDate, to: IsoDate) =>
  queryOptions({
    queryKey: studioKeys.sessions(organizationId, from, to),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/sessions", {
          params: { path: { organizationId }, query: { from, to } },
        }),
      ).then((list) => list.items),
    staleTime: 30_000,
    retry: retryOnce,
  });

/**
 * The days the studio is closed between `from` and `to` (docs/44). The timetable still shows without them: an API that
 * does not know closures yet, or a failed read, leaves those days as they are.
 */
export function useClosures(organizationId: string, from: IsoDate, to: IsoDate) {
  const api = useApi();
  return useQuery({
    queryKey: studioKeys.closures(organizationId, from, to),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/closures", {
          params: { path: { organizationId }, query: { from, to } },
        }),
      ).then((list) => list.items),
    staleTime: 60_000,
    retry: false,
  });
}

export function useSession(organizationId: string, sessionId: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: studioKeys.session(organizationId, sessionId),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/sessions/{sessionId}", {
          params: { path: { organizationId, sessionId } },
        }),
      ),
    enabled,
    retry: retryOnce,
  });
}

/** Upcoming bookings and waitlist places, soonest first (the API sorts this page by start time). */
export function useUpcomingBookings(organizationId: string, enabled = true) {
  return useQuery({ ...upcomingBookingsQuery(useApi(), organizationId), enabled });
}

export const upcomingBookingsQuery = (api: TempoClient, organizationId: string) =>
  queryOptions({
    queryKey: studioKeys.myBookings(organizationId, "upcoming"),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/me/bookings", {
          params: { path: { organizationId }, query: { scope: "upcoming", limit: 100 } },
        }),
      ).then((page) => page.items),
    staleTime: 30_000,
    retry: retryOnce,
  });

/** Past and cancelled bookings, newest first, a page at a time. */
export function usePastBookings(organizationId: string, enabled = true) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: studioKeys.myBookings(organizationId, "past"),
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/me/bookings", {
          params: {
            path: { organizationId },
            query: { scope: "past", limit: 20, ...(pageParam ? { before: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextBefore ?? null,
    enabled,
    retry: retryOnce,
  });
}

export function useMyPasses(organizationId: string, enabled = true) {
  return useQuery({ ...myPassesQuery(useApi(), organizationId), enabled });
}

export const myPassesQuery = (api: TempoClient, organizationId: string) =>
  queryOptions({
    queryKey: studioKeys.myPasses(organizationId),
    queryFn: () =>
      unwrap(api.GET("/api/v1/organizations/{organizationId}/me/passes", org(organizationId))).then(
        (list) => list.items,
      ),
    staleTime: 30_000,
    retry: retryOnce,
  });

/** The free-cancellation window, the waitlist cutoff and the booking horizon. */
export function useBookingPolicy(organizationId: string) {
  return useQuery(bookingPolicyQuery(useApi(), organizationId));
}

export const bookingPolicyQuery = (api: TempoClient, organizationId: string) =>
  queryOptions({
    queryKey: studioKeys.policy(organizationId),
    queryFn: () => unwrap(api.GET("/api/v1/organizations/{organizationId}/booking-policy", org(organizationId))),
    staleTime: 5 * 60_000,
    retry: retryOnce,
  });

/** Errors that mean the timetable the member sees is out of date: read it again before explaining. */
const staleCodes = new Set([
  "session.full",
  "session.cancelled",
  "booking.duplicate",
  "booking.closed",
  "booking.not_open",
  "booking.no_valid_pass",
  "booking.not_cancellable",
  "booking.not_found",
  "session.not_found",
]);

function useScheduleMutation<TVariables>(
  organizationId: string,
  name: string,
  mutationFn: (variables: TVariables) => Promise<Booking>,
) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: studioKeys.schedule(organizationId) });
  return useMutation({
    mutationKey: [organizationId, name],
    mutationFn,
    // No optimistic update: the server decides between a place, the waitlist and a refusal, under concurrency.
    onSuccess: refresh,
    onError: (error) => {
      if (error instanceof TempoApiError && (error.status === 409 || staleCodes.has(error.code))) void refresh();
    },
  });
}

/** What to book: a class, and in a room with spots the spot the member chose (docs/33 section 3.3). */
export type BookTarget = string | { sessionId: string; spotId?: string | null };

export const targetSessionId = (target: BookTarget): string => (typeof target === "string" ? target : target.sessionId);

/**
 * Books the caller; a full session puts them on the waitlist instead (the response's `status` says which). Without a
 * spot the server takes the usual spot when it is free, else the first free one. The source of the last shared link
 * the member opened goes with it (docs/37 section 6, the last touch).
 */
export function useBook(organizationId: string) {
  const api = useApi();
  return useScheduleMutation(organizationId, "booking.create", (target: BookTarget) => {
    const sessionId = targetSessionId(target);
    const spotId = typeof target === "string" ? null : (target.spotId ?? null);
    const src = currentSource();
    return unwrap(
      api.POST("/api/v1/organizations/{organizationId}/sessions/{sessionId}/bookings", {
        params: { path: { organizationId, sessionId } },
        ...(spotId || src ? { body: { ...(spotId ? { spotId } : {}), ...(src ? { src } : {}) } } : {}),
      }),
    );
  });
}

/** Moves the caller's own booked place to another free spot of the same class. */
export function useChangeSpot(organizationId: string) {
  const api = useApi();
  return useScheduleMutation(
    organizationId,
    "booking.spot",
    ({ bookingId, spotId }: { bookingId: string; spotId: string }) =>
      unwrap(
        api.PUT("/api/v1/organizations/{organizationId}/bookings/{bookingId}/spot", {
          params: { path: { organizationId, bookingId } },
          body: { spotId },
        }),
      ),
  );
}

/** Cancels a booking or leaves the waitlist. */
export function useCancelBooking(organizationId: string) {
  const api = useApi();
  return useScheduleMutation(organizationId, "booking.cancel", (bookingId: string) =>
    unwrap(
      api.POST("/api/v1/organizations/{organizationId}/bookings/{bookingId}/cancel", {
        params: { path: { organizationId, bookingId } },
      }),
    ),
  );
}

/** "Add to calendar": the iCalendar file of the caller's own booked place (docs/29 section 16.3). */
export function useCalendarFile(organizationId: string) {
  const api = useApi();
  return useMutation({
    mutationKey: [organizationId, "booking.calendar"],
    mutationFn: (bookingId: string) =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/me/bookings/{bookingId}/calendar.ics", {
          params: { path: { organizationId, bookingId } },
          parseAs: "blob",
        }),
      ),
  });
}

export function useInbox(organizationId: string, enabled = true) {
  return useQuery({ ...inboxQuery(useApi(), organizationId), enabled });
}

export const inboxQuery = (api: TempoClient, organizationId: string) =>
  queryOptions({
    queryKey: studioKeys.inbox(organizationId),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/organizations/{organizationId}/me/notifications", {
          params: { path: { organizationId }, query: { limit: 30 } },
        }),
      ),
    staleTime: 30_000,
    retry: retryOnce,
  });

export function useMarkRead(organizationId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [organizationId, "inbox.read"],
    mutationFn: (itemId: string) =>
      unwrap(
        api.POST("/api/v1/organizations/{organizationId}/me/notifications/{itemId}/read", {
          params: { path: { organizationId, itemId } },
        }),
      ),
    // Marking read is idempotent, so a throttled or cold API (503) gets a second try.
    retry: retryOnce,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: studioKeys.inbox(organizationId) }),
  });
}
