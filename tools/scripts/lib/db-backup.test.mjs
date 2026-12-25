// node --test tools/scripts/lib/db-backup.test.mjs
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { after, test } from "node:test";

import {
  comparison,
  createKeyFile,
  decrypted,
  DUMP_COMMAND,
  encryptDump,
  newestBackup,
  outsideRepo,
  nothingInPublic,
  pgEnvironment,
  readKey,
  restoreCommand,
  verify,
} from "./db-backup.mjs";
import { neonProject } from "./neon-api.mjs";

const folder = mkdtempSync(join(tmpdir(), "tempo-backup-test-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const dump = Buffer.concat([Buffer.from("PGDMP"), randomBytes(300_000)]);
const source = (...parts) => Readable.from(parts.length ? parts : [dump.subarray(0, 100_001), dump.subarray(100_001)]);
const read = async (path, key) => Buffer.concat(await Array.fromAsync(decrypted(path, key)));

test("a dump comes back byte for byte, and the file does not hold it in the clear", async () => {
  const key = randomBytes(32);
  const path = join(folder, "whole.dump.enc");
  await encryptDump(source(), path, key);
  const stored = readFileSync(path);
  assert.equal(stored.includes(Buffer.from("PGDMP")), false);
  assert.equal(stored.includes(dump.subarray(1000, 1032)), false);
  assert.deepEqual(await verify(path, key), { bytes: dump.length, sha256: createHash("sha256").update(dump).digest("hex") });
  assert.deepEqual(await read(path, key), dump);
});

test("two backups of the same data never share a nonce", async () => {
  const key = randomBytes(32);
  await encryptDump(source(), join(folder, "a.enc"), key);
  await encryptDump(source(), join(folder, "b.enc"), key);
  assert.notDeepEqual(readFileSync(join(folder, "a.enc")), readFileSync(join(folder, "b.enc")));
});

test("another key, a changed byte, a cut file and a foreign file are refused", async () => {
  const key = randomBytes(32);
  const path = join(folder, "good.enc");
  await encryptDump(source(), path, key);
  const good = readFileSync(path);
  await assert.rejects(verify(path, randomBytes(32)), /key does not open|damaged/);
  const bad = join(folder, "bad.enc");
  const changed = Buffer.from(good);
  changed[good.length >> 1] ^= 1;
  for (const bytes of [changed, good.subarray(0, good.length - 1), good.subarray(0, 10), randomBytes(200)]) {
    writeFileSync(bad, bytes);
    await assert.rejects(verify(bad, key), /key does not open|damaged|not a Tempo backup/);
  }
});

test("a dump that is not a pg_dump archive, or that fails halfway, leaves no file", async () => {
  const path = join(folder, "never.enc");
  await assert.rejects(encryptDump(source(Buffer.from("pg_dump: error")), path, randomBytes(32)), /not a pg_dump archive/);
  await assert.rejects(encryptDump(source(), path, randomBytes(32), Promise.reject(new Error("pg_dump ended with 1"))), /ended with 1/);
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(`${path}.partial`), false);
});

test("the key comes from a file outside the repository, or the script stops", () => {
  assert.throws(() => readKey(undefined), /TEMPO_BACKUP_KEY_FILE/);
  assert.throws(() => readKey(""), /TEMPO_BACKUP_KEY_FILE/);
  assert.throws(() => readKey(join(folder, "missing.key")), /cannot be read/);
  assert.throws(() => outsideRepo(resolve("tools/backup.key"), "the key file"), /outside the repository/);
  const path = join(folder, "backup.key");
  createKeyFile(path);
  assert.equal(readKey(path).length, 32);
  assert.throws(() => createKeyFile(path), /already exists/);
  const short = join(folder, "short.key");
  writeFileSync(short, randomBytes(16).toString("base64"));
  assert.throws(() => readKey(short), /32 bytes/);
});

test("the connection reaches the container through its environment, never the command line", () => {
  const env = pgEnvironment("postgresql://owner:p%40ss@ep-one.example.com/neondb?sslmode=require");
  assert.deepEqual(env, {
    PGHOST: "ep-one.example.com",
    PGPORT: "5432",
    PGUSER: "owner",
    PGPASSWORD: "p@ss",
    PGDATABASE: "neondb",
    PGSSLMODE: "require",
  });
});

test("only a known environment is accepted", () => {
  assert.throws(() => neonProject({ environment: "../dev" }), /unknown environment/);
  assert.throws(() => neonProject({ environment: "prod" }), /pass --project/);
});

test("the container restores only a dump that arrived whole", () => {
  const command = restoreCommand("ab12", "restored", "tempo_migrator");
  assert.match(command, /^cat > \/dev\/shm\/dump && echo "ab12 {2}\/dev\/shm\/dump" \| sha256sum --check --status && pg_restore /);
});

test("the newest backup is the one to restore", () => {
  const names = ["tempo-dev-20261224T020000Z.dump.enc", "tempo-dev-20261225T020000Z.dump.enc", "notes.txt"];
  for (const name of names) writeFileSync(join(folder, name), "");
  assert.equal(newestBackup(folder, "dev"), join(folder, names[1]));
  assert.throws(() => newestBackup(folder, "prod"), /no backup of prod/);
});

test("the dump leaves out the public schema, and stops when a table is there", () => {
  assert.ok(DUMP_COMMAND.includes("--exclude-schema=public"));
  nothingInPublic({ counts: { "people.people": 3 } });
  assert.throws(() => nothingInPublic({ counts: { "people.people": 3, "public.notes": 0 } }), /public\.notes/);
});

const state = (counts, over = {}) => ({ journal: { applied: 46, last: "0046.sql" }, structure: { policies: 90 }, counts, ...over });

test("the restored copy must match the counts taken around the dump", () => {
  const manifest = { before: state({ "a.t": 5, "a.u": 1 }), after: state({ "a.t": 7, "a.u": 1 }) };
  assert.deepEqual(comparison(manifest, state({ "a.t": 6, "a.u": 1 })), []);
  assert.match(comparison(manifest, state({ "a.t": 4, "a.u": 1 })).join(), /a\.t: 4 rows, expected 5 to 7/);
  assert.match(comparison(manifest, state({ "a.t": 6 })).join(), /a\.u: missing/);
  assert.match(comparison(manifest, state({ "a.t": 6, "a.u": 1 }, { journal: { applied: 45, last: "0045.sql" } })).join(), /migrations/);
  assert.match(comparison(manifest, state({ "a.t": 6, "a.u": 1 }, { structure: { policies: 89 } })).join(), /policies: 89, expected 90/);
});
