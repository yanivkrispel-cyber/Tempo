#!/usr/bin/env node
/**
 * What broke in the apps (board #746, K3): the errors the apps reported to `POST /api/v1/client-errors`, counted per
 * app, route and message, from the API's log with CloudWatch Logs Insights. Read-only. The API scrubs emails, phones,
 * tokens and ids before it logs, but read the table before you paste it somewhere public.
 *
 * A run reads the whole window of the log: a day was 17 MB on dev in December 2026, against CloudWatch's free 5 GB
 * a month.
 *
 * Usage (needs logs:StartQuery and logs:GetQueryResults):
 *   node tools/scripts/client-errors-report.mjs [--profile tempo] [--hours 24] [--environment dev]
 */

import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

import { CLIENT_ERRORS_QUERY, formatClientErrors } from "./lib/client-errors.mjs";

const { values } = parseArgs({
  options: {
    profile: { type: "string", default: "tempo" },
    hours: { type: "string", default: "24" },
    environment: { type: "string", default: "dev" },
  },
});
const hours = Number(values.hours);
if (!(Number.isInteger(hours) && hours >= 1 && hours <= 720)) throw new Error("--hours must be a whole number from 1 to 720");

const aws = (args) =>
  JSON.parse(
    execFileSync("aws", ["logs", ...args, "--region", "eu-central-1", "--profile", values.profile, "--output", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }),
  );

const now = Math.floor(Date.now() / 1000);
const { queryId } = aws([
  "start-query",
  "--log-group-name", `/aws/lambda/tempo-${values.environment}-api`,
  "--start-time", String(now - hours * 3600),
  "--end-time", String(now),
  "--query-string", CLIENT_ERRORS_QUERY,
]);

for (let attempt = 0; attempt < 30; attempt++) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const { status, results } = aws(["get-query-results", "--query-id", queryId]);
  if (status === "Complete") {
    console.log(formatClientErrors(results, hours));
    process.exit(0);
  }
  if (status !== "Running" && status !== "Scheduled") throw new Error(`The query ended as ${status}.`);
}
throw new Error("The query did not finish in time; try fewer --hours.");
