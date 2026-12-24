// node --test tools/scripts/lib/studio-export.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { fileNameFrom, findStudioBySlug, isInside, parseArgs, parseCounts } from "./studio-export.mjs";

const defaults = { env: {}, defaultApiUrl: "https://dev.example.com/" };

test("the slug and the output folder are required", () => {
  assert.deepEqual(parseArgs(["--slug", "e2e-n26-alpha", "--out", "C:/exports"], defaults), {
    slug: "e2e-n26-alpha",
    out: "C:/exports",
    apiUrl: "https://dev.example.com",
  });
  assert.throws(() => parseArgs(["--slug", "my-studio"], defaults), /--out/);
  assert.throws(() => parseArgs(["--slug", "my-studio", "--out", "--api-url"], defaults), /Usage/);
  assert.throws(() => parseArgs(["--out", "C:/exports"], defaults), /Usage/);
  assert.throws(() => parseArgs(["--slug", "../etc", "--out", "C:/exports"], defaults), /Usage/);
});

test("the API is --api-url, else API_BASE_URL, else the dev default, like the other scripts", () => {
  const base = ["--slug", "my-studio", "--out", "C:/exports"];
  assert.equal(parseArgs([...base, "--api-url", "https://api.example.com/"], defaults).apiUrl, "https://api.example.com");
  assert.equal(parseArgs(base, { ...defaults, env: { API_BASE_URL: "https://env.example.com" } }).apiUrl, "https://env.example.com");
  assert.equal(parseArgs(base, defaults).apiUrl, "https://dev.example.com");
});

test("an output folder inside the checkout is caught, also with another case on Windows", () => {
  assert.equal(isInside("C:/Dev/Tempo", "C:/Dev/Tempo", "win32"), true);
  assert.equal(isInside("C:/Dev/Tempo/exports", "C:/Dev/Tempo", "win32"), true);
  assert.equal(isInside("c:/dev/tempo/x", "C:/Dev/Tempo", "win32"), true);
  assert.equal(isInside("C:/Dev/Tempo-work/exports", "C:/Dev/Tempo", "win32"), false);
  assert.equal(isInside("C:/Dev", "C:/Dev/Tempo", "win32"), false);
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
