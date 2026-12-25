import type { BrowserContext } from "@playwright/test";

/** What a call answers: a body, or the name of the exception Cognito would give. */
export type CognitoAnswer = Record<string, unknown> | { error: string };

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

/** A made-up Cognito: each call (`InitiateAuth`, `GetUser`…) gets its answer from `answers`; `unknown` lists the rest. */
export async function serveCognito(context: BrowserContext) {
  const answers = new Map<string, CognitoAnswer>();
  const unknown: string[] = [];
  await context.route(/^https:\/\/cognito-idp\./, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    const call = (route.request().headers()["x-amz-target"] ?? "").split(".").pop()!;
    const answer = answers.get(call);
    if (!answer) unknown.push(call);
    const error = answer ? (answer as { error?: string }).error : "InvalidParameterException";
    return route.fulfill({
      status: error ? 400 : 200,
      headers: cors,
      contentType: "application/x-amz-json-1.1",
      body: JSON.stringify(error ? { __type: error } : answer),
    });
  });
  return { answers, unknown };
}
