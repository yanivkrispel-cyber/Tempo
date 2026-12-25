import { createRequire } from "node:module";
import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import cdkJson from "../../cdk.json";
import developmentConfig from "../../config/development";
import productionConfig from "../../config/production";
import stagingConfig from "../../config/staging";
import { TempoEnvironmentConfig, validateEnvironmentConfig } from "../../config/environment-config";
import { TempoStage } from "../../lib/tempo-stage";
import { dev, prod } from "./helpers/synth";

const withPilotAlarms: TempoEnvironmentConfig = {
  ...developmentConfig,
  observability: { ...developmentConfig.observability, pilotAlarmsEnabled: true }
};
const app = new App({ context: cdkJson.context });
const pilot = new TempoStage(app, "TestTempoPilot", { config: withPilotAlarms, buildVersion: "test-sha" });

const stacks = (stage: TempoStage): Stack[] => stage.node.findAll().filter(Stack.isStack);
const resources = (stage: TempoStage, type: string) =>
  stacks(stage).flatMap((stack) => Object.values(Template.fromStack(stack).findResources(type)).map((r) => r.Properties));
const alarm = (name: string) => {
  const found = resources(pilot, "AWS::CloudWatch::Alarm").find((a) => a.AlarmName === `tempo-dev-${name}`);
  if (!found) throw new Error(`no alarm ${name}`);
  return found;
};

describe("Pilot alarms (board #746 K5)", () => {
  it("are off on development, which then has no alarm and no alarm topic", () => {
    expect(developmentConfig.observability.pilotAlarmsEnabled).toBe(false);
    expect(resources(dev, "AWS::CloudWatch::Alarm")).toEqual([]);
    expect(resources(dev, "AWS::SNS::Topic").map((t) => t.TopicName)).toEqual(["tempo-dev-api-canary"]);
  });

  it("are four, and stay inside the free tier: ten standard-resolution alarm metrics", () => {
    const alarms = resources(pilot, "AWS::CloudWatch::Alarm");
    expect(alarms.map((a) => a.AlarmName).sort()).toEqual([
      "tempo-dev-api-5xx-rate",
      "tempo-dev-canary-failure",
      "tempo-dev-lambda-throttles",
      "tempo-dev-neon-usage-check"
    ]);
    // An alarm on a formula is billed for every metric in it, so what counts is metrics, not alarms.
    const metrics = alarms.reduce((sum, a) => sum + (a.Metrics?.length ?? 1), 0);
    expect(metrics).toBeLessThanOrEqual(10);
    for (const a of alarms) expect(a.Period, a.AlarmName).toBeGreaterThanOrEqual(60);
  });

  it("the 5xx rate needs two bad periods of three, so one failed request on a quiet night is not an alarm", () => {
    expect(alarm("api-5xx-rate")).toMatchObject({
      Namespace: "AWS/ApiGateway",
      MetricName: "5xx",
      Statistic: "Average",
      Threshold: 0.05,
      Period: 300,
      EvaluationPeriods: 3,
      DatapointsToAlarm: 2,
      TreatMissingData: "notBreaching"
    });
  });

  it("a failing check stays in alarm until its next run: the window is longer than the interval", () => {
    const covered = (name: string) => alarm(name).Period * alarm(name).EvaluationPeriods;
    expect(alarm("canary-failure")).toMatchObject({ MetricName: "Errors", DatapointsToAlarm: 1 });
    expect(alarm("canary-failure").Dimensions).toEqual([{ Name: "FunctionName", Value: "tempo-dev-api-canary" }]);
    expect(covered("canary-failure")).toBeGreaterThan(3600);
    expect(alarm("neon-usage-check").Dimensions).toEqual([{ Name: "FunctionName", Value: "tempo-dev-neon-usage" }]);
    expect(covered("neon-usage-check")).toBeGreaterThan(6 * 3600);
    // CloudWatch refuses an alarm that looks back more than a day.
    expect(covered("neon-usage-check")).toBeLessThanOrEqual(86400);
  });

  it("all go to one topic, which has no subscription yet (Q-4)", () => {
    const topics = resources(pilot, "AWS::SNS::Topic").map((t) => t.TopicName);
    expect(topics.sort()).toEqual(["tempo-dev-alarms", "tempo-dev-api-canary"]);
    const actions = resources(pilot, "AWS::CloudWatch::Alarm").map((a) => JSON.stringify(a.AlarmActions));
    expect(new Set(actions).size).toBe(1);
    expect(actions[0]).toContain("AlarmTopic");
    // Only the canary's own email, which development has today.
    expect(resources(pilot, "AWS::SNS::Subscription")).toHaveLength(1);
    expect(resources(dev, "AWS::SNS::Subscription")).toHaveLength(1);
  });

  it("the canary fails its run while it is alerting, only where the alarm exists", () => {
    const flag = (stage: TempoStage) =>
      resources(stage, "AWS::Lambda::Function").find((f) => f.FunctionName === "tempo-dev-api-canary")?.Environment.Variables.FAIL_WHEN_ALERTING;
    expect(flag(pilot)).toBe("true");
    expect(flag(dev)).toBeUndefined();
  });

  it("go off before production is there: the ten free alarms are shared by the whole organization", () => {
    // Production's config always has its ten on, so what tells is its account: a placeholder until it is provisioned.
    const ready = (config: TempoEnvironmentConfig) => !/^0+$/.test(config.accountId);
    const sharesTheFreeTier = (development: TempoEnvironmentConfig, others: TempoEnvironmentConfig[]) =>
      !development.observability.pilotAlarmsEnabled || !others.some((other) => ready(other) && other.observability.alarmsEnabled);

    expect(sharesTheFreeTier(developmentConfig, [stagingConfig, productionConfig])).toBe(true);
    // The check itself: with the flag on, it holds today and stops holding on the day production gets its account.
    expect(sharesTheFreeTier(withPilotAlarms, [stagingConfig, productionConfig])).toBe(true);
    expect(sharesTheFreeTier(withPilotAlarms, [{ ...productionConfig, accountId: "111111111111" }])).toBe(false);
  });

  it("cannot be on together with the full set, or without the canary", () => {
    const observability = { ...productionConfig.observability, pilotAlarmsEnabled: true };
    expect(() => validateEnvironmentConfig({ ...productionConfig, observability })).toThrow(/pilotAlarmsEnabled/);
    const featureFlags = { ...withPilotAlarms.featureFlags, enableDevCanary: false };
    expect(() => validateEnvironmentConfig({ ...withPilotAlarms, featureFlags })).toThrow(/enableDevCanary/);
  });
});

