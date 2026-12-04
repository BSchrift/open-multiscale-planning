import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { App, Duration, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Alarm, Metric } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { PagingLink } from '../lib/paging-link.ts';

// A copy of the central paging repo's tests for lib/paging-link.ts, kept with it. An app account's stack, as prod adds
// the link: one alarm that pages, and its alarm topic.
const busArn = 'arn:aws:events:us-west-2:210987654321:event-bus/paging';
function build() {
  const stack = new Stack(new App(), 'App', { env: { account: '222222222222', region: 'us-west-2' } });
  const topic = new Topic(stack, 'AlarmTopic');
  const alarm = new Alarm(stack, 'Api5xxRate', {
    alarmName: 'Api5xxRate',
    metric: new Metric({ namespace: 'App', metricName: 'Errors', period: Duration.minutes(5) }),
    threshold: 1,
    evaluationPeriods: 1,
  });
  new PagingLink(stack, 'PagingLink', { busArn, alarms: [alarm], alarmAction: new SnsAction(topic) });
  const template = Template.fromStack(stack).toJSON();
  const all = template.Resources as Record<string, { Type: string; Properties: Record<string, any> }>;
  const ofType = (type: string) => Object.entries(all).filter(([, r]) => r.Type === type);
  const one = (type: string) => {
    const found = ofType(type);
    assert.equal(found.length, 1, `${found.length} of ${type}`);
    return found[0];
  };
  const logicalId = (type: string, prefix: string) => {
    const hit = ofType(type).find(([id]) => id.startsWith(prefix));
    assert.ok(hit, `no ${type} ${prefix}`);
    return hit[0];
  };
  return { all, ofType, one, logicalId };
}

const arn = (rest: string) => ({ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, rest]] });

