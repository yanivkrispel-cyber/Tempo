// node --test tools/scripts/lib/client-errors.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CLIENT_ERRORS_QUERY, formatClientErrors } from "./client-errors.mjs";

const row = (fields) => Object.entries(fields).map(([field, value]) => ({ field, value }));

test("the query counts by the fields the API logs", () => {
  const endpoint = readFileSync(new URL("../../../backend/Tempo.Api/Endpoints/ClientErrorEndpoints.cs", import.meta.url), "utf8");
  assert.match(CLIENT_ERRORS_QUERY, /by App, Route, ErrorMessage/);
  for (const field of ["App", "Route", "ErrorMessage"]) assert.ok(endpoint.includes(`{${field}}`), field);
  assert.ok(endpoint.includes('"Version"'));
});

test("rows become a table, with the total and the time of the last report", () => {
  const text = formatClientErrors(
    [
      row({ App: "client-web", Route: "/s/:slug", ErrorMessage: "TypeError - x is undefined", reports: "3", version: "4f2a9c1", last: "2026-12-25 13:00:51.909", "@ptr": "p" }),
      row({ App: "admin-web", Route: "/", ErrorMessage: "boom", reports: "1", version: "dev", last: "2026-12-25 13:00:00.000" }),
    ],
    24,
  );
  assert.match(text, /^4 reports of 2 different errors in the last 24 hours$/m);
  assert.match(text, /^\| 3 \| client-web \| `\/s\/:slug` \| `TypeError - x is undefined` \| `4f2a9c1` \| 2026-12-25 13:00Z \|$/m);
  assert.doesNotMatch(text, /@ptr/);
});

test("a message is anybody's text: it can't break the table, colour the terminal or mention someone", () => {
  const text = formatClientErrors([row({ App: "client-web", Route: "/", ErrorMessage: "a|b\n`@someone` \u001b[31mred", reports: "1", version: "dev", last: "2026-12-25 13:00:00.000" })], 24);
  const line = text.split("\n").at(-1);
  assert.equal(line.match(/(?<!\\)\|/g).length, 7);
  assert.match(line, /`a\\\|b '@someone' {2}\[31mred`/);
});

test("no reports is said plainly", () => {
  assert.equal(formatClientErrors([], 24), "No client errors in the last 24 hours.");
});
