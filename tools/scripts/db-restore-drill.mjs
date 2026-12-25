#!/usr/bin/env node
/**
 * Restores a daily dump and proves it is whole (board #746 K2). docs/runbooks/restore.md, "Restore from the daily dump".
 *
 *   1. Checks the encrypted file with the key.
 *   2. Creates a fresh Neon branch and in it an empty database, `restored`.
 *   3. Runs `pg_restore` (the `postgres:18` container) into it as the migrator role, so that role owns the tables as it
 *      does on main. The first error stops it.
 *   4. Compares the migration journal, every table's row count, the row-level security policies, grants, indexes,
 *      constraints, functions and owners with what the backup saw on main, and prints what changed on main since.
 *   5. Deletes the branch. Nothing on the main branch changes.
 *
 * Usage:
 *   TEMPO_BACKUP_KEY_FILE=<file> [TEMPO_BACKUP_DIR=<folder>] \
 *     node tools/scripts/db-restore-drill.mjs [--file <backup>] [--environment dev] [--project <id>] [--profile tempo] [--keep]
 *
 * `--keep` leaves the branch for a look, or for a real restore; it counts toward the project's storage.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";

import {
  comparison,
  decrypted,
  dockerArgs,
  FOLDER_VARIABLE,
  inspect,
  KEY_VARIABLE,
  newestBackup,
  outsideRepo,
  pgEnvironment,
  readKey,
  verify,
} from "./lib/db-backup.mjs";
import { neonProject, sql } from "./lib/neon-api.mjs";
import { withBranch } from "./lib/neon-branch.mjs";

const DATABASE = "restored";
const MIGRATOR = "tempo_migrator";
/** Most of the time is round trips to Frankfurt, one per statement; the pieces after the tables run side by side. */
const JOBS = 8;
const { values: args } = parseArgs({
  options: {
    file: { type: "string" },
    environment: { type: "string", default: "dev" },
    project: { type: "string" },
    profile: { type: "string", default: "tempo" },
    keep: { type: "boolean", default: false },
  },
});

const times = [];
async function timed(what, work) {
  const started = Date.now();
  const result = await work();
  times.push(`${what} ${((Date.now() - started) / 1000).toFixed(1)} s`);
  console.log(`· ${times.at(-1)}`);
  return result;
}

async function restore(path, key, uri) {
  const env = pgEnvironment(uri);
  // Parallel jobs need a file to seek in: /dev/shm is the container's memory, so the dump still never reaches a disk.
  const command = `cat > /dev/shm/dump && pg_restore --jobs=${JOBS} --role=${MIGRATOR} --exit-on-error --dbname=${DATABASE} /dev/shm/dump`;
  const run = spawn("docker", ["run", "--shm-size=1g", ...dockerArgs(env, "sh", "-c", command).slice(1)], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "inherit", "inherit"],
  });
  const finished = new Promise((done, failed) => {
    run.on("error", failed);
    run.on("close", (code) => (code === 0 ? done() : failed(new Error(`pg_restore ended with ${code}`))));
  });
  // When pg_restore stops early the pipe breaks too; its own exit says why.
  const [piped, ended] = await Promise.allSettled([pipeline(Readable.from(decrypted(path, key)), run.stdin), finished]);
  if (ended.status === "rejected") throw ended.reason;
  if (piped.status === "rejected") throw piped.reason;
}

async function drill() {
  const started = Date.now();
  const key = readKey(process.env[KEY_VARIABLE]);
  const folder = outsideRepo(process.env[FOLDER_VARIABLE] || join(homedir(), "tempo-backups"), "the backup folder");
  const path = args.file ?? newestBackup(folder, args.environment);
  const manifest = JSON.parse(readFileSync(path.replace(/\.dump\.enc$/, ".json"), "utf8"));
  console.log(`restoring ${path} (taken ${manifest.createdAt})`);
  await timed("check the file", () => verify(path, key));

  const neon = neonProject(args);
  const main = await neon.mainBranch();
  const problems = await withBranch(
    {
      create: () =>
        timed("create the branch", async () => {
          const branch = { parent_id: main.id, name: `dump-drill-${new Date().toISOString().replace(/[:.]/g, "-")}` };
          return neon.call("POST", "/branches", { branch, endpoints: [{ type: "read_write" }] });
        }),
      wait: (operations) => timed("wait for it", () => neon.wait(operations)),
      keep: args.keep,
      remove: async (id) => {
        await neon.wait((await neon.call("DELETE", `/branches/${id}`)).operations);
        console.log("· branch deleted");
      },
    },
    async ({ branch }) => {
      if (args.keep) console.log(`keeping branch ${branch.name} (${branch.id}); delete it when done`);
      const uri = await timed("create an empty database", async () => {
        const database = { name: DATABASE, owner_name: "neondb_owner" };
        await neon.wait((await neon.call("POST", `/branches/${branch.id}/databases`, { database })).operations);
        const created = await neon.connectionUri(branch.id, DATABASE);
        await sql(created, `GRANT CREATE ON DATABASE ${DATABASE} TO ${MIGRATOR}`);
        return created;
      });
      await timed("pg_restore", () => restore(path, key, uri));
      const restored = await timed("read the restored copy", () => inspect(uri));
      const live = await inspect(await neon.connectionUri(main.id));
      const changed = Object.keys(live.counts).filter((table) => live.counts[table] !== restored.counts[table]);
      const rows = Object.values(restored.counts).reduce((sum, n) => sum + n, 0);
      console.log(`restored: ${restored.journal.applied} migrations, last ${restored.journal.last}; ${Object.keys(restored.counts).length} tables, ${rows} rows`);
      console.log(`changed on main since the dump: ${changed.length ? changed.join(", ") : "nothing"}`);
      return comparison(manifest, restored);
    },
  );
  for (const problem of problems) console.log(`✗ ${problem}`);
  console.log(`\nDUMP RESTORE DRILL ${problems.length ? "FAILED" : "PASSED"}: whole drill ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (problems.length) process.exitCode = 1;
}

try {
  await drill();
} catch (error) {
  console.error(`DUMP RESTORE DRILL FAILED: ${error.message}`);
  process.exitCode = 1;
}
