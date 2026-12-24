/**
 * Helpers for tools/scripts/studio-export.mjs (docs/43 section 4, board #708 K3): reading the arguments, finding a
 * studio by slug through the operator's list route, and reading the export's headers. Pure, so they run under node:test.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** `--slug <slug> [--out <dir>] [--api-url <url>]`; throws with a usage line on anything else. */
export function parseArgs(argv, defaults) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const slug = option("--slug");
  if (!slug || !SLUG.test(slug)) {
    throw new Error("Usage: node tools/scripts/studio-export.mjs --slug <slug> [--out <dir>] [--api-url <url>]");
  }
  return { slug, out: option("--out") ?? defaults.out, apiUrl: (option("--api-url") ?? defaults.apiUrl).replace(/\/+$/, "") };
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
