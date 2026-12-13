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

/**
 * When a screen's API calls were done (ms from navigation). The studio's web manifest is left out: the browser fetches
 * it for the install prompt and no screen waits for it, yet one cold answer moved a median by 2.7 s (#683).
 * `apiDoneWithManifest` is the old measure, kept so a new file still compares with the files before board #686.
 */
export function apiDone(api) {
  const last = (calls) => (calls.length ? Math.max(...calls.map((call) => call.end)) : 0);
  return {
    apiDone: last(api.filter((call) => !call.path.endsWith(".webmanifest"))),
    apiDoneWithManifest: last(api),
  };
}

/** Each screen's URL once, in order: the warm-up visit that wakes every function and the database before measuring. */
export function warmUpUrls(screens) {
  return [...new Set(screens.map(([, , url]) => url))];
}