describe("Alarm topics", () => {
  it.each([
    ["the pilot", pilot],
    ["production", prod]
  ])("%s: every topic an alarm uses lets CloudWatch publish", (_, stage) => {
    // enforceSSL gives a topic its own policy, and that replaces the default one CloudWatch relies on.
    let checked = 0;
    for (const stack of stacks(stage)) {
      const template = Template.fromStack(stack);
      const alarms = JSON.stringify(Object.values(template.findResources("AWS::CloudWatch::Alarm")).map((a) => a.Properties.AlarmActions));
      for (const id of Object.keys(template.findResources("AWS::SNS::Topic")).filter((topic) => alarms.includes(topic))) {
        checked += 1;
        const statements = Object.values(template.findResources("AWS::SNS::TopicPolicy"))
          .filter((policy) => JSON.stringify(policy.Properties.Topics).includes(id))
          .flatMap((policy) => policy.Properties.PolicyDocument.Statement);
        expect(statements, id).toContainEqual(
          expect.objectContaining({
            Effect: "Allow",
            Action: "sns:Publish",
            Principal: { Service: "cloudwatch.amazonaws.com" },
            Condition: { StringEquals: { "aws:SourceAccount": stage === prod ? productionConfig.accountId : developmentConfig.accountId } }
          })
        );
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("The canary's run (handler)", () => {
  const load = createRequire(__filename);
  const sent: string[] = [];
  let stored: string;

  /** The handler with the AWS clients replaced; the SDK exists only in the Lambda runtime. */
  function handler(): (event: object) => Promise<{ alerting: boolean }> {
    const Module = load("node:module");
    const original = Module._load;
    class Client {
      async send(command: { kind: string; input: { Value?: string } }) {
        sent.push(command.kind);
        if (command.kind === "put") stored = command.input.Value ?? "";
        return { Parameter: { Value: stored } };
      }
    }
    const command = (kind: string) =>
      class {
        readonly kind = kind;
        constructor(readonly input: object) {}
      };
    Module._load = (name: string, ...rest: unknown[]) =>
      name.startsWith("@aws-sdk/")
        ? {
            SSMClient: Client,
            SNSClient: Client,
            CognitoIdentityProviderClient: Client,
            GetParameterCommand: command("get"),
            PutParameterCommand: command("put"),
            PublishCommand: command("publish"),
            AdminInitiateAuthCommand: command("sign-in")
          }
        : original(name, ...rest);
    try {
      const file = load.resolve("../../lambda/canary/index.js");
      delete load.cache[file];
      return load(file).handler;
    } finally {
      Module._load = original;
    }
  }

  beforeEach(() => {
    sent.length = 0;
    stored = JSON.stringify({ results: [false], alerting: false });
    vi.stubGlobal("fetch", async () => ({ status: 503 }));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("with the alarm on, saves the state and emails first, then fails the run", async () => {
    vi.stubEnv("FAIL_WHEN_ALERTING", "true");
    await expect(handler()({ mode: "health" })).rejects.toThrow(/health is failing/);
    expect(sent).toEqual(["get", "put", "publish"]);
    expect(JSON.parse(stored)).toMatchObject({ alerting: true });
  });

  it("with the alarm on, one failure of three does not fail the run", async () => {
    vi.stubEnv("FAIL_WHEN_ALERTING", "true");
    stored = JSON.stringify({ results: [true, true], alerting: false });
    await expect(handler()({ mode: "health" })).resolves.toMatchObject({ alerting: false });
  });

  it("without it, answers as today", async () => {
    await expect(handler()({ mode: "health" })).resolves.toMatchObject({ alerting: true });
  });
});
