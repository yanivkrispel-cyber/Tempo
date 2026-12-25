import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { e2eRoot } from "../../support/env";
import { buildEnv } from "../../support/mocked-console";

// A flag the published build sets and the mocked one does not hides whole screens from every mocked check: the member
// app's sign-in and the console's two-step setup went unchecked that way (board #708).
const workflow = readFileSync(join(e2eRoot, "..", "..", ".github", "workflows", "deploy-development.yml"), "utf8");

for (const app of ["admin-web", "client-web"] as const)
  test(`the mocked ${app} is built with the published flags`, () => {
    const step = new RegExp(`- name: Build ${app}\\r?\\n([\\s\\S]*?)\\r?\\n\\s*- name:`).exec(workflow)?.[1] ?? "";
    const published = [...step.matchAll(/^\s+(VITE_\w+): (.+?)\r?$/gm)].map(([, name, value]) => [name!, value!]);
    expect(published.length, `the "Build ${app}" step is still in deploy-development.yml`).toBeGreaterThan(2);
    const mocked = buildEnv(app);
    expect(Object.keys(mocked).sort()).toEqual(published.map(([name]) => name).sort());
    for (const [name, value] of published.filter(([, text]) => !text!.includes("${{")))
      expect(mocked[name!], name).toBe(value!.replaceAll('"', ""));
  });
