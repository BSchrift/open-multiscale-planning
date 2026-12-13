import { Duration, Names, Stack } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, Metric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import type { IAlarm, IAlarmAction } from 'aws-cdk-lib/aws-cloudwatch';
import { CfnRule, EventBus, Rule } from 'aws-cdk-lib/aws-events';
import type { IRuleTarget } from 'aws-cdk-lib/aws-events';
import { EventBus as EventBusTarget } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Schedule, ScheduleExpression, ScheduleTargetInput } from 'aws-cdk-lib/aws-scheduler';
import { Universal } from 'aws-cdk-lib/aws-scheduler-targets';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import { TimeZone } from 'aws-cdk-lib';
import { Construct } from 'constructs';

// What an app account adds to send its alarms to the central paging bus, in the ops account that alone talks to the
// pager. A copy of the ops repo's file, with its tests: that repo is private, and this one can't install from it.
// shortcut: copied rather than installed, share it as a package once a third app needs it.

/** The test alarm in every account on the paging path. The pager always sends it to the silent test integration. */
export const PAGING_SMOKE = 'PagingSmoke';
export const ALARM_STATE_CHANGE = 'CloudWatch Alarm State Change';

export interface PagingLinkProps {
  /** The central paging bus, in the ops account. It takes events only from the accounts listed there. */
  busArn: string;
  /** The alarms that page. Only a prod account pages anyone; the pager sends any other's to its silent test route. */
  alarms: IAlarm[];
  /** Where the link's own alarms go when delivery fails: the app's existing alarm topic. */
  alarmAction: IAlarmAction;
}

/**
 * Forwards the named alarms, whenever one goes to ALARM or back to OK, to the paging bus, keeping in a dead-letter queue
 * what it can't deliver. It also adds the account's PagingSmoke alarm, which two schedules set to ALARM and back to OK
 * each morning, so a broken hop pages within a day even if the app doesn't release. One per account: alarm names are
 * unique in an account.
 */
export class PagingLink extends Construct {
  readonly smoke: Alarm;

  constructor(scope: Construct, id: string, props: PagingLinkProps) {
    super(scope, id);
    const stack = Stack.of(this);
    this.smoke = pagingSmokeAlarm(this);

    // Named, so that the role can trust this rule by its ARN without depending on the rule, which depends on it.
    const ruleName = Names.uniqueResourceName(this, { maxLength: 64 });
    const role = new Role(this, 'Role', {
      assumedBy: new ServicePrincipal('events.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': stack.account, 'aws:SourceArn': stack.formatArn({ service: 'events', resource: 'rule', resourceName: ruleName }) } },
      }),
    });
    const queue = deadLetterQueue(this, 'DeadLetters');
    const rule = new Rule(this, 'Rule', {
      ruleName,
      // CloudWatch sends these on every state change, whatever actions the alarm has.
      eventPattern: {
        source: ['aws.cloudwatch'],
        detailType: [ALARM_STATE_CHANGE],
        resources: [...props.alarms, this.smoke].map((alarm) => alarm.alarmArn),
        detail: { state: { value: ['ALARM', 'OK'] } },
      },
      // The target adds the role's one permission, events:PutEvents on the bus.
      targets: [withDeadLetters(new EventBusTarget(EventBus.fromEventBusArn(this, 'Bus', props.busArn), { role }), queue)],
    });

    // Rules on the default bus report under their name alone.
    const failed = new Metric({ namespace: 'AWS/Events', metricName: 'FailedInvocations', dimensionsMap: { RuleName: rule.ruleName }, statistic: 'Sum', period: Duration.minutes(5) });
    for (const alarm of [
      anyAtAll(this, 'FailedInvocations', failed, "The paging link couldn't put an alarm event on the paging bus."),
      anyAtAll(this, 'DeadLettersAlarm', queued(queue), 'An alarm event never reached the paging bus, and waits in the dead-letter queue.'),
    ]) {
      alarm.addAlarmAction(props.alarmAction);
    }

    const setSmoke = (state: 'ALARM' | 'OK', minute: string) => new Schedule(this, `Smoke${state}`, {
      schedule: ScheduleExpression.cron({ hour: '9', minute, timeZone: TimeZone.AMERICA_LOS_ANGELES }),
      target: new Universal({
        service: 'cloudwatch',
        action: 'setAlarmState',
        input: ScheduleTargetInput.fromObject({ AlarmName: this.smoke.alarmName, StateValue: state, StateReason: 'The daily paging check' }),
        policyStatements: [new PolicyStatement({ actions: ['cloudwatch:SetAlarmState'], resources: [this.smoke.alarmArn] })],
      }),
    });
    setSmoke('ALARM', '0');
    setSmoke('OK', '5');
  }
}

/** An alarm with no metric data, so that only SetAlarmState moves it, and it stays where that leaves it. */
export function pagingSmokeAlarm(scope: Construct): Alarm {
  return new Alarm(scope, PAGING_SMOKE, {
    alarmName: PAGING_SMOKE,
    alarmDescription: 'Set to ALARM and back to OK to send a test page down the paging path, to the silent test integration.',
    metric: new Metric({ namespace: 'Paging', metricName: 'PagingSmokeHasNoData', period: Duration.hours(1) }),
    threshold: 1,
    evaluationPeriods: 1,
    treatMissingData: TreatMissingData.IGNORE,
  });
}

/**
 * Wraps a rule's target so that the events EventBridge can't deliver, once its retries run out, go to queue rather than
 * being dropped. Only that rule, in this account, may send to it.
 */
export function withDeadLetters(target: IRuleTarget, queue: IQueue): IRuleTarget {
  return {
    bind(rule, id) {
      queue.addToResourcePolicy(new PolicyStatement({
        principals: [new ServicePrincipal('events.amazonaws.com')],
        actions: ['sqs:SendMessage'],
        resources: [queue.queueArn],
        conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(rule).account }, ArnEquals: { 'aws:SourceArn': CfnRule.arnForRule(rule) } },
      }));
      return { ...target.bind(rule, id), deadLetterConfig: { arn: queue.queueArn } };
    },
  };
}

export function deadLetterQueue(scope: Construct, id: string): Queue {
  return new Queue(scope, id, { retentionPeriod: Duration.days(14), enforceSSL: true });
}

export function queued(queue: IQueue): Metric {
  return queue.metricApproximateNumberOfMessagesVisible({ statistic: 'Maximum', period: Duration.minutes(5) });
}

/** Fires on one or more in five minutes. */
export function anyAtAll(scope: Construct, id: string, metric: Metric, alarmDescription: string): Alarm {
  return new Alarm(scope, id, {
    metric,
    alarmDescription,
    threshold: 1,
    evaluationPeriods: 1,
    comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    treatMissingData: TreatMissingData.NOT_BREACHING,
  });
}
