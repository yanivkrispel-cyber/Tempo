import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import type { BrowserContext, Route } from "@playwright/test";
import { e2eRoot } from "./env";

/**
 * The console's production build on a made-up origin, with every API answer mocked in the browser (#682). No dev, no
 * sign-in, no Vite server: the build is served from disk through `context.route`, so it runs on any free machine and
 * on a port nobody owns. The build has a made-up Cognito domain only so the app makes its sign-in client; the session
 * is put in localStorage, so the Hosted UI is never opened.
 */
// https: the API client needs crypto.randomUUID, which a browser gives only to a secure origin.
export const mockedOrigin = "https://console.tempo.test";
export const mockedSlug = "mock-studio";
export const mockedOrganizationId = "00000000-0000-4000-8000-000000000001";
export const mockedMembershipId = "00000000-0000-4000-8000-000000000002";

const repoRoot = join(e2eRoot, "..", "..");
let built: string | null = null;

/** Builds admin-web once per run into the temp folder (about 20 s); `E2E_MOCKED_DIST` reuses a build. */
export function consoleBuild(): string {
  if (built) return built;
  const given = process.env.E2E_MOCKED_DIST;
  if (given && existsSync(join(given, "index.html"))) return (built = given);
  const outDir = join(tmpdir(), "tempo-e2e-mocked-console");
  execFileSync("pnpm", ["--filter", "@tempo/admin-web", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"], {
    cwd: repoRoot,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      VITE_API_URL: "",
      VITE_COGNITO_DOMAIN: "https://auth.tempo.test",
      VITE_COGNITO_CLIENT_ID: "e2e-mocked",
    },
  });
  return (built = outDir);
}

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

export type ApiHandler = (route: Route, path: string, method: string) => Promise<void> | void;

/** Serves the build (an unknown path gets index.html, as Pages does) and hands every `/api/` request to `api`. */
export async function serveConsole(context: BrowserContext, api: ApiHandler): Promise<void> {
  const dist = normalize(consoleBuild());
  await context.route(`${mockedOrigin}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/")) return api(route, url.pathname, route.request().method());
    const file = normalize(join(dist, decodeURIComponent(url.pathname)));
    const found = file.startsWith(dist) && extname(file) && existsSync(file) ? file : join(dist, "index.html");
    await route.fulfill({
      status: 200,
      contentType: types[extname(found)] ?? "application/octet-stream",
      body: readFileSync(found),
    });
  });
  // Anything outside the made-up origin (fonts, pictures) is not needed for the layout and must not leave the machine.
  await context.route(/^https?:\/\/(?!console\.tempo\.test)/, (route) => route.abort());
  await context.addInitScript(() => {
    window.localStorage.setItem(
      "tempo.admin-web.session",
      JSON.stringify({ accessToken: "mocked", refreshToken: "mocked", expiresAt: Date.now() + 3_600_000 }),
    );
  });
}

/** The signed-in owner of one studio, with every permission the console checks. */
export function ownerAccount(timeZone = "Asia/Jerusalem") {
  return {
    id: "00000000-0000-4000-8000-000000000003",
    email: "owner@example.com",
    emailVerified: true,
    displayName: "Dana Owner",
    locale: "he-IL",
    status: "active",
    memberships: [
      {
        membershipId: mockedMembershipId,
        role: "owner",
        roles: [],
        permissions: [
          "members.view",
          "schedule.view",
          "passes.view",
          "organization.settings.manage",
          "reports.view",
          "people.view",
          "schedule.manage",
          "bookings.manage",
          "attendance.mark",
          "passes.manage",
        ],
        status: "active",
        organization: {
          id: mockedOrganizationId,
          slug: mockedSlug,
          displayName: "Mock Studio",
          status: "active",
          timeZone,
        },
      },
    ],
  };
}

export const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
