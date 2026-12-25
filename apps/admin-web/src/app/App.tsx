import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AuthClient } from "@tempo/api-client/auth";
import { Suspense, useEffect, useState } from "react";
import { RouterProvider, type createBrowserRouter } from "react-router";
import { ApiProvider } from "../api/ApiProvider";
import { AuthProvider } from "../auth/AuthProvider";
import { ToastProvider } from "../shared/design-system";
import { CrashBoundary } from "./CrashBoundary";
import { ScreenSkeleton } from "./lazyScreen";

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
  /** Tests pass one to look into the cache. */
  queryClient?: QueryClient;
}

export function App(props: AppProps) {
  return (
    <CrashBoundary home={"/"} onError={props.onError}>
      <Providers {...props} />
    </CrashBoundary>
  );
}

function Providers({ router, auth, apiUrl = "", fetch, onError, queryClient: given }: AppProps) {
  const [queryClient] = useState(() => given ?? new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  // A session can end with no page load (a refused refresh, a 401), and someone else can sign in on the same page: what
  // was read for the last login, its accepted terms included, must not answer for the next one.
  useEffect(() => auth?.subscribe(() => !auth.isSignedIn && queryClient.clear()), [auth, queryClient]);

  return (
    <AuthProvider client={auth}>
      <ApiProvider baseUrl={apiUrl} auth={auth} fetch={fetch}>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            {/* The pages outside the console (sign-in, invitation, studio choice) load as chunks too. */}
            <Suspense fallback={<ScreenSkeleton />}>
              <RouterProvider router={router} onError={onError} />
            </Suspense>
          </ToastProvider>
        </QueryClientProvider>
      </ApiProvider>
    </AuthProvider>
  );
}
