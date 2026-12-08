"use strict";
/**
 * Cognito pre-sign-up trigger of the dev customer pool (#97 option B, board #651 EV-4). The repo is public, so anyone
 * who finds the dev API could sign up and keep Neon awake; this lets a self sign-up through only when its address is
 * on the list in the SSM parameter ALLOW_LIST_PARAMETER (see allow-list.js for the format). The list lives only in
 * SSM, never in the repo. Admin-created users (the smoke user, the e2e and live-check members, the dev test users)
 * need IAM credentials and always pass. Addresses are never logged.
 */
const { SSMClient, GetParameterCommand } = require("@aws-sdk/client-ssm");
const { parseAllowList, isAllowed } = require("./allow-list");

const ssm = new SSMClient({});
const CACHE_MS = 60_000;
let cached;

async function entries() {
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return cached.entries;
  }
  try {
    const result = await ssm.send(new GetParameterCommand({ Name: process.env.ALLOW_LIST_PARAMETER }));
    cached = { at: Date.now(), entries: parseAllowList(result.Parameter?.Value) };
  } catch (error) {
    // No list (or no access) refuses every self sign-up rather than letting everyone in.
    console.log(JSON.stringify({ message: "allow list unreadable, refusing", error: error.name }));
    cached = { at: Date.now(), entries: [] };
  }
  return cached.entries;
}

exports.handler = async (event) => {
  if (event.triggerSource === "PreSignUp_AdminCreateUser") {
    return event;
  }
  if (isAllowed(event.request?.userAttributes?.email, await entries())) {
    return event;
  }
  console.log(JSON.stringify({ message: "sign-up refused", triggerSource: event.triggerSource }));
  throw new Error("Sign-up on the development environment is by invitation only.");
};
