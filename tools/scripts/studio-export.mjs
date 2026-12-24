#!/usr/bin/env node
/**
 * Exports one whole studio as a zip of CSV files (docs/41, docs/43 section 4, board #708 K3), for the operator to
 * offer before a studio is removed. It finds the studio by slug through the operator's list route, POSTs
 * /platform/organizations/{id}/export, writes the zip and prints the row counts. The token comes from
 * operator-token.mjs in TEMPO_OPERATOR_TOKEN (a sign-in within 10 minutes, the export's step-up rule) and is never
 * printed. The archive holds the studio's members' personal data: send it only to the owner's email on record and
 * delete the local copy within 24 hours (docs/runbooks/pilot-onboarding.md).
 *
 * Usage (a person, never an agent):
 *   node tools/scripts/operator-token.mjs -- node tools/scripts/studio-export.mjs --slug <slug> --out C:\Dev\Tempo-work\exports [--api-url <url>]
 *
 * --out is required and must be outside the git checkout (the root .gitignore also ignores tempo-export-*.zip). The
 * API is --api-url, else API_BASE_URL, else the dev API, as in the other scripts; the target is printed first.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SUGGESTED_OUT, fileNameFrom, findStudioBySlug, isInside, parseArgs, parseCounts } from "./lib/studio-export.mjs";

// The dev API, as in demo-studio.mjs and the other scripts.
const DEV_API = "https://2a5q3fao7a.execute-api.eu-central-1.amazonaws.com";

const token = process.env.TEMPO_OPERATOR_TOKEN;
if (!token) {
  console.error("No TEMPO_OPERATOR_TOKEN. Run it through: node tools/scripts/operator-token.mjs -- node tools/scripts/studio-export.mjs --slug <slug> --out <folder>");
  process.exit(2);
}

let args;
try {
  args = parseArgs(process.argv.slice(2), { env: process.env, defaultApiUrl: DEV_API });
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

// Never inside the checkout: a personal-data file must not be one `git add` away from a public repository.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = resolve(args.out);
if (isInside(dir, repoRoot)) {
  console.error(`--out ${dir} is inside the git checkout ${repoRoot}. Use a folder outside it, e.g. ${SUGGESTED_OUT}.`);
  process.exit(2);
}
console.log(`API: ${args.apiUrl}`);

const headers = { Authorization: `Bearer ${token}` };

const studio = await findStudioBySlug(args.slug, async (before) => {
  const url = new URL(`${args.apiUrl}/api/v1/platform/organizations`);
  url.searchParams.set("limit", "100");
  if (before) url.searchParams.set("before", before);
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Listing the studios answered ${response.status}.`);
  return response.json();
});
if (!studio) {
  console.error(`No studio with the slug ${args.slug}.`);
  process.exit(1);
}

const response = await fetch(`${args.apiUrl}/api/v1/platform/organizations/${studio.id}/export`, { method: "POST", headers });
if (!response.ok) {
  let code = "";
  try {
    code = (await response.json()).code ?? "";
  } catch {
    // Not JSON: the status says enough.
  }
  console.error(`The export answered ${response.status} ${code}${code === "auth.step_up_required" ? " (sign in again: the token is older than 10 minutes)" : ""}.`);
  process.exit(1);
}

const zip = Buffer.from(await response.arrayBuffer());
mkdirSync(dir, { recursive: true });
const file = join(dir, fileNameFrom(response.headers.get("content-disposition"), args.slug));
writeFileSync(file, zip, { mode: 0o600 });

console.log(`Wrote ${file} (${zip.length} bytes) for ${studio.slug}.`);
for (const [name, rows] of Object.entries(parseCounts(response.headers.get("x-tempo-export-counts")))) {
  console.log(`  ${name}.csv: ${rows} rows`);
}
console.log("Send it only to the owner's email on record, and delete this copy within 24 hours.");
