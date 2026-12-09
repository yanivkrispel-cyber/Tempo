import { CfnAnomalyMonitor, CfnAnomalySubscription } from "aws-cdk-lib/aws-ce";
import { CfnBudget } from "aws-cdk-lib/aws-budgets";
import { RemovalPolicy, Stack, StackProps } from "aws-cdk-lib";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";
import { TempoEnvironmentConfig, firstCentAlertPercent, resourceName } from "../../config/environment-config";
import { applyStandardTags } from "../constructs/tagging";

export interface AccountBaselineStackProps extends StackProps {
  readonly config: TempoEnvironmentConfig;
}

/**
 * Account-wide cost baseline (ADR-0020, LLD sections 5/29). Deployed once
 * per AWS account. Cost Anomaly Detection requires Cost Explorer to already
 * be enabled on the account; if it is not, comment out the
 * CfnAnomalyMonitor/Subscription resources until it has been (this is a
 * one-time, non-CDK-automatable account setting).
 *
 * Account-level S3 Block Public Access (`s3control:PutPublicAccessBlock`) is
 * not a CloudFormation resource type, and no S3 bucket exists in this phase
 * anyway - every bucket this repo creates in a later phase must set its own
 * per-bucket `blockPublicAccess` (see lib/constructs/secure-bucket.ts, LLD
 * section 34.1), and the account-level setting should be added as a one-time
 * account setup step (or a custom resource) when the first bucket lands.
 */
export class AccountBaselineStack extends Stack {
  constructor(scope: Construct, id: string, props: AccountBaselineStackProps) {
    super(scope, id, props);
    const { config } = props;

    // ADR-0021: the budget exists to catch the first cent, not to cap spend.
    // One alert on any actual charge, one when the month is forecast to pass
    // the budget. Budgets without actions cost nothing.
    const alertSubscribers = [{ subscriptionType: "EMAIL", address: config.cost.alertEmail }];
    new CfnBudget(this, "MonthlyCostBudget", {
      budget: {
        budgetName: resourceName(config, "monthly-cost-budget"),
        budgetType: "COST",
        timeUnit: "MONTHLY",
        budgetLimit: {
          amount: config.cost.monthlyBudgetUsd,
          unit: "USD"
        }
      },
      notificationsWithSubscribers: [
        {
          notification: {
            notificationType: "ACTUAL",
            comparisonOperator: "GREATER_THAN",
            // $0.01 as a percent of the budget: CloudFormation rejects absolute thresholds below 0.1.
            threshold: firstCentAlertPercent(config.cost.monthlyBudgetUsd),
            thresholdType: "PERCENTAGE"
          },
          subscribers: alertSubscribers
        },
        {
          notification: {
            notificationType: "FORECASTED",
            comparisonOperator: "GREATER_THAN",
            threshold: 100,
            thresholdType: "PERCENTAGE"
          },
          subscribers: alertSubscribers
        }
      ]
    });

    // One AWS services monitor per account: reuse the account's own when it has one.
    const anomalyMonitorArn =
      config.cost.existingAnomalyMonitorArn ??
      new CfnAnomalyMonitor(this, "CostAnomalyMonitor", {
        monitorName: resourceName(config, "cost-anomaly-monitor"),
        monitorType: "DIMENSIONAL",
        monitorDimension: "SERVICE"
      }).attrMonitorArn;

    new CfnAnomalySubscription(this, "CostAnomalySubscription", {
      subscriptionName: resourceName(config, "cost-anomaly-subscription"),
      frequency: "DAILY",
      monitorArnList: [anomalyMonitorArn],
      subscribers: [{ type: "EMAIL", address: config.cost.alertEmail }],
      // Any anomaly with a total impact of $1 or more (ADR-0020 amendment).
      thresholdExpression: JSON.stringify({
        Dimensions: {
          Key: "ANOMALY_TOTAL_IMPACT_ABSOLUTE",
          Values: ["1"],
          MatchOptions: ["GREATER_THAN_OR_EQUAL"]
        }
      })
    });

    // SR-28: all four settings on for the whole account. Presigned uploads and the
    // private buckets are not affected; only public ACLs and public bucket policies are.
    const publicAccessBlockCall = {
      service: "S3Control",
      action: "PutPublicAccessBlock",
      parameters: {
        AccountId: this.account,
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          IgnorePublicAcls: true,
          BlockPublicPolicy: true,
          RestrictPublicBuckets: true
        }
      },
      physicalResourceId: PhysicalResourceId.of(`${this.account}-s3-account-public-access-block`)
    };
    new AwsCustomResource(this, "S3AccountPublicAccessBlock", {
      onCreate: publicAccessBlockCall,
      onUpdate: publicAccessBlockCall,
      // The action has no resource-level permissions: "*" is the account itself.
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({ actions: ["s3:PutAccountPublicAccessBlock"], resources: ["*"] })
      ]),
      installLatestAwsSdk: false,
      logGroup: new LogGroup(this, "S3AccountPublicAccessBlockLogs", {
        retention: RetentionDays.ONE_WEEK,
        removalPolicy: RemovalPolicy.DESTROY
      })
    });

    applyStandardTags(this, config, "account-baseline");
  }
}
