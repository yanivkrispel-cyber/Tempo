import { Stack } from "aws-cdk-lib";
import { ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Topic } from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import { Construct } from "constructs";

export interface AlarmTopicProps {
  readonly topicName: string;
  /** Subscribed to the topic when given; the address confirms by a link AWS sends. */
  readonly email?: string;
}

/**
 * A topic CloudWatch alarms can publish to. `enforceSSL` gives the topic a policy of its own, which replaces the
 * default one, so without this grant an alarm would fire and its message would be refused (found on board #746 K5).
 */
export function createAlarmTopic(scope: Construct, id: string, props: AlarmTopicProps): Topic {
  const topic = new Topic(scope, id, { topicName: props.topicName, enforceSSL: true });
  topic.grantPublish(
    new ServicePrincipal("cloudwatch.amazonaws.com", {
      conditions: { StringEquals: { "aws:SourceAccount": Stack.of(scope).account } }
    })
  );
  if (props.email) topic.addSubscription(new EmailSubscription(props.email));
  return topic;
}
