import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TempoClient } from "@tempo/api-client";
import type { AuthClient } from "@tempo/api-client/auth";
import { Suspense, useEffect, useState } from "react";
import { RouterProvider, type createBrowserRouter } from "react-router";
import { ApiProvider } from "../api/ApiProvider";
import { AuthProvider } from "../auth/AuthProvider";
import { ClockProvider } from "../features/member/clock";
import { ToastProvider } from "../shared/design-system";
import { CrashBoundary } from "./CrashBoundary";
import { ScreenSkeleton } from "./lazyScreen";
import { StudioLook } from "./studioLook";
import { studioBasename, StudioPathProvider } from "./studioPath";

type Router = ReturnType<typeof createBrowserRouter>;

export interface AppProps {
  router: Router;
  /** Null when sign-in is not configured: /login then shows a setup message. */
  auth: AuthClient | null;
  /** API origin; `""` for the same origin. */
  apiUrl?: string;
  /** Hears every error that a crash screen covers; main.tsx reports it to the API (#746 K3). */
  onError?: (error: unknown) => void;
  /** Tests pass a stub for the API. */
  fetch?: typeof globalThis.fetch;
  /** The member screens' clock; the device clock by default. Tests pass a fixed moment. */
  now?: Date;
  /** The studio of a studio's own app (`/s/<slug>/`, the router's basename); null for the generic app. */
  studioSlug?: string | null;
  /** Made before the first render when reads start before it (`startFirstReads`); made here when absent. */
  queryClient?: QueryClient;
  api?: TempoClient;
}

export function App(props: AppProps) {
  return (
    <CrashBoundary home={props.studioSlug ? `${studioBasename(props.studioSlug)}/` : "/"} onError={props.onError}>
      <Providers {...props} />
    </CrashBoundary>
  );
}

function Providers({ router, auth, apiUrl = "", fetch, now, onError, studioSlug = null, ...made }: AppProps) {
  const [queryClient] = useState(() => made.queryClient ?? createQueryClient());
  // A session can end with no page load (a refused refresh, a 401), and someone else can sign in on the same page: what
  // was read for the last login, its accepted terms included, must not answer for the next one.
  useEffect(() => auth?.subscribe(() => !auth.isSignedIn && queryClient.clear()), [auth, queryClient]);

  return (
    <AuthProvider client={auth}>
      <ApiProvider baseUrl={apiUrl} auth={auth} fetch={fetch} client={made.api}>
        <QueryClientProvider client={queryClient}>
          <ClockProvider now={now}>
            <StudioPathProvider value={studioSlug}>
              {studioSlug && <StudioLook slug={studioSlug} />}
              <ToastProvider>
                {/* The pages outside the member layout (public pages, sign-in, invitation, join) load as chunks too. */}
                <Suspense fallback={<ScreenSkeleton />}>
                  <RouterProvider router={router} onError={onError} />
                </Suspense>
              </ToastProvider>
            </StudioPathProvider>
          </ClockProvider>
        </QueryClientProvider>
      </ApiProvider>
    </AuthProvider>
  );
}

export const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
