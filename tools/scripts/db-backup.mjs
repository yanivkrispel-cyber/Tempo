#!/usr/bin/env node
/**
 * The daily backup (board #746 K2): `pg_dump -Fc` of the environment's main Neon branch, encrypted into a folder outside
 * the repository. docs/runbooks/restore.md, "Restore from the daily dump".
 *
 * pg_dump runs in the `postgres:18` container, so Docker must be up and nothing is installed. The dump is encrypted as it
 * arrives (AES-256-GCM); it is never on disk in the clear. Next to it goes a small JSON with the time, the migration
 * journal and the row counts, which the restore drill compares with. The database is only read.
 *
 * Usage:
 *   node tools/scripts/db-backup.mjs --new-key <file>         once: writes a new key; keep a copy of it offline
 *   TEMPO_BACKUP_KEY_FILE=<file> [TEMPO_BACKUP_DIR=<folder>] \
 *     node tools/scripts/db-backup.mjs [--environment dev] [--project <neon project id>] [--profile tempo] [--upload]
 *
 * The folder defaults to `tempo-backups` in the user's home. Whoever holds the folder and the key holds every studio's
 * data: keep them apart. Without the key a backup cannot be opened.
 */
import { spawn } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import {
  backupName,
  createKeyFile,
  dockerArgs,
  DUMP_COMMAND,
  encryptDump,
  FOLDER_VARIABLE,
  inspect,
  KEY_VARIABLE,
  nothingInPublic,
  outsideRepo,
  pgEnvironment,
  readKey,
  verify,
} from "./lib/db-backup.mjs";
import { neonProject } from "./lib/neon-api.mjs";

const { values: args } = parseArgs({
  options: {
    environment: { type: "string", default: "dev" },
    project: { type: "string" },
    profile: { type: "string", default: "tempo" },
    "new-key": { type: "string" },
    upload: { type: "boolean", default: false },
  },
});

/** Where backups go besides this machine is Kris's choice (#746 Q-3: Cloudflare R2 or S3). Until then this refuses. */
function upload() {
  throw new Error("--upload has no destination yet (#746 Q-3); the backup is in the local folder only");
}

async function backup() {
  const started = Date.now();
  const key = readKey(process.env[KEY_VARIABLE]);
  const folder = outsideRepo(process.env[FOLDER_VARIABLE] || join(homedir(), "tempo-backups"), "the backup folder");
  mkdirSync(folder, { recursive: true });

  const neon = neonProject(args);
  const main = await neon.mainBranch();
  const uri = await neon.connectionUri(main.id);
  const before = await inspect(uri);
  nothingInPublic(before);

  const now = new Date();
  const path = join(folder, backupName(args.environment, now));
  const env = pgEnvironment(uri);
  const dump = spawn("docker", dockerArgs(env, ...DUMP_COMMAND), {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const finished = new Promise((done, failed) => {
    dump.on("error", failed);
    dump.on("close", (code) => (code === 0 ? done() : failed(new Error(`pg_dump ended with ${code}`))));
  });
  const dumping = Date.now();
  await encryptDump(dump.stdout, path, key, finished);
  const dumpSeconds = (Date.now() - dumping) / 1000;

  const after = await inspect(uri);
  const dumpBytes = await verify(path, key);
  const manifest = { environment: args.environment, project: neon.id, branch: main.id, createdAt: now.toISOString(), dumpBytes, before, after };
  writeFileSync(path.replace(/\.dump\.enc$/, ".json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });

  const rows = Object.values(after.counts).reduce((sum, n) => sum + n, 0);
  console.log(`BACKUP DONE: ${path}`);
  console.log(`  ${(statSync(path).size / 1e6).toFixed(1)} MB, ${Object.keys(after.counts).length} tables, ${rows} rows, ${after.journal.applied} migrations`);
  console.log(`  dump ${dumpSeconds.toFixed(1)} s, whole run ${((Date.now() - started) / 1000).toFixed(1)} s; read back and checked`);
  if (args.upload) upload(path);
}

try {
  if (args["new-key"]) console.log(`new key written to ${createKeyFile(args["new-key"])}\nCopy it offline now: without it no backup can be opened.`);
  else await backup();
} catch (error) {
  console.error(`BACKUP FAILED: ${error.message}`);
  process.exitCode = 1;
}
