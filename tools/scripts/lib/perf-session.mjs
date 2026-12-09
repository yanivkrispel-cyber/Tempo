// Checks for tests/e2e/perf/screens-perf.mjs: does the saved browser state hold a session for the apps it measures,
// and did a screen end on a sign-in page instead of the screen itself. Pure functions, tested in perf-session.test.mjs.

/**
 * The origins (of `urls`) that have no localStorage in a Playwright storage state. Each app keeps its session in its
 * own origin's localStorage, so a state saved on the local Vite servers covers neither deployed app.
 * @param {{ origins?: { origin: string, localStorage?: unknown[] }[] } | null | undefined} state
 * @param {string[]} urls
 * @returns {string[]}
 */
export function originsWithoutSession(state, urls) {
  const signedIn = new Set(
    (state?.origins ?? []).filter((o) => (o.localStorage?.length ?? 0) > 0).map((o) => new URL(o.origin).origin),
  );
  const wanted = [...new Set(urls.map((url) => new URL(url).origin))];
  return wanted.filter((origin) => !signedIn.has(origin));
}

/**
 * True when a page ended on our sign-in page, the auth callback or the Cognito Hosted UI: the numbers then belong to
 * the sign-in page, not to the screen that was asked for.
 * @param {string} url
 */
export function landedOnSignIn(url) {
  const { hostname, pathname } = new URL(url);
  return hostname.endsWith(".amazoncognito.com") || pathname === "/login" || pathname.startsWith("/auth/");
}
