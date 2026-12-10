// node --test tools/scripts/lib/perf-session.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { apiDone, landedOnSignIn, originsWithoutSession, warmUpUrls } from "./perf-session.mjs";

const ADMIN = "https://tempo-studio-console.pages.dev";
const CLIENT = "https://tempo-members.pages.dev";

const withStorage = (origin) => ({ origin, localStorage: [{ name: "tempo.session", value: "x" }] });

test("a state saved on the local apps has no session for the deployed ones", () => {
  const local = { cookies: [], origins: [withStorage("http://localhost:5173"), withStorage("http://localhost:5174")] };
  assert.deepEqual(originsWithoutSession(local, [ADMIN, CLIENT]), [ADMIN, CLIENT]);
});

test("a state saved on the deployed apps covers both, whatever the path in the URL", () => {
  const deployed = { cookies: [], origins: [withStorage(ADMIN), withStorage(CLIENT)] };
  assert.deepEqual(originsWithoutSession(deployed, [`${ADMIN}/o/x/today`, `${CLIENT}/book`]), []);
});

test("an origin with an empty localStorage, or no state at all, has no session", () => {
  const half = { cookies: [], origins: [withStorage(ADMIN), { origin: CLIENT, localStorage: [] }] };
  assert.deepEqual(originsWithoutSession(half, [ADMIN, CLIENT]), [CLIENT]);
  assert.deepEqual(originsWithoutSession(null, [ADMIN]), [ADMIN]);
});

test("a screen that ends on the sign-in page or the auth callback is a sign-in, not a measurement", () => {
  assert.equal(landedOnSignIn(`${CLIENT}/login`), true);
  assert.equal(landedOnSignIn(`${ADMIN}/login?next=%2Fo%2Fx`), true);
  assert.equal(landedOnSignIn(`${ADMIN}/auth/callback?code=1`), true);
  assert.equal(landedOnSignIn("https://tempo-dev.auth.eu-central-1.amazoncognito.com/login"), true);
  assert.equal(landedOnSignIn(`${CLIENT}/bookings`), false);
  assert.equal(landedOnSignIn(`${ADMIN}/o/tempo-smoke-studio/today`), false);
});

// #683: one cold manifest moved member/bookings' "API done" median from 2,878 to 5,575 ms, though no screen waits for it.
const call = (path, end) => ({ path, start: 0, end, status: 200 });

test("API done leaves the studio manifest out: the page never waits for it", () => {
  const api = [
    call("/api/v1/session", 2693),
    call("/api/v1/organizations/:id/me/bookings", 3003),
    call("/api/v1/organizations/:id/me/notifications", 3023),
    call("/api/v1/public/studios/tempo-smoke-studio/manifest.webmanifest", 5575),
  ];
  assert.deepEqual(apiDone(api), { apiDone: 3023, apiDoneWithManifest: 5575 });
});

test("API done is 0 for a screen with no calls, and equal to the last call without a manifest", () => {
  assert.deepEqual(apiDone([]), { apiDone: 0, apiDoneWithManifest: 0 });
  assert.deepEqual(apiDone([call("/api/v1/session", 400), call("/api/v1/organizations/:id/sessions", 900)]), {
    apiDone: 900,
    apiDoneWithManifest: 900,
  });
});

test("the warm-up visits every screen once, so each API route has a warm function before the measured runs", () => {
  const screens = [
    ["member", "home", "https://m.example/"],
    ["console", "today", "https://c.example/o/s/today"],
    ["member", "home", "https://m.example/"],
  ];
  assert.deepEqual(warmUpUrls(screens), ["https://m.example/", "https://c.example/o/s/today"]);
});
