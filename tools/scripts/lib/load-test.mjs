/**
 * Limits and names for the dev load test (board #667, O2-4; docs/runbooks/load-test.md). Pure functions, tested in
 * load-test.test.mjs; tools/scripts/load-test.mjs does the calls.
 */
import { STOP_PERCENT } from "./perf-big.mjs";

export const PREFIX = "e2e-load-";

export const LIMITS = {
  /** Kris's ceiling for the test (board #667 O2-4). */
  studios: 50,
  members: 1500,
  /** `organization.creation_limit`: an account opens at most 3 studios. */
  studiosPerOwner: 3,
  /** The API function's reserved concurrency on dev; a step stays under it, so 503s mean the stage, not us. */
  lambdaConcurrency: 40,
};

/** Parallel requests per step: each is held long enough to read p95, then the next one starts. */
export const DEFAULT_STEPS = [5, 10, 20, 30];

/** The test's size, checked against the limits. Throws for anything over them. */
export function planLoad({ studios = LIMITS.studios, membersPerStudio = 30, steps = DEFAULT_STEPS } = {}) {
  if (!(studios >= 1)) throw new Error("at least 1 studio");
  if (studios > LIMITS.studios) throw new Error(`at most ${LIMITS.studios} studios`);
  const members = studios * membersPerStudio;
  if (!(membersPerStudio >= 1) || members > LIMITS.members) throw new Error("at most 1,500 members in all");
  // Names are `mNN` (`isLoadMember`) and the clean-up reads one page of 100 people, the owner included (#687 review).
  if (membersPerStudio > 99) throw new Error("at most 99 members a studio");
  if (steps.some((step) => !(step >= 1) || step >= LIMITS.lambdaConcurrency))
    throw new Error(`parallel requests per step must be 1 to ${LIMITS.lambdaConcurrency - 1}`);
  if (steps.some((step, i) => i > 0 && step <= steps[i - 1])) throw new Error("steps must be ascending");
  return { studios, membersPerStudio, members, owners: Math.ceil(studios / LIMITS.studiosPerOwner), steps };
}

const pad = (n) => String(n).padStart(2, "0");

export const studioSlug = (studio) => `${PREFIX}${pad(studio)}`;
export const ownerEmail = (owner) => `${PREFIX}owner-${pad(owner)}@example.com`;
export const memberEmail = (studio, member) => `${PREFIX}s${pad(studio)}-m${pad(member)}@example.com`;
export const ownerOfStudio = (studio) => Math.floor((studio - 1) / LIMITS.studiosPerOwner) + 1;

/** Every write and every clean-up goes through this: a slug or an address outside `e2e-load-` is never touched. */
export function assertLoadName(name) {
  const local = String(name).split("@")[0];
  if (!local.startsWith(PREFIX) || local.length === PREFIX.length) throw new Error(`${name} is not a load-test name`);
  return name;
}

/** True when the run must stop: at 35% of the Free plan's compute (as perf-big), or with no reading at all. */
export function shouldStop(percent) {
  return !Number.isFinite(percent) || percent >= STOP_PERCENT;
}

const throttle = (status) => status === 503 || status === 429;

/**
 * One step's numbers. `expected` are the statuses that count as the API working. Throttling has its own count: 503
 * when the API function is at its reserved concurrency, 429 when the stage's rate limit (50/s, burst 100) answers.
 * Anything else is a failure.
 * @param {{ ms: number, status: number }[]} results
 * @param {number[]} expected
 */
export function summarize(results, expected) {
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  const at = (q) => Math.round(ms[Math.min(ms.length - 1, Math.floor(q * ms.length))] ?? 0);
  return {
    count: results.length,
    p50: at(0.5),
    p95: at(0.95),
    max: Math.round(ms[ms.length - 1] ?? 0),
    throttled: results.filter((r) => throttle(r.status)).length,
    failed: results.filter((r) => !throttle(r.status) && !expected.includes(r.status)).length,
  };
}

/**
 * A member the seed made (`e2e-load-sNN-mNN@example.com`): the only people the clean-up erases. Not the owner's own
 * person row (`e2e-load-owner-NN`), which the API refuses with 403 `person.erase_self`.
 */
export function isLoadMember(email) {
  return /^e2e-load-s\d{2}-m\d{2}@example\.com$/.test(String(email ?? "").toLowerCase());
}
