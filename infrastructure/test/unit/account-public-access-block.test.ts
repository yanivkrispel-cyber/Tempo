import { Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { dev, prod } from "./helpers/synth";

/**
 * SR-28 (#566, board #667 K7, D-6): S3 Block Public Access on the whole account, not only per bucket. CloudFormation
 * has no resource for it, so the account baseline sets it through a custom resource on create and update. Deleting
 * the stack leaves it on: there is no onDelete.
 */
describe.each([
  ["dev", dev],
  ["prod", prod]
])("Account-level S3 Block Public Access (%s)", (_name, stage) => {
  const child = stage.node.findChild("AccountBaseline");
  if (!Stack.isStack(child)) throw new Error("AccountBaseline is not a Stack");
  const template = Template.fromStack(child);
  const calls = Object.values(template.findResources("Custom::AWS")).map((r) => ({
    create: JSON.stringify(r.Properties.Create ?? "").replace(/\\/g, ""),
    update: JSON.stringify(r.Properties.Update ?? "").replace(/\\/g, ""),
    remove: r.Properties.Delete
  }));
  const block = calls.filter((c) => c.create.includes('"action":"PutPublicAccessBlock"'));

  it("turns on all four settings for the account on create and on update", () => {
    expect(block).toHaveLength(1);
    for (const call of [block[0].create, block[0].update]) {
      expect(call).toContain('"service":"S3Control"');
      expect(call).toContain('"action":"PutPublicAccessBlock"');
      expect(call).toContain(
        '"PublicAccessBlockConfiguration":{"BlockPublicAcls":true,"IgnorePublicAcls":true,"BlockPublicPolicy":true,"RestrictPublicBuckets":true}'
      );
    }
  });

  it("never turns it off: no delete call", () => {
    expect(block[0]?.remove).toBeUndefined();
  });

  it("its function may only put the account's public access block", () => {
    const statements = Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
      (p) => p.Properties.PolicyDocument.Statement as Array<{ Action: string | string[] }>
    );
    const actions = statements.flatMap((s) => (Array.isArray(s.Action) ? s.Action : [s.Action]));
    expect(actions).toContain("s3:PutAccountPublicAccessBlock");
    expect(actions.filter((a) => a.startsWith("s3:") || a === "*")).toEqual(["s3:PutAccountPublicAccessBlock"]);
  });

  it("keeps its function's logs for a week, not forever", () => {
    template.hasResourceProperties("AWS::Logs::LogGroup", { RetentionInDays: 7 });
  });
});
