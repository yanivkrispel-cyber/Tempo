/**
 * Helpers for tools/scripts/studio-export.mjs (docs/43 section 4, board #708 K3): reading the arguments, refusing an
 * output folder inside the git checkout, finding a studio by slug through the operator's list route, and reading the
 * export's headers. Pure, so they run under node:test.
 */

import { isAbsolute, relative, resolve } from "node:path";

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export const SUGGESTED_OUT = "C:\\Dev\\Tempo-work\\exports";

const USAGE = `Usage: node tools/scripts/studio-export.mjs --slug <slug> --out <folder outside the checkout, e.g. ${SUGGESTED_OUT}> [--api-url <url>]`;

/**
 * `--slug <slug> --out <dir> [--api-url <url>]`. The folder is required: the archive holds every member's personal
 * data, so it never lands somewhere by default. The API follows the other scripts: --api-url, else API_BASE_URL, else
 * the dev API (the caller prints which). Throws with the usage line on anything else.
 */
export function parseArgs(argv, { env = {}, defaultApiUrl }) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const slug = option("--slug");
  const out = option("--out");
  if (!slug || !SLUG.test(slug) || !out || out.startsWith("--")) throw new Error(USAGE);
  const apiUrl = (option("--api-url") ?? env.API_BASE_URL ?? defaultApiUrl).replace(/\/+$/, "");
  return { slug, out, apiUrl };
}

/** True when `dir` is `root` or inside it; Windows paths compare without case. */
export function isInside(dir, root, platform = process.platform) {
  const norm = (p) => (platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  const rel = relative(norm(root), norm(dir));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Walks the pages of GET /platform/organizations until the slug is found. `fetchPage(before)` returns the parsed
 * `{ items, nextBefore }`. Returns the studio or null.
 */
export async function findStudioBySlug(slug, fetchPage) {
  let before = null;
  do {
    const page = await fetchPage(before);
    const studio = (page.items ?? []).find((s) => s.slug === slug);
    if (studio) return studio;
    before = page.nextBefore ?? null;
  } while (before);
  return null;
}

/** The file name from `attachment; filename="…"`; only a plain name is accepted, never a path. */
export function fileNameFrom(disposition, slug) {
  const match = /filename="([^"]+)"/.exec(disposition ?? "");
  const name = match?.[1];
  return name && /^[A-Za-z0-9._-]+\.zip$/.test(name) ? name : `tempo-export-${slug}.zip`;
}

/** `people=3;notes=1` as an object of numbers. */
export function parseCounts(header) {
  const counts = {};
  for (const part of (header ?? "").split(";")) {
    const [name, value] = part.split("=");
    if (name && /^\d+$/.test(value ?? "")) counts[name.trim()] = Number(value);
  }
  return counts;
}
