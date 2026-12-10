#!/usr/bin/env node
/**
 * The dev load test (board #667, O2-4; #300). Written, not run: Kris decides when (N-3). The plan, the limits and how
 * to read the numbers are in docs/runbooks/load-test.md.
 *
 * Size (lib/load-test.mjs, tested): at most 50 studios `e2e-load-NN` and 1,500 members `e2e-load-sNN-mNN@example.com`,
 * opened by 17 owners `e2e-load-owner-NN@example.com` (3 studios an account). Parallel steps of 5, 10, 20 and 30
 * requests, under the API function's reserved concurrency of 40. The run stops at 35% of the Neon Free plan's compute,
 * read before every studio batch and every step; no reading is a stop too.
 *
 *   node tools/scripts/load-test.mjs plan                         # reads only: Neon usage, the plan
 *   node tools/scripts/load-test.mjs seed --apply [--studios 50]  # owners, studios, a class type, a card, 2 classes, members
 *   node tools/scripts/load-test.mjs run --apply                  # the steps; prints p50/p95/max, 503s, failures
 *   node tools/scripts/load-test.mjs cleanup --apply              # cancels, erases, archives; deletes the owners
 *
 * Every name passes `assertLoadName` before a write. Studios cannot be deleted through the API: they stay, emptied,
 * for the operator's `e2e-cleanup.mjs` (their slugs start with `e2e-`). `--profile tempo` needs cognito-idp admin
 * calls, ssm:GetParameter and cloudformation:DescribeStacks. Never prints a secret.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertLoadName,
  LIMITS,
  isLoadMember,
  memberEmail,
  ownerEmail,
  ownerOfStudio,
  planLoad,
  shouldStop,
  studioSlug,
  summarize,
} from "./lib/load-test.mjs";
import { computePercent, STOP_PERCENT } from "./lib/perf-big.mjs";

const REGION = "eu-central-1";
const NEON_PROJECT_ID = "wild-darkness-22822656"; // the dev project (infrastructure/config/development.ts)

const argv = process.argv.slice(2);
const phase = argv[0] ?? "plan";
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const apply = argv.includes("--apply");
const profile = flag("--profile", "tempo");
const plan = planLoad({ studios: Number(flag("--studios", LIMITS.studios)) });
if (!["plan", "seed", "run", "cleanup"].includes(phase)) {
  console.error("usage: load-test.mjs plan | seed --apply | run --apply | cleanup --apply");
  process.exit(2);
}
if (phase !== "plan" && !apply) {
  console.error(`✗ ${phase} writes to dev: add --apply (read docs/runbooks/load-test.md first)`);
  process.exit(2);
}

const aws = (args) =>
  execFileSync("aws", [...args, "--region", REGION, "--profile", profile, "--output", "json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, MSYS_NO_PATHCONV: "1" },
    timeout: 120_000, // the Cognito endpoint sometimes takes a minute
  });
const ssm = (name) => JSON.parse(aws(["ssm", "get-parameter", "--name", name, "--with-decryption"])).Parameter.Value;
/** A Cognito admin call with its input in a 0600 temporary file, so a password never reaches a command line. */
function cognito(command, input) {
  const dir = mkdtempSync(join(tmpdir(), "tempo-load-"));
  try {
    const file = join(dir, "input.json");
    writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
    return JSON.parse(aws(["cognito-idp", command, "--cli-input-json", `file://${file}`]) || "{}");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const outputs = Object.fromEntries(
  ["Identity", "Api"].flatMap((stack) =>
    JSON.parse(aws(["cloudformation", "describe-stacks", "--stack-name", `TempoDev-${stack}`])).Stacks[0].Outputs.map(
      (o) => [o.OutputKey, o.OutputValue],
    ),
  ),
);
const api = process.env.API_BASE_URL ?? outputs.HttpApiUrl;
const poolId = outputs.UserPoolId;

async function neonPercent() {
  try {
    const response = await fetch(`https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}`, {
      headers: { Authorization: `Bearer ${ssm("/tempo/dev/neon/api-key")}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? computePercent((await response.json()).project) : Number.NaN;
  } catch {
    return Number.NaN;
  }
}
async function guard(where) {
  const percent = await neonPercent();
  console.log(`Neon compute ${percent.toFixed(1)}% of the period (${where})`);
  if (shouldStop(percent)) {
    console.error(`✗ STOP at ${where}: Neon compute is at or over ${STOP_PERCENT}%, or unreadable. Run cleanup next.`);
    process.exit(3);
  }
}

// -- Owners: created or reset with a fresh password that lives only in this process. --------------------------------
const passwords = new Map();
function ownerToken(owner) {
  const email = assertLoadName(ownerEmail(owner));
  if (!passwords.has(email)) {
    const password = `Aa1!${randomBytes(18).toString("base64url")}`;
    try {
      cognito("admin-get-user", { UserPoolId: poolId, Username: email });
    } catch {
      cognito("admin-create-user", {
        UserPoolId: poolId,
        Username: email,
        MessageAction: "SUPPRESS",
        UserAttributes: [
          { Name: "email", Value: email },
          { Name: "email_verified", Value: "true" },
        ],
      });
    }
    cognito("admin-set-user-password", { UserPoolId: poolId, Username: email, Password: password, Permanent: true });
    passwords.set(email, password);
  }
  return cognito("admin-initiate-auth", {
    UserPoolId: poolId,
    ClientId: outputs.ClientWebClientId,
    AuthFlow: "ADMIN_USER_PASSWORD_AUTH",
    AuthParameters: { USERNAME: email, PASSWORD: passwords.get(email) },
  }).AuthenticationResult.AccessToken;
}

async function call(token, method, route, body, extraHeaders = {}) {
  const started = performance.now();
  const response = await fetch(`${api}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, ms: performance.now() - started };
}
async function must(token, method, route, body, extraHeaders) {
  const r = await call(token, method, route, body, extraHeaders);
  if (r.status >= 300) throw new Error(`${method} ${route.replace(/[0-9a-f-]{36}/g, ":id")} → ${r.status} ${r.json?.code ?? ""}`);
  return r.json;
}

/** The load studios an owner can see, by slug. */
async function studiosOf(token) {
  await must(token, "POST", "/api/v1/session");
  const me = await must(token, "GET", "/api/v1/me");
  return me.memberships.filter((m) => m.organization.slug.startsWith("e2e-load-")).map((m) => m.organization);
}

const addDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const studioNumbers = Array.from({ length: plan.studios }, (_, i) => i + 1);
const owners = [...new Set(studioNumbers.map(ownerOfStudio))];

console.log(
  `Load test, ${phase}: ${plan.studios} studios × ${plan.membersPerStudio} members = ${plan.members}, ${plan.owners} owners, steps ${plan.steps.join("/")} on ${api}`,
);
await guard("start");
if (phase === "plan") process.exit(0);

if (phase === "seed") {
  for (const owner of owners) {
    const token = ownerToken(owner);
    const have = new Set((await studiosOf(token)).map((o) => o.slug));
    for (const n of studioNumbers.filter((s) => ownerOfStudio(s) === owner)) {
      const slug = assertLoadName(studioSlug(n));
      if (have.has(slug)) continue; // a seed that stopped half-way picks up here
      const org = await must(token, "POST", "/api/v1/organizations", { displayName: `עומס ${n}`, slug });
      const s = `/api/v1/organizations/${org.id}`;
      const type = await must(token, "POST", `${s}/class-types`, {
        name: "e2e-load-class",
        category: "e2e_load",
        color: "sage",
        defaultMinutes: 50,
      });
      const product = await must(token, "POST", `${s}/pass-products`, {
        kind: "punch_card",
        name: "e2e-load-card",
        entries: 20,
        validDays: 60,
      });
      for (const day of [3, 4])
        await must(token, "POST", `${s}/sessions`, {
          classTypeId: type.id,
          localDate: addDays(day),
          localStart: "10:00",
          capacity: 20,
        });
      // The public timetable answers only for a studio whose public page is on (404 studio.not_found otherwise).
      const page = await must(token, "GET", `${s}/public-page`);
      await must(token, "PUT", `${s}/public-page`, { enabled: true, openJoin: false }, { "If-Match": `"${page.version}"` });
      for (let m = 1; m <= plan.membersPerStudio; m += 1) {
        const email = assertLoadName(memberEmail(n, m));
        const person = await must(token, "POST", `${s}/people`, { displayName: `e2e-load ${n}-${m}`, email });
        await must(token, "POST", `${s}/people/${person.id}/passes`, { productId: product.id, note: "load test" });
      }
      console.log(`✓ ${slug}: a class type, a card, 2 classes, ${plan.membersPerStudio} members with a card`);
      if (n % 5 === 0) await guard(`after ${slug}`);
    }
  }
}

if (phase === "run") {
  // Each step: `step` workers in parallel, each doing 10 rounds of a booking, a staff read, a public read and the
  // booking's cancellation, on studios spread over all owners. Every booking is cancelled, so entries come back.
  const targets = [];
  for (const owner of owners) {
    const token = ownerToken(owner);
    for (const org of await studiosOf(token)) {
      const s = `/api/v1/organizations/${org.id}`;
      const sessions = (await must(token, "GET", `${s}/sessions?from=${addDays(1)}&to=${addDays(10)}`)).items.filter(
        (x) => x.status === "scheduled",
      );
      const people = (await must(token, "GET", `${s}/people?limit=100`)).items.filter((p) =>
        (p.primaryEmail ?? "").startsWith("e2e-load-"),
      );
      if (sessions.length && people.length) targets.push({ token, s, slug: org.slug, sessions, people });
    }
  }
  if (!targets.length) throw new Error("no seeded e2e-load studio: run seed first");
  for (const step of plan.steps) {
    const results = { book: [], cancel: [], staff: [], public: [] };
    await Promise.all(
      Array.from({ length: step }, async (_, worker) => {
        for (let round = 0; round < 10; round += 1) {
          const t = targets[(worker + round * step) % targets.length];
          const session = t.sessions[round % t.sessions.length];
          const person = t.people[(worker + round) % t.people.length];
          const booked = await call(t.token, "POST", `${t.s}/sessions/${session.id}/bookings`, { personId: person.id });
          results.book.push(booked);
          results.staff.push(await call(t.token, "GET", `${t.s}/sessions?from=${addDays(1)}&to=${addDays(10)}`));
          results.public.push(await call(null, "GET", `/api/v1/public/studios/${t.slug}/sessions`));
          if (booked.status === 201)
            results.cancel.push(await call(t.token, "POST", `${t.s}/bookings/${booked.json.id}/cancel`, {}));
        }
      }),
    );
    const line = (name, expected) => {
      const r = summarize(results[name], expected);
      return `${name} ${r.count}: p50 ${r.p50} p95 ${r.p95} max ${r.max} ms, ${r.throttled} throttled, ${r.failed} failed`;
    };
    console.log(`step ${step} parallel | ${line("book", [201, 409])} | ${line("cancel", [200, 409])}`);
    console.log(`                | ${line("staff", [200])} | ${line("public", [200])}`);
    await guard(`after step ${step}`);
  }
}

if (phase === "cleanup") {
  for (const owner of owners) {
    const email = assertLoadName(ownerEmail(owner));
    let token;
    try {
      token = ownerToken(owner);
    } catch {
      continue; // never created, or already removed
    }
    for (const org of await studiosOf(token)) {
      assertLoadName(org.slug);
      const s = `/api/v1/organizations/${org.id}`;
      const sessions = (await must(token, "GET", `${s}/sessions?from=${addDays(-1)}&to=${addDays(30)}`)).items;
      for (const x of sessions.filter((x) => x.status === "scheduled"))
        await must(token, "POST", `${s}/sessions/${x.id}/cancel`);
      const people = (await must(token, "GET", `${s}/people?limit=100`)).items;
      for (const p of people.filter((p) => isLoadMember(p.primaryEmail)))
        await must(token, "POST", `${s}/people/${p.id}/erase`, { reason: "Load test cleanup" });
      for (const product of (await must(token, "GET", `${s}/pass-products`)).items.filter((p) => !p.archivedAt))
        await must(token, "POST", `${s}/pass-products/${product.id}/archive`);
      console.log(`✓ ${org.slug}: classes cancelled, members erased, card archived (studio left for e2e-cleanup)`);
    }
    cognito("admin-delete-user", { UserPoolId: poolId, Username: email });
    console.log(`✓ owner ${owner} deleted`);
  }
}
await guard("end");
