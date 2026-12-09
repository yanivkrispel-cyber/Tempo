// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { studioSlugOf } from "./studioPath";

// The API answers 404 for a public path whose fixed segments are not lower-case (#560 D-5, CanonicalPathFilter), and
// API Gateway's public throttles match only the lower-case spelling. So no app may write an API path with an
// upper-case letter in a fixed segment. Parameters (`{slug}`, `${...}`) are values and are not checked here: a slug
// reaches a path only from the API's own data or from `/s/<slug>/`, which reads lower-case slugs only.
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const apiPath = /["'`](\/api\/v1\/[^"'`\s?#]*)/g;

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(path);
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.test\.(ts|tsx|js)$/.test(entry.name) ? [path] : [];
  });
}

/** The fixed part of a path: every `{param}` and `${...}` taken out. */
const fixedPart = (path: string) => path.replace(/\$\{[^}]*\}/g, "").replace(/\{[^}]*\}/g, "");

function upperCasePaths(files: string[]): string[] {
  return files.flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(apiPath)]
      .flatMap((match) => (match[1] ? [match[1]] : []))
      .filter((path) => /[A-Z]/.test(fixedPart(path)))
      .map((path) => `${relative(repoRoot, file).replaceAll("\\", "/")}: ${path}`),
  );
}

describe("the apps' API paths", () => {
  const apps = readdirSync(join(repoRoot, "apps"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(repoRoot, "apps", entry.name));
  const files = apps.flatMap((app) => [...sourceFiles(join(app, "src")), ...sourceFiles(join(app, "public"))]);

  it("are lower-case in every fixed segment, in both apps and the link-preview worker", () => {
    expect(files.some((file) => file.includes("admin-web"))).toBe(true);
    expect(files.some((file) => file.endsWith("_worker.js"))).toBe(true);
    const paths = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(apiPath)]);
    expect(paths.length).toBeGreaterThan(50);
    expect(upperCasePaths(files)).toEqual([]);
  });

  it("catches an upper-case segment, and leaves parameters alone", () => {
    expect(/[A-Z]/.test(fixedPart("/api/v1/PUBLIC/studios/{slug}"))).toBe(true);
    expect(/[A-Z]/.test(fixedPart("/api/v1/public/studios/{slug}/sessions/{sessionId}"))).toBe(false);
    expect(/[A-Z]/.test(fixedPart("/api/v1/organizations/${organizationId}/me"))).toBe(false);
  });

  it("never take a slug with an upper-case letter from the address bar", () => {
    expect(studioSlugOf("/s/Neshima/")).toBeNull();
    expect(studioSlugOf("/s/NESHIMA/c/1")).toBeNull();
  });
});
