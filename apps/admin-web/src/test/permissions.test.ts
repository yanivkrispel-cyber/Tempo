// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { permissionsFor } from "./permissions";

// A fixture that lags behind the API tests the "no access" page and passes: it hid Reports and Publish (board #708).
const file = "../../../../backend/Tempo.Platform/BuildingBlocks/Tenancy/Permissions.cs";
const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
const keys = new Map([...source.matchAll(/const string (\w+) = "([^"]+)"/g)].map((match) => [match[1]!, match[2]!]));

it("gives the owner every permission of the API", () => {
  expect(keys.size).toBeGreaterThan(30);
  expect([...permissionsFor.owner].sort()).toEqual([...keys.values()].sort());
});

it("gives staff what the API's staff role has", () => {
  const role = /SystemRole Staff = new\([\s\S]*?\{([\s\S]*?)\}\);/.exec(source)![1]!;
  const staff = [...role.matchAll(/Permissions\.(\w+)/g)].map((match) => keys.get(match[1]!)!);
  expect(staff.length).toBeGreaterThan(5);
  expect([...permissionsFor.staff].sort()).toEqual(staff.sort());
});
