// Board #686 W-2: the apps serve their own fonts. No page asks fonts.googleapis.com or fonts.gstatic.com, so Google
// is not a sub-processor of a first visit (the 2026-11-07 privacy finding) and there is one third party less.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const google = /fonts\.(googleapis|gstatic)\.com/;

/** What reaches a browser: the apps' sources, pages and public files, and the design system's CSS and preview. */
const shipped = ["apps/admin-web", "apps/client-web", "packages/design-system/css", "packages/design-system/docs"];
const skip = new Set(["node_modules", "dist", "coverage", "test-results"]);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(html|css|tsx?|jsx?|mjs|json|webmanifest|_headers)$/.test(name) || name === "_headers") yield path;
  }
}

test("no shipped file loads a font from Google Fonts", () => {
  const hits = [];
  for (const dir of shipped)
    for (const path of files(join(root, dir))) {
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (google.test(line)) hits.push(`${relative(root, path)}:${index + 1}`);
        });
    }
  assert.deepEqual(hits, [], `Google Fonts is still referenced:\n${hits.join("\n")}`);
});

test("every face fonts.css declares is a file in the design system's fonts folder", () => {
  const css = readFileSync(join(root, "packages/design-system/css/fonts.css"), "utf8");
  const urls = [...css.matchAll(/url\("\.\.\/fonts\/([^"]+)"\)/g)].map((match) => match[1]);
  assert.ok(urls.length > 0, "fonts.css declares no face");
  const present = new Set(readdirSync(join(root, "packages/design-system/fonts")));
  assert.deepEqual(
    urls.filter((file) => !present.has(file)),
    [],
  );
  assert.ok(present.has("OFL.txt"), "the fonts' licence goes with them");
  for (const family of ["Frank Ruhl Libre", "IBM Plex Sans Hebrew", "IBM Plex Mono", "Karantina"])
    assert.match(css, new RegExp(`font-family: "${family}"`), family);
});

test("the apps' Content-Security-Policy allows fonts and styles from the app only", () => {
  const source = readFileSync(join(root, "infrastructure/lib/edge/edge-stack.ts"), "utf8");
  assert.match(source, /"font-src 'self'"/);
  assert.match(source, /"style-src 'self' 'unsafe-inline'"/);
  assert.doesNotMatch(source, google);
});
