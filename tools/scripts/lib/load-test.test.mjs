// node --test tools/scripts/lib/load-test.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertLoadName,
  isLoadMember,
  LIMITS,
  memberEmail,
  ownerEmail,
  ownerOfStudio,
  planLoad,
  shouldStop,
  studioSlug,
  summarize,
} from "./load-test.mjs";

test("the default plan is the board's size: 50 studios, 1,500 members, 17 owners, steps under the concurrency", () => {
  const plan = planLoad();
  assert.equal(plan.studios, 50);
  assert.equal(plan.members, 1500);
  assert.equal(plan.owners, 17); // at most 3 studios per account (organization.creation_limit)
  assert.ok(plan.steps.every((step) => step < LIMITS.lambdaConcurrency));
  assert.deepEqual(
    plan.steps,
    [...plan.steps].sort((a, b) => a - b),
  );
});

test("a plan over the limits is refused", () => {
  assert.throws(() => planLoad({ studios: 51 }), /at most 50 studios/);
  assert.throws(() => planLoad({ membersPerStudio: 31 }), /at most 1,500 members/);
  assert.throws(() => planLoad({ steps: [5, 40] }), /parallel requests/);
  // #687 review: names are `mNN` and the clean-up reads one page of 100 people (the owner and the members), so a
  // studio holds at most 99 members, or the clean-up would silently skip some.
  assert.throws(() => planLoad({ studios: 10, membersPerStudio: 100 }), /at most 99 members a studio/);
  assert.equal(planLoad({ studios: 10, membersPerStudio: 99 }).members, 990);
  assert.throws(() => planLoad({ steps: [10, 5] }), /ascending/);
  assert.throws(() => planLoad({ studios: 0 }), /at least 1 studio/);
});

test("every name the test makes starts with e2e-load-, and the guard refuses anything else", () => {
  assert.equal(studioSlug(7), "e2e-load-07");
  assert.equal(ownerEmail(3), "e2e-load-owner-03@example.com");
  assert.equal(memberEmail(12, 30), "e2e-load-s12-m30@example.com");
  for (const name of [studioSlug(50), ownerEmail(17), memberEmail(1, 1)])
    assert.doesNotThrow(() => assertLoadName(name));
  for (const name of ["tempo-smoke-studio", "e2e-n24-abc", "owner@studio.example", "e2e-load", "x-e2e-load-01"])
    assert.throws(() => assertLoadName(name), /not a load-test name/);
});

test("studios 1-3 belong to owner 1, 4-6 to owner 2, 50 to owner 17", () => {
  assert.equal(ownerOfStudio(1), 1);
  assert.equal(ownerOfStudio(3), 1);
  assert.equal(ownerOfStudio(4), 2);
  assert.equal(ownerOfStudio(50), 17);
});

test("the run stops at 35% of the Free plan's compute", () => {
  assert.equal(shouldStop(34.9), false);
  assert.equal(shouldStop(35), true);
  assert.equal(shouldStop(Number.NaN), true); // no reading is a stop, not a go
});

test("a step's summary gives the percentiles, the throttling (503 and 429) and the other failures apart", () => {
  const results = [
    ...Array.from({ length: 18 }, (_, i) => ({ ms: 100 + i * 10, status: 201 })),
    { ms: 50, status: 503 },
    { ms: 900, status: 500 },
  ];
  assert.equal(summarize([{ ms: 5, status: 429 }], [200]).throttled, 1);
  const s = summarize(results, [201, 409]);
  assert.equal(s.count, 20);
  assert.equal(s.throttled, 1);
  assert.equal(s.failed, 1);
  assert.equal(s.p50, 190);
  assert.equal(s.p95, 900);
  assert.equal(s.max, 900);
});

test("the clean-up erases the seeded members only, never the owner's own person row", () => {
  assert.equal(isLoadMember(memberEmail(7, 30)), true);
  assert.equal(isLoadMember(ownerEmail(3)), false);
  assert.equal(isLoadMember("someone@example.com"), false);
  assert.equal(isLoadMember(null), false);
});
