#!/usr/bin/env node
/**
 * Flags changes in this branch's new migrations that the code before them cannot run on (board #746 K4): DROP COLUMN,
 * DROP TABLE, RENAME, ALTER ... TYPE, SET NOT NULL, and a new NOT NULL column without a default. After a revert that
 * code runs on the new schema (docs/runbooks/rollback.md, "Migrations").
 *
 * A finding with a `-- compat: <reason>` line above its statement is listed and passes; one without it fails (exit 1).
 *
 * Usage: node tools/scripts/migration-compat-check.mjs [--base origin/main]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { compatFindings } from "./lib/migration-compat.mjs";

const { values: args } = parseArgs({ options: { base: { type: "string", default: "origin/main" } } });
const git = (...command) => execFileSync("git", command, { encoding: "utf8" }).trim();

const root = git("rev-parse", "--show-toplevel");
const folder = "backend/Tempo.DatabaseMigrator/Migrations/Scripts";
try {
  git("-C", root, "rev-parse", "--verify", "--quiet", `${args.base}^{commit}`);
} catch {
  console.error(`${args.base} is not here to compare with; run \`git fetch origin\`, or pass --base`);
  process.exit(2);
}
// Changed and renamed ones too: neither should happen to a script that ran, but the check must not miss one.
const changed = git("-C", root, "diff", "--name-only", "--diff-filter=AMR", `${args.base}...HEAD`, "--", folder);
const files = changed.split("\n").filter((name) => name.endsWith(".sql"));

let failed = 0;
for (const file of files) {
  for (const { rule, line, reason } of compatFindings(readFileSync(join(root, file), "utf8"))) {
    if (!reason) failed += 1;
    console.log(`${reason ? "·" : "✗"} ${file}:${line} ${rule}${reason ? ` (${reason})` : ""}`);
  }
}
console.log(`${files.length} new or changed migration(s) since ${args.base}, ${failed} change(s) without a reason`);
if (failed) {
  console.log("Make the change in two releases, or write `-- compat: <reason>` above the statement (docs/runbooks/rollback.md).");
  process.exitCode = 1;
}
