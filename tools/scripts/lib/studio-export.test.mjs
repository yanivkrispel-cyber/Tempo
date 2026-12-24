// node --test tools/scripts/lib/studio-export.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { fileNameFrom, findStudioBySlug, parseArgs, parseCounts } from "./studio-export.mjs";

const defaults = { out: ".", apiUrl: "https://api.example.com/" };

test("the slug is required and must look like a studio slug", () => {
  assert.deepEqual(parseArgs(["--slug", "e2e-n26-alpha"], defaults), { slug: "e2e-n26-alpha", out: ".", apiUrl: "https://api.example.com" });
  assert.equal(parseArgs(["--slug", "my-studio", "--out", "C:/exports"], defaults).out, "C:/exports");
  assert.throws(() => parseArgs([], defaults), /Usage/);
  assert.throws(() => parseArgs(["--slug", "../etc"], defaults), /Usage/);
});

test("the studio is found by slug across pages of the operator's list", async () => {
  const pages = {
    null: { items: [{ id: "a", slug: "first" }], nextBefore: "a" },
    a: { items: [{ id: "b", slug: "wanted" }], nextBefore: null },
  };
  const seen = [];
  const studio = await findStudioBySlug("wanted", async (before) => {
    seen.push(before);
    return pages[before];
  });
  assert.equal(studio.id, "b");
  assert.deepEqual(seen, [null, "a"]);
  assert.equal(await findStudioBySlug("missing", async (before) => pages[before]), null);
});

test("the file name comes from the header, and never as a path", () => {
  assert.equal(fileNameFrom('attachment; filename="tempo-export-my-studio-2026-12-25.zip"', "my-studio"), "tempo-export-my-studio-2026-12-25.zip");
  assert.equal(fileNameFrom('attachment; filename="../../evil.zip"', "my-studio"), "tempo-export-my-studio.zip");
  assert.equal(fileNameFrom(null, "my-studio"), "tempo-export-my-studio.zip");
});

test("the counts header reads as numbers", () => {
  assert.deepEqual(parseCounts("people=3;notes=0;bookings=12"), { people: 3, notes: 0, bookings: 12 });
  assert.deepEqual(parseCounts(undefined), {});
});
