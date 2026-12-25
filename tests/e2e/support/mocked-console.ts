/* global window, PerformanceObserver */ // addInitScript and evaluate bodies run in the browser
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import type { BrowserContext, Page, Route } from "@playwright/test";
import { termsVersion } from "../../../packages/legal/src/version";
import { e2eRoot } from "./env";

/**
 * An app's production build on a made-up origin, with every API answer mocked in the browser (#682, W-1). No dev, no
 * sign-in, no Vite server: the build is served from disk through `context.route`, so it runs on any free machine and
 * on a port nobody owns. The build has a made-up Cognito domain only so the app makes its sign-in client; the session
 * is put in localStorage, so the Hosted UI is never opened.
 */
export type MockedApp = "admin-web" | "client-web";

// https: the API client needs crypto.randomUUID, which a browser gives only to a secure origin.
export const origins: Record<MockedApp, string> = {
  "admin-web": "https://console.tempo.test",
  "client-web": "https://members.tempo.test",
};
export const mockedOrigin = origins["admin-web"];
export const mockedSlug = "mock-studio";
export const mockedOrganizationId = "00000000-0000-4000-8000-000000000001";
export const mockedMembershipId = "00000000-0000-4000-8000-000000000002";

const repoRoot = join(e2eRoot, "..", "..");
const built = new Map<MockedApp, string>();

/**
 * What the published apps are built with (deploy-development.yml), with made-up addresses; `published-flags.spec.ts`
 * compares the flags. The domain names a region, as Cognito's own do: without one both apps hide their Cognito screens.
 */
export function buildEnv(app: MockedApp): Record<string, string> {
  return {
    VITE_API_URL: "",
    VITE_COGNITO_DOMAIN: "https://tempo-mocked.auth.eu-central-1.amazoncognito.com",
    VITE_COGNITO_CLIENT_ID: "e2e-mocked",
    ...(app === "admin-web" ? { VITE_COGNITO_MFA_SETUP: "true" } : { VITE_BRANDED_LOGIN: "true" }),
  };
}

/**
 * Builds an app once per run into the temp folder (a few seconds); `E2E_MOCKED_DIST` (admin-web) and
 * `E2E_MOCKED_CLIENT_DIST` (client-web) reuse a build.
 */
export function appBuild(app: MockedApp): string {
  const done = built.get(app);
  if (done) return done;
  const given = process.env[app === "admin-web" ? "E2E_MOCKED_DIST" : "E2E_MOCKED_CLIENT_DIST"];
  if (given && existsSync(join(given, "index.html"))) {
    built.set(app, given);
    return given;
  }
  const outDir = join(tmpdir(), `tempo-e2e-mocked-${app}`);
  execFileSync("pnpm", ["--filter", `@tempo/${app}`, "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"], {
    cwd: repoRoot,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...buildEnv(app) },
  });
  built.set(app, outDir);
  return outDir;
}

export const consoleBuild = () => appBuild("admin-web");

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
export async function serveApp(context: BrowserContext, app: MockedApp, api: ApiHandler): Promise<void> {
  const dist = normalize(appBuild(app));
  const origin = origins[app];
  await context.route(`${origin}/**`, async (route) => {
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
  // Anything outside the made-up origins (fonts, pictures) is not needed for the layout and must not leave the machine.
  await context.route(/^https?:\/\/(?!(console|members)\.tempo\.test)/, (route) => route.abort());
  await context.addInitScript((key) => {
    window.localStorage.setItem(
      key,
      JSON.stringify({ accessToken: "mocked", refreshToken: "mocked", expiresAt: Date.now() + 3_600_000 }),
    );
  }, `tempo.${app}.session`);
}

export const serveConsole = (context: BrowserContext, api: ApiHandler) => serveApp(context, "admin-web", api);

interface Shift {
  value: number;
  hadRecentInput: boolean;
  /** When, in ms from navigation. */
  at: number;
  /** What moved, for the failure message: element, class and its rectangle before and after. */
  moved: string[];
}

/** Starts adding up every layout shift of the pages this context opens; read it with `layoutShift`. */
export async function watchLayoutShift(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const shifts: Shift[] = [];
    (window as unknown as { __shifts: Shift[] }).__shifts = shifts;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as unknown as {
          value: number;
          startTime: number;
          hadRecentInput: boolean;
          sources: { node?: Element; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[];
        };
        shifts.push({
          value: shift.value,
          hadRecentInput: shift.hadRecentInput,
          at: Math.round(shift.startTime),
          moved: shift.sources.map(({ node, previousRect: was, currentRect: now }) => {
            const name = node ? `${node.nodeName.toLowerCase()}.${String(node.className || "").split(" ")[0]}` : "?";
            return `${name} y ${Math.round(was.y)} to ${Math.round(now.y)}, h ${Math.round(was.height)} to ${Math.round(now.height)}`;
          }),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/**
 * Every layout shift so far without recent input, summed (stricter than CLS, which keeps only the worst window), and
 * what moved in each.
 */
export async function layoutShifts(page: Page): Promise<{ total: number; moved: string[] }> {
  const shifts = await page.evaluate(() =>
    (window as unknown as { __shifts: Shift[] }).__shifts.filter((shift) => !shift.hadRecentInput),
  );
  return {
    total: shifts.reduce((sum, shift) => sum + shift.value, 0),
    moved: shifts.map((shift) => `${shift.value.toFixed(3)} at ${shift.at} ms: ${shift.moved.join(" | ")}`),
  };
}

export async function layoutShift(page: Page): Promise<number> {
  return (await layoutShifts(page)).total;
}

/** The signed-in owner of one studio, with every permission the console checks. */
export function ownerAccount(timeZone = "Asia/Jerusalem") {
  return account("owner", timeZone, [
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
    "members.invite.staff",
  ]);
}

/** A member (client) of one studio. */
export function memberAccount(timeZone = "Asia/Jerusalem") {
  return account("client", timeZone, []);
}

/** A built-in role as the API names it; the console decides by `roles`, not by the older `role`. */
export const systemRole = (key: "owner" | "admin" | "staff" | "client") => ({
  id: { owner: "20", admin: "21", staff: "22", client: "23" }[key].padStart(36, "00000000-0000-4000-8000-000000000000"),
  key,
  displayName: { owner: "בעלים", admin: "מנהל", staff: "צוות", client: "מתאמן" }[key],
  isSystem: true,
});

function account(role: "owner" | "client", timeZone: string, permissions: string[]) {
  return {
    id: "00000000-0000-4000-8000-000000000003",
    email: role === "owner" ? "owner@example.com" : "member@example.com",
    emailVerified: true,
    displayName: role === "owner" ? "Dana Owner" : "Noa Member",
    locale: "he-IL",
    status: "active",
    terms: { currentVersion: termsVersion, accepted: true, acceptedAt: "2026-12-24T18:00:00Z" },
    memberships: [
      {
        membershipId: mockedMembershipId,
        role,
        roles: [systemRole(role)],
        permissions,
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
