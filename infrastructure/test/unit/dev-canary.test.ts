import { Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { nextState } from "../../lambda/canary/state";
import { signedGetHeaders } from "../../lambda/canary/sigv4";
import { dev, prod } from "./helpers/synth";

function canaryStack(stage: typeof dev): Stack | undefined {
  const child = stage.node.tryFindChild("Canary");
  return child && Stack.isStack(child) ? child : undefined;
}

describe("Development canary (Wave Q, Q10)", () => {
  const stack = canaryStack(dev);
  if (!stack) throw new Error("dev has no Canary stack");
  const template = Template.fromStack(stack);

  it("exists in development only", () => {
    expect(canaryStack(prod)).toBeUndefined();
  });

  it("checks health every 5 minutes and signs in every hour", () => {
    const schedules = Object.values(template.findResources("AWS::Scheduler::Schedule")).map((s) => ({
      expression: s.Properties.ScheduleExpression,
      input: JSON.parse(s.Properties.Target.Input)
    }));
    expect(schedules).toEqual(
      expect.arrayContaining([
        { expression: "rate(5 minutes)", input: { mode: "health" } },
        { expression: "rate(1 hour)", input: { mode: "deep" } }
      ])
    );
    expect(schedules).toHaveLength(2);
  });

  it("alerts by email through SNS, with no CloudWatch alarm and no custom metric", () => {
    template.resourceCountIs("AWS::CloudWatch::Alarm", 0);
    template.hasResourceProperties("AWS::SNS::Subscription", { Protocol: "email" });
    const policies = JSON.stringify(template.findResources("AWS::IAM::Policy"));
    expect(policies).not.toContain("cloudwatch:PutMetricData");
  });

  it("grants only what the checks use, never on every resource", () => {
    const statements = Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
      (p) => p.Properties.PolicyDocument.Statement as Array<{ Action: string | string[]; Resource: unknown }>
    );
    const actions = statements.flatMap((s) => (Array.isArray(s.Action) ? s.Action : [s.Action]));
    expect(actions).toContain("cognito-idp:AdminInitiateAuth");
    expect(actions).toContain("sns:Publish");
    expect(actions).toContain("ssm:PutParameter");
    for (const statement of statements) {
      if (JSON.stringify(statement.Action).includes("xray:")) continue; // active tracing: no resource-level permissions
      expect(statement.Resource, JSON.stringify(statement.Action)).not.toEqual("*");
    }
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Action: "cognito-idp:AdminInitiateAuth", Resource: Match.objectLike({ "Fn::ImportValue": Match.anyValue() }) })
        ])
      }
    });
  });
});

describe("Zero-cost health check (January 2027)", () => {
  const stack = canaryStack(dev);
  if (!stack) throw new Error("dev has no Canary stack");
  const template = Template.fromStack(stack);

  it("calls the API function's Function URL, not API Gateway, and may invoke only that URL", () => {
    const fn = Object.values(template.findResources("AWS::Lambda::Function")).find(
      (f) => f.Properties.FunctionName === "tempo-dev-api-canary"
    );
    const variables = fn?.Properties.Environment.Variables;
    expect(JSON.stringify(variables.HEALTH_URL)).toContain("FunctionUrl");
    expect(JSON.stringify(variables.API_URL)).not.toContain("FunctionUrl");
    const statements = Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
      (p) => p.Properties.PolicyDocument.Statement as Array<{ Action: string | string[]; Resource: unknown }>
    );
    const invoke = statements.find((s) => JSON.stringify(s.Action).includes("lambda:InvokeFunctionUrl"));
    expect(invoke).toBeDefined();
    expect(JSON.stringify(invoke?.Resource)).toContain("ApiFunction");
  });

  it("signs with SigV4 for the lambda service (AWS test-suite key, fixed clock)", () => {
    const headers = signedGetHeaders(
      "https://abc.lambda-url.eu-central-1.on.aws/api/v1/health",
      { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", sessionToken: "token" },
      "eu-central-1",
      new Date("2027-01-02T03:04:05.678Z")
    );
    expect(headers["x-amz-date"]).toBe("20270102T030405Z");
    expect(headers["x-amz-security-token"]).toBe("token");
    expect(headers).not.toHaveProperty("host");
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20270102\/eu-central-1\/lambda\/aws4_request, SignedHeaders=host;x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$/
    );
  });
});

describe("Two of three failures (canary state)", () => {
  const at = "2026-10-15T15:00:00.000Z";

  it("stays quiet on one failure", () => {
    const first = nextState(undefined, false, at);
    expect(first).toMatchObject({ changed: false, failures: 1, state: { alerting: false } });
  });

  it("alerts on the second failure in three, once", () => {
    const one = nextState(undefined, false, at).state;
    const two = nextState(one, true, at).state;
    const three = nextState(two, false, at);
    expect(three).toMatchObject({ changed: true, failures: 2, state: { alerting: true, results: [false, true, false] } });
    expect(nextState(three.state, false, at)).toMatchObject({ changed: false, state: { alerting: true } });
  });

  it("recovers when fewer than two of the last three failed", () => {
    let state = nextState(nextState(undefined, false, at).state, false, at).state;
    state = nextState(state, true, at).state;
    const recovered = nextState(state, true, "2026-10-15T15:10:00.000Z");
    expect(recovered).toMatchObject({ changed: true, failures: 1, state: { alerting: false, since: "2026-10-15T15:10:00.000Z" } });
  });
});
