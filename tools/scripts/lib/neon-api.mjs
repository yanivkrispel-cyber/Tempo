/**
 * What the backup and the restore-from-dump drill need from Neon (board #746 K2): the API with the key from SSM, a
 * branch's connection, and SQL over HTTP. Keys and connection strings stay in memory; nothing here prints one.
 */
import { execFileSync } from "node:child_process";

import { waitForOperations } from "./neon-branch.mjs";

const NEON_API = "https://console.neon.tech/api/v2";
const ENVIRONMENTS = ["dev", "stg", "prod"];
const DEFAULT_PROJECT = { dev: "wild-darkness-22822656" };

export function neonProject({ environment = "dev", project, profile = "tempo", region = "eu-central-1" } = {}) {
  if (!ENVIRONMENTS.includes(environment)) throw new Error(`unknown environment ${environment}; one of ${ENVIRONMENTS.join(", ")}`);
  const projectId = project ?? DEFAULT_PROJECT[environment];
  if (!projectId) throw new Error(`no Neon project known for environment ${environment}; pass --project`);
  const name = `/tempo/${environment}/neon/api-key`;
  const query = ["ssm", "get-parameter", "--name", name, "--with-decryption", "--output", "json"];
  const apiKey = JSON.parse(
    execFileSync("aws", [...query, "--region", region, "--profile", profile], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  ).Parameter.Value;

  async function call(method, path = "", body) {
    const response = await fetch(`${NEON_API}/projects/${projectId}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Neon API ${method} ${path || "/"} → ${response.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }

  return {
    id: projectId,
    call,
    wait: (operations) => waitForOperations(async (id) => (await call("GET", `/operations/${id}`)).operation, operations),
    async mainBranch() {
      const { branches } = await call("GET", "/branches");
      const main = branches.find((branch) => branch.default);
      if (!main) throw new Error("no default branch found");
      return main;
    },
    /** The direct endpoint as the owner role; pg_dump and pg_restore need a session, which the pooler doesn't keep. */
    async connectionUri(branchId, database = "neondb") {
      const role = "role_name=neondb_owner&pooled=false";
      return (await call("GET", `/connection_uri?branch_id=${branchId}&database_name=${database}&${role}`)).uri;
    },
  };
}

/** One statement over Neon's SQL-over-HTTP endpoint; the connection string goes in a header. */
export async function sql(connectionUri, query) {
  const host = new URL(connectionUri).hostname;
  const response = await fetch(`https://${host}/sql`, {
    method: "POST",
    headers: { "Neon-Connection-String": connectionUri, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`SQL on ${host} → ${response.status} ${String(body.message).slice(0, 300)}`);
  return body.rows;
}
