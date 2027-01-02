"use strict";
/**
 * Signs a GET for the API function's Function URL (AWS_IAM) with Signature
 * Version 4, using node:crypto only, so the canary needs no SDK signer at run
 * time. A Function URL call is a Lambda invocation (in the always-free tier);
 * the same GET through API Gateway is billed per request, and this account has
 * no free tier for it (the December 2026 bill).
 */
const { createHash, createHmac } = require("node:crypto");

const sha256 = (value) => createHash("sha256").update(value, "utf8").digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value, "utf8").digest();

/** RFC 3986 encoding, as SigV4 wants it. */
const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Headers for a signed GET of `url`.
 * @param {string} url
 * @param {{ accessKeyId: string, secretAccessKey: string, sessionToken?: string }} credentials
 * @param {string} region
 * @param {Date} [now]
 */
function signedGetHeaders(url, credentials, region, now = new Date()) {
  const { host, pathname, searchParams } = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const headers = { host, "x-amz-date": amzDate };
  if (credentials.sessionToken) headers["x-amz-security-token"] = credentials.sessionToken;

  const names = Object.keys(headers).sort();
  const query = [...searchParams.entries()]
    .map(([k, v]) => [encode(k), encode(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalPath = pathname.split("/").map((part) => encode(decodeURIComponent(part))).join("/");
  const canonical = [
    "GET",
    canonicalPath,
    query,
    names.map((n) => `${n}:${headers[n]}\n`).join(""),
    names.join(";"),
    sha256("")
  ].join("\n");

  const scope = `${day}/${region}/lambda/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const signingKey = [region, "lambda", "aws4_request"].reduce(hmac, hmac(`AWS4${credentials.secretAccessKey}`, day));
  const signature = createHmac("sha256", signingKey).update(toSign, "utf8").digest("hex");

  // fetch sends the host header itself.
  const sent = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== "host"));
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`
  };
}

module.exports = { signedGetHeaders };
