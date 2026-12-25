/**
 * The daily dump's file and checks (board #746 K2): an encrypted container for a `pg_dump -Fc` archive, the key file's
 * rules, and the comparison that says whether a restored copy is whole.
 *
 * File: the magic, a 12-byte nonce, the AES-256-GCM ciphertext, a 16-byte tag. The magic is authenticated too. The dump
 * goes from pg_dump to the cipher and from the cipher to pg_restore through pipes, so it is never on disk in the clear.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { sql } from "./neon-api.mjs";

export const KEY_VARIABLE = "TEMPO_BACKUP_KEY_FILE";
export const FOLDER_VARIABLE = "TEMPO_BACKUP_DIR";
export const POSTGRES_IMAGE = "postgres:18";

const MAGIC = Buffer.from("TEMPODB1");
const NONCE = 12;
const TAG = 16;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** The repo is public, so neither the key nor a dump may sit in it, not even ignored. */
export function outsideRepo(path, what) {
  const full = resolve(path);
  const inside = relative(REPO, full);
  if (!inside.startsWith("..") && !isAbsolute(inside)) throw new Error(`${what} must be outside the repository: ${full}`);
  return full;
}

export function readKey(path) {
  if (!path) throw new Error(`set ${KEY_VARIABLE} to the backup key's file (outside the repository); nothing was read`);
  const full = outsideRepo(path, "the key file");
  let text;
  try {
    text = readFileSync(full, "utf8");
  } catch (error) {
    throw new Error(`the key file cannot be read (${error.code}): ${full}`);
  }
  const key = Buffer.from(text.trim(), "base64");
  if (key.length !== 32) throw new Error(`the key file must hold 32 bytes in base64: ${full}`);
  return key;
}

