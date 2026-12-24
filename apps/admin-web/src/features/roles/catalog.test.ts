// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { permissionLabel } from "./catalog";

// The roles page is the owner's: a permission the API adds needs its name here, or the owner reads "people.import".
it("names every permission of the API in Hebrew", () => {
  const file = "../../../../../backend/Tempo.Platform/BuildingBlocks/Tenancy/Permissions.cs";
  const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
  const keys = [...source.matchAll(/const string \w+ = "([a-z.]+)"/g)].map((match) => match[1]!);
  expect(keys.length).toBeGreaterThan(30);
  expect(keys.filter((key) => !/[א-ת]/.test(permissionLabel(key)))).toEqual([]);
});
