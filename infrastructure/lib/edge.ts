import { join } from 'node:path';
import { ArnFormat, CustomResource, Duration, Stack } from 'aws-cdk-lib';
import { DnsValidatedCertificate } from 'aws-cdk-lib/aws-certificatemanager';
import { AllowedMethods, CachePolicy, Distribution, OriginProtocolPolicy, OriginRequestPolicy, PriceClass, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { HttpOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { Metric } from 'aws-cdk-lib/aws-cloudwatch';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Architecture, Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { IHostedZone } from 'aws-cdk-lib/aws-route53';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId, Provider } from 'aws-cdk-lib/custom-resources';
import type { AwsSdkCall } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

// CloudFront and AWS WAF in front of the API, so that one sign-in token, or one address sending without one, is turned
// away at the edge once it sends too much, before it uses the gateway's throttle, which every person shares, or a Lambda
// run. WAF can't sit on an HTTP API itself, only on CloudFront. docs/releasing.md, "The edge limit", says how the numbers
// were chosen, where blocks show, and how to change them.
//
// WAF for CloudFront, its metrics and so its alarm all live in us-east-1, and this stack doesn't. Custom resources make
// them there, as DnsValidatedCertificate does CloudFront's certificates, so the pipeline still deploys one stack in one
// region with the roles it has.

/** What CloudFront adds to every request it sends the gateway, which the API checks (cmd/api), so nothing skips the edge. */
export const ORIGIN_HEADER = 'x-origin-verify';
const REGION = 'us-east-1';

/**
 * Each sign-in token: its Authorization header's value. A token lasts an hour, so this is about one device's hour. The
 * average rate of the API's own hourly limit per account, 36,000 (config/env, api.requestsPerHour), and about nine times
 * the heaviest burst a token sends in the deployed suites, the history user's reseed. The integration suite signs in
 * afresh for each test.
 */
export const TOKEN_LIMIT = { requests: 3000, windowSeconds: 300 };
/**
 * Each address, for requests with no Authorization header: browsers' CORS preflights, Google's calendar
 * notifications and the calendar callback, and anyone probing. Several times what a test runner's preflights come to.
 */
export const ADDRESS_LIMIT = { requests: 1500, windowSeconds: 300 };

export interface ApiEdgeProps {
  /** The API's public name, api.<zone>, which the apps and Google already use. */
  hostname: string;
  zone: IHostedZone;
  /** The zone's delegation, which ACM's validation over public DNS waits for. */
  delegation: Construct;
  /** The gateway's own custom domain that CloudFront sends requests to, with its own name as their Host. */
  originHost: string;
  /** A String parameter holding the header's value, which the owner puts there (docs/setup.md). */
  originSecretParameter: string;
  alarmEmail: string;
}

export class ApiEdge extends Construct {
  readonly distribution: Distribution;
  /** Each rule's blocked requests, for the dashboard. */
  readonly blocked: Metric[];

  constructor(scope: Construct, id: string, props: ApiEdgeProps) {
    super(scope, id);
    const stack = Stack.of(this);
    const aclName = `${stack.stackName}-api`;

    // Same certificate reasoning as auth.
    const certificate = new DnsValidatedCertificate(this, 'Certificate', { domainName: props.hostname, hostedZone: props.zone, region: REGION });
    certificate.node.addDependency(props.delegation);

    // A blocked request gets the gateway's own throttle answer, which the apps already treat as rate limited, with CORS
    // so the apps' pages can read it rather than see a failed request.
    const block = {
      Block: {
        CustomResponse: {
          ResponseCode: 429,
          CustomResponseBodyKey: 'too-many-requests',
          ResponseHeaders: [{ Name: 'access-control-allow-origin', Value: '*' }],
        },
      },
    };
    const visible = (MetricName: string) => ({ SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName });
    const authorization = { Name: 'authorization' };
    const none = [{ Priority: 0, Type: 'NONE' }];
    const settings = {
      DefaultAction: { Allow: {} },
      Rules: [
        {
          // A request without the header isn't counted here at all: WAF skips a request missing a key.
          Name: 'PerSignInToken',
          Priority: 0,
          Statement: {
            RateBasedStatement: {
              Limit: TOKEN_LIMIT.requests,
              EvaluationWindowSec: TOKEN_LIMIT.windowSeconds,
              AggregateKeyType: 'CUSTOM_KEYS',
              CustomKeys: [{ Header: { ...authorization, TextTransformations: none } }],
            },
          },
          Action: block,
          VisibilityConfig: visible('PerSignInToken'),
        },
        {
          Name: 'PerAddressWithoutSignIn',
          Priority: 1,
          Statement: {
            RateBasedStatement: {
              Limit: ADDRESS_LIMIT.requests,
              EvaluationWindowSec: ADDRESS_LIMIT.windowSeconds,
              AggregateKeyType: 'IP',
              ScopeDownStatement: {
                NotStatement: {
                  Statement: {
                    SizeConstraintStatement: { FieldToMatch: { SingleHeader: authorization }, ComparisonOperator: 'GT', Size: 0, TextTransformations: none },
                  },
                },
              },
            },
          },
          Action: block,
          VisibilityConfig: visible('PerAddressWithoutSignIn'),
        },
      ],
      CustomResponseBodies: { 'too-many-requests': { ContentType: 'APPLICATION_JSON', Content: '{"message":"Too Many Requests"}' } },
      VisibilityConfig: visible(aclName),
    };
    const aclFunction = new LambdaFunction(this, 'AclFunction', {
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      code: Code.fromAsset(join(import.meta.dirname, '../edge-acl')),
      handler: 'index.handler',
      logGroup: new LogGroup(this, 'AclLogs', { retention: RetentionDays.ONE_MONTH }),
      timeout: Duration.seconds(30),
    });
    const acls = stack.formatArn({ service: 'wafv2', region: REGION, resource: 'global/webacl', resourceName: '*', arnFormat: ArnFormat.SLASH_RESOURCE_NAME });
    aclFunction.addToRolePolicy(new PolicyStatement({ actions: ['wafv2:CreateWebACL', 'wafv2:GetWebACL', 'wafv2:UpdateWebACL', 'wafv2:DeleteWebACL'], resources: [acls] }));
    // Listing has no resource to scope it to.
    aclFunction.addToRolePolicy(new PolicyStatement({ actions: ['wafv2:ListWebACLs'], resources: ['*'] }));
    const acl = new CustomResource(this, 'Acl', {
      serviceToken: new Provider(this, 'AclProvider', {
        onEventHandler: aclFunction,
        logGroup: new LogGroup(this, 'AclProviderLogs', { retention: RetentionDays.ONE_MONTH }),
      }).serviceToken,
      resourceType: 'Custom::WebAcl',
      properties: { Name: aclName, Acl: JSON.stringify(settings) },
    });

    this.distribution = new Distribution(this, 'Distribution', {
      defaultBehavior: {
        origin: new HttpOrigin(props.originHost, {
          protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY,
          // A String parameter, not a SecureString: CloudFormation resolves only those into CloudFront's settings.
          customHeaders: { [ORIGIN_HEADER]: `{{resolve:ssm:${props.originSecretParameter}}}` },
        }),
        viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: AllowedMethods.ALLOW_ALL,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        // Every header, Authorization among them, and the query string. Not Host: the gateway finds its domain by it.
        originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        // The API gzips its own answers.
        compress: false,
      },
      domainNames: [props.hostname],
      certificate,
      priceClass: PriceClass.PRICE_CLASS_100,
      webAclId: acl.getAttString('Arn'),
    });

    // The alarm, beside the metric, emails through a topic of its own there: an alarm notifies only a topic in its region.
    // Like the stack's other alarms it only emails, and the address confirms its subscription once.
    const logGroup = new LogGroup(this, 'CallLogs', { retention: RetentionDays.ONE_MONTH });
    const inUsEast1 = (callId: string, call: Omit<AwsSdkCall, 'region'>, resource: string, onDelete?: Omit<AwsSdkCall, 'region'>) =>
      new AwsCustomResource(this, callId, {
        onCreate: { ...call, region: REGION },
        onUpdate: { ...call, region: REGION },
        onDelete: onDelete && { ...onDelete, region: REGION },
        policy: AwsCustomResourcePolicy.fromSdkCalls({ resources: [resource] }),
        installLatestAwsSdk: false,
        logGroup,
      });
    const topicName = `${stack.stackName}-edge-alarms`;
    const topicArn = stack.formatArn({ service: 'sns', region: REGION, resource: topicName });
    const topic = inUsEast1('AlarmTopic', { service: 'SNS', action: 'createTopic', parameters: { Name: topicName }, physicalResourceId: PhysicalResourceId.of(topicArn) },
      topicArn, { service: 'SNS', action: 'deleteTopic', parameters: { TopicArn: topicArn } });
    // Deleting the topic deletes its subscription.
    inUsEast1('AlarmSubscription', {
      service: 'SNS', action: 'subscribe', parameters: { TopicArn: topicArn, Protocol: 'email', Endpoint: props.alarmEmail }, physicalResourceId: PhysicalResourceId.of(`${topicName}-email`),
    }, topicArn).node.addDependency(topic);
    const alarmName = `${stack.stackName}-edge-token-blocked`;
    const alarmArn = stack.formatArn({ service: 'cloudwatch', region: REGION, resource: 'alarm', resourceName: alarmName, arnFormat: ArnFormat.COLON_RESOURCE_NAME });
    inUsEast1('TokenAlarm', {
      service: 'CloudWatch',
      action: 'putMetricAlarm',
      parameters: {
        AlarmName: alarmName,
        AlarmDescription: `The edge turned away a sign-in token that sent over ${TOKEN_LIMIT.requests} requests in ${TOKEN_LIMIT.windowSeconds / 60} minutes. See "The edge limit" in docs/releasing.md.`,
        Namespace: 'AWS/WAFV2',
        MetricName: 'BlockedRequests',
        Dimensions: [{ Name: 'WebACL', Value: aclName }, { Name: 'Rule', Value: 'PerSignInToken' }],
        Statistic: 'Sum',
        Period: 300,
        EvaluationPeriods: 1,
        Threshold: 1,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
        TreatMissingData: 'notBreaching',
        AlarmActions: [topicArn],
      },
      physicalResourceId: PhysicalResourceId.of(alarmName),
    }, alarmArn, { service: 'CloudWatch', action: 'deleteAlarms', parameters: { AlarmNames: [alarmName] } }).node.addDependency(topic);

    // CloudFront's WAF reports in us-east-1 without a Region dimension. A dashboard reads across regions.
    this.blocked = settings.Rules.map((rule) => new Metric({
      namespace: 'AWS/WAFV2',
      metricName: 'BlockedRequests',
      dimensionsMap: { WebACL: aclName, Rule: rule.Name },
      statistic: 'Sum',
      period: Duration.minutes(5),
      region: REGION,
      label: rule.Name,
    }));
  }
}
