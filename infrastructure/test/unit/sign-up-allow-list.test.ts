import { Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { isAllowed, parseAllowList } from "../../lambda/sign-up-allow-list/allow-list";
import { dev, prod } from "./helpers/synth";
import { TempoStage } from "../../lib/tempo-stage";

const PARAMETER = "/tempo/dev/identity/sign-up-allow-list";

function identity(stage: TempoStage): Template {
  const child = stage.node.findChild("Identity");
  if (!Stack.isStack(child)) {
    throw new Error("Expected the Identity stack");
  }
  return Template.fromStack(child);
}

describe("Dev sign-up allow list (#97 option B, board #651 EV-4)", () => {
  const template = identity(dev);

  it("the dev customer pool runs a pre-sign-up trigger; the operator pool has none", () => {
    template.hasResourceProperties("AWS::Cognito::UserPool", {
      UserPoolName: "tempo-dev-users",
      LambdaConfig: { PreSignUp: Match.anyValue() }
    });
    template.hasResourceProperties("AWS::Cognito::UserPool", {
      UserPoolName: "tempo-dev-operators",
      LambdaConfig: Match.absent()
    });
  });

  it("pre-sign-up is the customer pool's only trigger, because the apps read every trigger error as a refused sign-up", () => {
    // packages/api-client/src/auth/cognitoSignIn.ts maps UserLambdaValidationException to sign_up_refused (#678, #693).
    // A second trigger (pre-token, custom message, ...) can throw that same error on sign-in: change that mapping first.
    const pools = Object.values(template.findResources("AWS::Cognito::UserPool"));
    const users = pools.find((pool) => pool.Properties.UserPoolName === "tempo-dev-users");
    expect(Object.keys(users?.Properties.LambdaConfig ?? {})).toEqual(["PreSignUp"]);
  });

  it("the trigger reads the list from SSM and may read only that parameter", () => {
    template.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "tempo-dev-sign-up-allow-list",
      Timeout: 5,
      Environment: { Variables: { ALLOW_LIST_PARAMETER: PARAMETER } }
    });
    const statements = Object.values(template.findResources("AWS::IAM::Policy"))
      .filter((policy) => JSON.stringify(policy.Properties.Roles).includes("SignUpAllowListFunction"))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement);
    expect(statements).toHaveLength(1);
    expect(statements[0].Action).toEqual(["ssm:DescribeParameters", "ssm:GetParameter", "ssm:GetParameterHistory", "ssm:GetParameters"]);
    expect(JSON.stringify(statements[0].Resource)).toContain(`:parameter${PARAMETER}`);
  });

  it("the list itself is not in the repo: the stack creates no parameter for it", () => {
    expect(JSON.stringify(template.findResources("AWS::SSM::Parameter"))).not.toContain("sign-up-allow-list");
  });

  it("production has no trigger", () => {
    const prodIdentity = identity(prod);
    expect(JSON.stringify(prodIdentity.findResources("AWS::Cognito::UserPool"))).not.toContain("PreSignUp");
    prodIdentity.resourcePropertiesCountIs("AWS::Lambda::Function", { FunctionName: "tempo-prod-sign-up-allow-list" }, 0);
  });
});

describe("Allow-list matching", () => {
  const entries = parseAllowList(" @Example.com,\nowner@studio.example.org  ,not-an-entry\n");

  it("reads addresses and @domains, case ignored, and skips the rest", () => {
    expect(entries).toEqual(["@example.com", "owner@studio.example.org"]);
  });

  it.each([
    ["e2e-p3-owner-abc@example.com", true],
    ["E2E-Member@EXAMPLE.COM", true],
    ["e2e-owner@sub.example.com", true],
    ["owner@studio.example.org", true],
    ["owner+tempo-1@studio.example.org", true],
    ["other@studio.example.org", false],
    ["someone@example.com.attacker.test", false],
    ["someone@notexample.com", false],
    ["owner@studio.example.org.attacker.test", false],
    ["@example.com", false],
    ["", false],
    [undefined, false]
  ])("%s is allowed: %s", (email, allowed) => {
    expect(isAllowed(email, entries)).toBe(allowed);
  });

  it("an empty or missing list refuses everyone", () => {
    expect(isAllowed("e2e@example.com", parseAllowList(undefined))).toBe(false);
    expect(isAllowed("e2e@example.com", parseAllowList(""))).toBe(false);
  });
});
