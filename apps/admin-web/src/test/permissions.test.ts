// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { permissionsFor } from "./permissions";

// A fixture that lags behind the API tests the "no access" page and passes: it hid Reports and Publish (board #708).
const file = "../../../../backend/Tempo.Platform/BuildingBlocks/Tenancy/Permissions.cs";
const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
const keys = new Map([...source.matchAll(/const string (\w+) = "([^"]+)"/g)].map((match) => [match[1]!, match[2]!]));

/** The permissions named between two marks of the source, as the API sends them. */
function named(from: RegExp, each: RegExp): string[] {
  const block = from.exec(source);
  expect(block, `${from} is still in Permissions.cs`).not.toBeNull();
  const names = [...block![1]!.matchAll(each)].map((match) => match[1]!);
  expect(
    names.filter((name) => !keys.has(name)),
    "every name has its constant",
  ).toEqual([]);
  return names.map((name) => keys.get(name)!).sort();
}

it("gives the owner every permission of the API's catalog", () => {
  const catalog = named(/ Catalog = new Dictionary<string, string>\s*\{([\s\S]*?)\n\s*\};/, /\[(\w+)\] = "/g);
  expect(catalog.length).toBeGreaterThan(30);
  expect([...permissionsFor.owner].sort()).toEqual(catalog);
});

it("gives staff what the API's staff role has", () => {
  const staff = named(/SystemRole Staff = new\([\s\S]*?\{([\s\S]*?)\}\);/, /Permissions\.(\w+)/g);
  expect(staff.length).toBeGreaterThan(5);
  expect([...permissionsFor.staff].sort()).toEqual(staff);
});
