// node --test tools/scripts/lib/migration-compat.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { compatFindings, unjustified } from "./migration-compat.mjs";

const SCRIPTS = new URL("../../../backend/Tempo.DatabaseMigrator/Migrations/Scripts/", import.meta.url);
/** The scripts up to here ran on dev before the check existed (board #746 K4). */
const LAST_UNCHECKED = "0046";

const rules = (sql) => compatFindings(sql).map((finding) => finding.rule);

test("each change that the code before it cannot live with is flagged, with its line", () => {
  assert.deepEqual(rules("ALTER TABLE people.people DROP COLUMN nickname;"), ["DROP COLUMN"]);
  assert.deepEqual(rules("alter table people.people\n  drop if exists nickname;"), ["DROP COLUMN"]);
  assert.deepEqual(rules("DROP TABLE IF EXISTS people.notes;"), ["DROP TABLE"]);
  assert.deepEqual(rules("ALTER TABLE a.b RENAME COLUMN x TO y;"), ["RENAME"]);
  assert.deepEqual(rules("ALTER TABLE a.b RENAME TO c;"), ["RENAME"]);
  assert.deepEqual(rules("ALTER TABLE a.b ALTER COLUMN x TYPE bigint;"), ["ALTER TYPE"]);
  assert.deepEqual(rules("ALTER TABLE a.b ALTER x SET DATA TYPE bigint;"), ["ALTER TYPE"]);
  assert.deepEqual(rules("ALTER TABLE a.b ALTER COLUMN x SET NOT NULL;"), ["SET NOT NULL"]);
  assert.deepEqual(rules("ALTER TABLE a.b ADD COLUMN x int NOT NULL;"), ["NOT NULL without a default"]);
  assert.deepEqual(rules("ALTER TABLE a.b ADD x int CHECK (x IN (1, 2)) NOT NULL;"), ["NOT NULL without a default"]);
  assert.equal(compatFindings("SELECT 1;\n\nDROP TABLE a.b;")[0].line, 3);
});

test("several actions in one statement are judged one by one", () => {
  const sql = "ALTER TABLE a.b ADD COLUMN x int NOT NULL DEFAULT 0, ADD COLUMN y int NOT NULL, DROP COLUMN z;";
  assert.deepEqual(rules(sql), ["NOT NULL without a default", "DROP COLUMN"]);
});

test("additions the old code never notices pass", () => {
  for (const sql of [
    "ALTER TABLE a.b ADD COLUMN x text CHECK (length(x) <= 32);",
    "ALTER TABLE a.b ADD COLUMN x boolean NOT NULL DEFAULT false;",
    "ALTER TABLE a.b ADD COLUMN x int GENERATED ALWAYS AS (y + 1) STORED NOT NULL;",
    "ALTER TABLE a.b ADD COLUMN x bigint GENERATED ALWAYS AS IDENTITY NOT NULL;",
    "ALTER TABLE a.b ADD COLUMN x text CHECK (x IS NOT NULL OR y);",
    "ALTER TABLE a.b DROP CONSTRAINT b_check, ADD CONSTRAINT b_check CHECK (x IS NOT NULL);",
    "ALTER TABLE a.b ALTER COLUMN x DROP NOT NULL, ALTER COLUMN y DROP DEFAULT;",
    "CREATE TABLE a.c (id uuid NOT NULL, type text NOT NULL);",
    "-- DROP TABLE a.b;\nSELECT 'DROP TABLE a.b; RENAME';",
    "/* ALTER TABLE a.b DROP COLUMN x; */ SELECT 1;",
    "DROP INDEX a.ix_b; DROP POLICY p ON a.b;",
    "ALTER TABLE a.b ALTER COLUMN type SET DEFAULT 'x', ALTER type DROP DEFAULT;",
    "CREATE FUNCTION a.f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN DROP TABLE a.b; END $$;",
    "CREATE FUNCTION a.f() RETURNS void LANGUAGE plpgsql AS $body$ BEGIN DROP TABLE a.b; END $body$;",
  ]) {
    assert.deepEqual(rules(sql), [], sql);
  }
});

test("what a DO block does runs with the migration, so it counts; so does a change between two role variables", () => {
  assert.deepEqual(rules("DO $$ BEGIN ALTER TABLE a.b DROP COLUMN x; END $$;"), ["DROP COLUMN"]);
  assert.deepEqual(rules("GRANT SELECT ON a.b TO $app_role$; DROP TABLE a.c; GRANT SELECT ON a.d TO $app_role$;"), ["DROP TABLE"]);
  const after = "CREATE FUNCTION a.f() RETURNS int LANGUAGE sql AS $$ SELECT 1; $$;\nDROP TABLE a.b;";
  assert.deepEqual(compatFindings(after).map((f) => [f.rule, f.line]), [["DROP TABLE", 2]]);
});

test("a reason counts only on its own line, above the statement", () => {
  const reason = "-- compat: nothing reads this since #373";
  assert.equal(unjustified(`${reason}\n\nDROP TABLE a.c;`).length, 0);
  assert.equal(unjustified(`SELECT 1; ${reason}\nDROP TABLE a.c;`).length, 1, "it trails the statement before");
  assert.equal(unjustified(`DROP TABLE a.c; ${reason}`).length, 1, "it comes after");
  assert.equal(unjustified(`ALTER TABLE a.b\n  ${reason}\n  DROP COLUMN x;`).length, 1, "it is inside");
  assert.equal(unjustified(`${reason}\nALTER TABLE a.b DROP COLUMN x, DROP COLUMN y;`).length, 0, "it covers the whole statement");
});

test("a reason above the statement justifies that statement only", () => {
  const sql = "-- compat: no released code has read this column since #373\nALTER TABLE a.b DROP COLUMN x;\nDROP TABLE a.c;";
  assert.deepEqual(compatFindings(sql).map((f) => f.reason), ["no released code has read this column since #373", null]);
  assert.deepEqual(unjustified(sql).map((f) => f.rule), ["DROP TABLE"]);
  assert.equal(unjustified("-- compat: ok\nDROP TABLE a.c;").length, 1, "a reason says something");
});

test("every migration since the check began is safe for the code before it, or says why", () => {
  for (const name of readdirSync(SCRIPTS).filter((n) => n.endsWith(".sql") && n.slice(0, 4) > LAST_UNCHECKED)) {
    const findings = unjustified(readFileSync(new URL(name, SCRIPTS), "utf8"));
    assert.deepEqual(findings, [], `${name}: see docs/runbooks/rollback.md, "Migrations"`);
  }
});

test("the check sees the one dropped column in the scripts before it", () => {
  const sql = readFileSync(new URL("0033_drop_plain_checkin_secret.sql", SCRIPTS), "utf8");
  assert.deepEqual(rules(sql), ["DROP COLUMN"]);
});