/** Writes a new random key; never over a file that is there, since that key may be the only way into older backups. */
export function createKeyFile(path) {
  const full = outsideRepo(path, "the key file");
  try {
    writeFileSync(full, `${randomBytes(32).toString("base64")}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`a key file already exists, and is kept: ${full}`);
    throw error;
  }
  return full;
}

/**
 * Encrypts a dump into `path`. The file gets its name only once the dump is whole: `finished` (pg_dump's
 * exit) resolved and the stream started like an archive. Anything else leaves no file.
 */
export async function encryptDump(source, path, key, finished = Promise.resolve()) {
  finished.catch(() => {}); // Awaited below; a rejection before that is not an unhandled one.
  const partial = `${path}.partial`;
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG }).setAAD(MAGIC);
  let head = Buffer.alloc(0);
  try {
    await pipeline(
      source,
      async function* (chunks) {
        yield Buffer.concat([MAGIC, nonce]);
        for await (const chunk of chunks) {
          if (head.length < 5) head = Buffer.concat([head, chunk.subarray(0, 5)]);
          yield cipher.update(chunk);
        }
        yield cipher.final();
        yield cipher.getAuthTag();
      },
      createWriteStream(partial, { flags: "wx", mode: 0o600 }),
    );
    await finished;
    if (head.subarray(0, 5).toString("latin1") !== "PGDMP") throw new Error("the output is not a pg_dump archive");
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

/** The dump's bytes. The tag is checked at the end, so run {@link verify} first and use the bytes only after it. */
export async function* decrypted(path, key) {
  const { size } = statSync(path);
  if (size < MAGIC.length + NONCE + TAG) throw new Error(`not a Tempo backup, or a damaged one: ${path}`);
  const file = openSync(path, "r");
  const part = (length, position) => {
    const bytes = Buffer.alloc(length);
    readSync(file, bytes, 0, length, position);
    return bytes;
  };
  let nonce;
  let tag;
  try {
    if (!part(MAGIC.length, 0).equals(MAGIC)) throw new Error(`not a Tempo backup: ${path}`);
    nonce = part(NONCE, MAGIC.length);
    tag = part(TAG, size - TAG);
  } finally {
    closeSync(file);
  }
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG }).setAAD(MAGIC).setAuthTag(tag);
  const start = MAGIC.length + NONCE;
  if (size - TAG > start) {
    for await (const chunk of createReadStream(path, { start, end: size - TAG - 1 })) yield decipher.update(chunk);
  }
  try {
    decipher.final();
  } catch {
    throw new Error(`this key does not open the backup, or the file is damaged: ${path}`);
  }
}

/** Reads the whole file and checks its tag; returns the dump's size and digest. */
export async function verify(path, key) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of decrypted(path, key)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

/** Side by side, because most of the time is round trips to Frankfurt, one per statement. */
const RESTORE_JOBS = 8;

/**
 * What the container runs. Parallel jobs need a file to seek in: /dev/shm is the container's memory, so the dump never
 * reaches a disk. The digest is the one {@link verify} saw, so a transfer cut in the middle restores nothing.
 */
export const restoreCommand = (sha256, database, role) =>
  [
    "cat > /dev/shm/dump",
    `echo "${sha256}  /dev/shm/dump" | sha256sum --check --status`,
    `pg_restore --jobs=${RESTORE_JOBS} --role=${role} --exit-on-error --dbname=${database} /dev/shm/dump`,
  ].join(" && ");

export const backupName = (environment, now) =>
  `tempo-${environment}-${now.toISOString().replace(/[-:]|\.\d+/g, "")}.dump.enc`;

export function newestBackup(folder, environment) {
  const prefix = `tempo-${environment}-`;
  const name = readdirSync(folder)
    .filter((entry) => entry.startsWith(prefix) && /^\d{8}T\d{6}Z\.dump\.enc$/.test(entry.slice(prefix.length)))
    .sort()
    .at(-1);
  if (!name) throw new Error(`no backup of ${environment} in ${folder}`);
  return join(folder, name);
}

/** libpq's variables for the container, passed as `docker run -e NAME`, so no argument carries the password. */
export function pgEnvironment(connectionUri, database) {
  const uri = new URL(connectionUri);
  return {
    PGHOST: uri.hostname,
    PGPORT: uri.port || "5432",
    PGUSER: decodeURIComponent(uri.username),
    PGPASSWORD: decodeURIComponent(uri.password),
    PGDATABASE: database ?? decodeURIComponent(uri.pathname.slice(1)),
    PGSSLMODE: "require",
  };
}

export const dockerArgs = (env, ...command) => [
  "run",
  "--rm",
  "-i",
  ...Object.keys(env).flatMap((name) => ["-e", name]),
  POSTGRES_IMAGE,
  ...command,
];

/**
 * Neon grants default privileges in `public` as its own superuser, and only that role can restore them, so pg_restore
 * would stop there. Tempo keeps nothing in `public`; {@link nothingInPublic} stops the backup if that ever changes.
 */
export const DUMP_COMMAND = ["pg_dump", "--format=custom", "--exclude-schema=public"];

export function nothingInPublic({ counts }) {
  const tables = Object.keys(counts).filter((name) => name.startsWith("public."));
  if (tables.length) throw new Error(`the dump leaves out the public schema, which now holds ${tables.join(", ")}`);
}

const SCHEMAS = "NOT IN ('pg_catalog', 'information_schema', 'pg_toast')";

/** What a whole copy must have: the migration journal, every table's rows, and what guards them. No row is read out. */
export async function inspect(connectionUri) {
  const [journal] = await sql(
    connectionUri,
    "SELECT count(*)::int AS applied, max(script_name) AS last FROM platform.schema_versions",
  );
  const tables = await sql(
    connectionUri,
    `SELECT n.nspname || '.' || c.relname AS name,
            (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int AS rows
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND n.nspname ${SCHEMAS} ORDER BY 1`,
  );
  const [structure] = await sql(
    connectionUri,
    `SELECT (SELECT count(*)::int FROM pg_policies) AS policies,
            (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relrowsecurity AND n.nspname ${SCHEMAS}) AS "tables under row security",
            (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname ${SCHEMAS}) AS functions,
            (SELECT count(*)::int FROM pg_indexes WHERE schemaname ${SCHEMAS}) AS indexes,
            (SELECT count(*)::int FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace WHERE n.nspname ${SCHEMAS}) AS constraints,
            (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a WHERE n.nspname ${SCHEMAS}) AS "table grants",
            (SELECT string_agg(DISTINCT pg_get_userbyid(c.relowner), ',') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname ${SCHEMAS}) AS "table owners"`,
  );
  return { journal, structure, counts: Object.fromEntries(tables.map(({ name, rows }) => [name, rows])) };
}

/** What a restored copy lacks against the state read just before and just after the dump; empty when it is whole. */
export function comparison({ before, after }, restored) {
  const problems = [];
  const same = (what, expected, actual) => {
    if (actual !== expected) problems.push(`${what}: ${actual}, expected ${expected}`);
  };
  same("migrations", `${after.journal.applied} up to ${after.journal.last}`, `${restored.journal.applied} up to ${restored.journal.last}`);
  for (const [what, expected] of Object.entries(after.structure)) same(what, expected, restored.structure[what]);
  for (const table of Object.keys(after.counts)) {
    const rows = restored.counts[table];
    const range = [before.counts[table] ?? 0, after.counts[table]].sort((a, b) => a - b);
    if (rows === undefined) problems.push(`${table}: missing`);
    else if (rows < range[0] || rows > range[1]) problems.push(`${table}: ${rows} rows, expected ${range.join(" to ")}`);
  }
  return problems;
}
