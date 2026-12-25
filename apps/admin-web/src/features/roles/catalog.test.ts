// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { permissionLabel } from "./catalog";

// The roles page is the owner's: a permission the API adds needs its name here, or the owner reads "people.import".
it("names every permission of the API in Hebrew", () => {
  const file = "../../../../../backend/Tempo.Platform/BuildingBlocks/Tenancy/Permissions.cs";
  const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
  const keys = [...source.matchAll(/const string \w+ = "([^"]+)"/g)].map((match) => match[1]!);
  expect(keys.length).toBeGreaterThan(30);
  expect(keys.filter((key) => !/[א-ת]/.test(permissionLabel(key)))).toEqual([]);
});

// What an owner gives away with a role: the name must not say less than the server's own description.
it.each([
  ["health.view", "אישור רפואי"],
  ["bookings.manage", "רשימת הנרשמים"],
  ["people.manage", "קשרי משפחה"],
  ["marketing.publish", "סטורי"],
  ["marketing.publish.own", "סטורי"],
  ["schedule.manage", "כללי ההרשמה"],
  ["roles.manage", "מתן כל תפקיד חוץ מבעלים"],
])("%s names all it allows", (key, words) => {
  expect(permissionLabel(key)).toContain(words);
});
