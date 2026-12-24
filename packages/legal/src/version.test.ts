// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { termsVersion } from "./version";

// The apps accept the version of the text they show, and the API refuses any version but its own (docs/43 section 2).
// Raise one alone and nobody can accept, so nobody gets in.
it("is the API's default version", () => {
  const file = "../../../backend/Tempo.Platform/Modules/Identity/Application/TermsService.cs";
  const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
  expect(/const string Default = "([^"]+)"/.exec(source)?.[1]).toBe(termsVersion);
});
