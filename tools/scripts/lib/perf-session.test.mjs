// node --test tools/scripts/lib/perf-session.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { landedOnSignIn, originsWithoutSession } from "./perf-session.mjs";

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