describe('PagingLink', () => {
  it('forwards each chosen alarm and its own PagingSmoke, going to ALARM or OK, to the paging bus', () => {
    const { one, logicalId } = build();
    const [, rule] = one('AWS::Events::Rule');
    assert.equal(rule.Properties.EventBusName, undefined, 'the default bus, where CloudWatch puts its events');
    assert.deepEqual(rule.Properties.EventPattern, {
      source: ['aws.cloudwatch'],
      'detail-type': ['CloudWatch Alarm State Change'],
      resources: [{ 'Fn::GetAtt': [logicalId('AWS::CloudWatch::Alarm', 'Api5xxRate'), 'Arn'] }, { 'Fn::GetAtt': [logicalId('AWS::CloudWatch::Alarm', 'PagingLinkPagingSmoke'), 'Arn'] }],
      detail: { state: { value: ['ALARM', 'OK'] } },
    });
    const [target] = rule.Properties.Targets;
    assert.equal(target.Arn, busArn);
  });

  it("puts events on the bus with a role that only this rule's events can use, and only for that", () => {
    const { all, one, ofType } = build();
    const [, rule] = one('AWS::Events::Rule');
    const [target] = rule.Properties.Targets;
    const roleId = target.RoleArn['Fn::GetAtt'][0];
    const trust = all[roleId].Properties.AssumeRolePolicyDocument.Statement;
    assert.deepEqual(trust, [{
      Action: 'sts:AssumeRole',
      Effect: 'Allow',
      Principal: { Service: 'events.amazonaws.com' },
      Condition: { StringEquals: { 'aws:SourceAccount': '222222222222', 'aws:SourceArn': arn(`:events:us-west-2:222222222222:rule/${rule.Properties.Name}`) } },
    }]);
    const statements = ofType('AWS::IAM::Policy')
      .filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === roleId))
      .flatMap(([, p]) => p.Properties.PolicyDocument.Statement);
    assert.deepEqual(statements, [{ Action: 'events:PutEvents', Effect: 'Allow', Resource: busArn }]);
    assert.equal(all[roleId].Properties.Policies, undefined);
    assert.equal(all[roleId].Properties.ManagedPolicyArns, undefined);
  });

  it('keeps what the bus refuses in a dead-letter queue only this rule can send to', () => {
    const { one } = build();
    const [ruleId, rule] = one('AWS::Events::Rule');
    const [queueId] = one('AWS::SQS::Queue');
    assert.deepEqual(rule.Properties.Targets[0].DeadLetterConfig, { Arn: { 'Fn::GetAtt': [queueId, 'Arn'] } });
    const [, queuePolicy] = one('AWS::SQS::QueuePolicy');
    const sends = queuePolicy.Properties.PolicyDocument.Statement.filter((s: any) => s.Effect === 'Allow');
    assert.deepEqual(sends, [{
      Action: 'sqs:SendMessage',
      Effect: 'Allow',
      Principal: { Service: 'events.amazonaws.com' },
      Resource: { 'Fn::GetAtt': [queueId, 'Arn'] },
      Condition: { StringEquals: { 'aws:SourceAccount': '222222222222' }, ArnEquals: { 'aws:SourceArn': { 'Fn::GetAtt': [ruleId, 'Arn'] } } },
    }]);
  });

  it("alarms on failed deliveries and on the dead-letter queue, to the app's alarm topic", () => {
    const { ofType, logicalId } = build();
    const own = ofType('AWS::CloudWatch::Alarm').filter(([id]) => /PagingLink(FailedInvocations|DeadLetters)/.test(id));
    assert.equal(own.length, 2);
    const topic = { Ref: logicalId('AWS::SNS::Topic', 'AlarmTopic') };
    for (const [, alarm] of own) assert.deepEqual(alarm.Properties.AlarmActions, [topic]);
    const failed = own.find(([, a]) => a.Properties.MetricName === 'FailedInvocations')![1].Properties;
    assert.equal(failed.Namespace, 'AWS/Events');
    // Rules on the default bus report under their name alone.
    assert.deepEqual(failed.Dimensions, [{ Name: 'RuleName', Value: { Ref: logicalId('AWS::Events::Rule', 'PagingLinkRule') } }]);
    const queued = own.find(([, a]) => a.Properties.MetricName === 'ApproximateNumberOfMessagesVisible')![1].Properties;
    assert.deepEqual(queued.Dimensions, [{ Name: 'QueueName', Value: { 'Fn::GetAtt': [logicalId('AWS::SQS::Queue', 'PagingLinkDeadLetters'), 'QueueName'] } }]);
    for (const alarm of [failed, queued]) {
      assert.equal(alarm.ComparisonOperator, 'GreaterThanOrEqualToThreshold');
      assert.equal(alarm.Threshold, 1);
    }
  });

  it('has a PagingSmoke alarm that nothing but SetAlarmState moves, and that notifies no one itself', () => {
    const { all, logicalId } = build();
    const smoke = all[logicalId('AWS::CloudWatch::Alarm', 'PagingLinkPagingSmoke')].Properties;
    assert.equal(smoke.AlarmName, 'PagingSmoke');
    assert.equal(smoke.TreatMissingData, 'ignore');
    assert.equal(smoke.AlarmActions, undefined);
    assert.equal(smoke.OKActions, undefined);
  });

  it('sets PagingSmoke to ALARM at 9:00 am Pacific each day and to OK five minutes later, allowed to touch only it', () => {
    const { all, ofType, logicalId } = build();
    const smokeArn = { 'Fn::GetAtt': [logicalId('AWS::CloudWatch::Alarm', 'PagingLinkPagingSmoke'), 'Arn'] };
    const schedules = ofType('AWS::Scheduler::Schedule').map(([, s]) => s.Properties);
    assert.deepEqual(
      schedules.map((s) => [s.ScheduleExpression, s.ScheduleExpressionTimezone, JSON.parse(JSON.stringify(s.Target.Input))]),
      [
        ['cron(0 9 * * ? *)', 'America/Los_Angeles', { 'Fn::Join': ['', ['{"AlarmName":"', { Ref: logicalId('AWS::CloudWatch::Alarm', 'PagingLinkPagingSmoke') }, '","StateValue":"ALARM","StateReason":"The daily paging check"}']] }],
        ['cron(5 9 * * ? *)', 'America/Los_Angeles', { 'Fn::Join': ['', ['{"AlarmName":"', { Ref: logicalId('AWS::CloudWatch::Alarm', 'PagingLinkPagingSmoke') }, '","StateValue":"OK","StateReason":"The daily paging check"}']] }],
      ],
    );
    for (const s of schedules) assert.deepEqual(s.Target.Arn, arn(':scheduler:::aws-sdk:cloudwatch:setAlarmState'));
    const roles = new Set(schedules.map((s) => s.Target.RoleArn['Fn::GetAtt'][0]));
    assert.equal(roles.size, 1);
    const [roleId] = roles;
    const statements = ofType('AWS::IAM::Policy')
      .filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === roleId))
      .flatMap(([, p]) => p.Properties.PolicyDocument.Statement);
    assert.deepEqual(statements, [{ Action: 'cloudwatch:SetAlarmState', Effect: 'Allow', Resource: smokeArn }]);
    const trust = all[roleId].Properties.AssumeRolePolicyDocument.Statement[0];
    assert.deepEqual(trust.Principal, { Service: 'scheduler.amazonaws.com' });
    assert.equal(trust.Condition.StringEquals['aws:SourceAccount'], '222222222222');
  });
});
