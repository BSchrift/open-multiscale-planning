// Everything one environment runs on AWS. Cost is meant to stay under $1 a month with no one using it, apart from the
// API's edge on a domain, about $8 (lib/edge.ts), so secrets are SSM SecureString parameters under the AWS-managed key
// rather than Secrets Manager. The one customer-managed key is for
// people's Google tokens, which KMS encrypts for each person: an AWS-managed key can't be called directly.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { Annotations, ArnFormat, CfnOutput, CustomResource, Duration, Names, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { forEnv } from '@multiscale/config';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import { ApiMapping, CfnStage, CorsHttpMethod, DomainName, HttpApi, HttpMethod, HttpNoneAuthorizer, HttpStage, LogGroupLogDestination } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import { Certificate, CertificateValidation, DnsValidatedCertificate } from 'aws-cdk-lib/aws-certificatemanager';
import { AllowedMethods, CacheHeaderBehavior, CachePolicy, Distribution, KeyGroup, PriceClass, PublicKey, ResponseHeadersPolicy, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { Alarm, CfnInsightRule, ComparisonOperator, Dashboard, GraphWidget, LogQueryVisualizationType, LogQueryWidget, MathExpression, Metric, TextWidget, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { CfnDeploymentGroup, LambdaApplication, LambdaDeploymentConfig, LambdaDeploymentGroup, TimeBasedCanaryTrafficRouting } from 'aws-cdk-lib/aws-codedeploy';
import { CfnUserPoolClient, FeaturePlan, Mfa, OAuthScope, UserPool, UserPoolClientIdentityProvider } from 'aws-cdk-lib/aws-cognito';
import { AttributeType, BillingMode, ContributorInsightsMode, ProjectionType, StreamViewType, Table } from 'aws-cdk-lib/aws-dynamodb';
import { AccountPrincipal, AccountRootPrincipal, PolicyDocument, PolicyStatement, Role } from 'aws-cdk-lib/aws-iam';
import type { Rule } from 'aws-cdk-lib/aws-events';
import { Key } from 'aws-cdk-lib/aws-kms';
import { Alias, Architecture, CfnEventSourceMapping, Code, EventSourceMapping, FilterCriteria, FilterRule, Function as LambdaFunction, Runtime, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import type { EventSourceMappingOptions } from 'aws-cdk-lib/aws-lambda';
import { FilterPattern, LogGroup, LogStream, MetricFilter, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { ARecord, CrossAccountZoneDelegationRecord, PublicHostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { ApiGatewayv2DomainProperties, CloudFrontTarget, UserPoolDomainTarget } from 'aws-cdk-lib/aws-route53-targets';
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods } from 'aws-cdk-lib/aws-s3';
import { Schedule, ScheduleExpression, ScheduleTargetInput } from 'aws-cdk-lib/aws-scheduler';
import { LambdaInvoke } from 'aws-cdk-lib/aws-scheduler-targets';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId, Provider } from 'aws-cdk-lib/custom-resources';
import { loadRetention } from '../../config/retention.ts';
import { secondUser } from './config.ts';
import type { Config, ControlConfig, EnvName } from './config.ts';
import { DELEGATION_ROLE_NAME } from './control-stack.ts';
import { ApiEdge } from './edge.ts';
import { securityHeaders } from './headers.ts';
import { PagingLink } from './paging-link.ts';
import { PERF_NAMESPACE, perfDashboard, serverWidgets } from './perf-dashboard.ts';
import { PIPELINE_ROLE_NAME, PUBLISH_ROLE_NAME, PUBLISHER_ROLE_NAME, RELEASE_ROLE_NAME } from './pipeline-stack.ts';
import { SignInChecks } from './sign-in-checks.ts';

export interface MultiscaleStackProps {
  envName: EnvName;
  config: Config;
  /** Needed when config sets dns.zone: the zone is delegated from its domain, in its account. */
  control?: ControlConfig;
  /** Holds api/, calendar/, retention/ and canary/, each a bootstrap put there by scripts/deploy.sh. */
  backendDist: string;
  /** Set when deploying, so that a missing build fails instead of shipping the stand-in. */
  requireBinaries: boolean;
  /** 'skip' sends a new backend version all traffic at once, rather than by config/env's canary. The alarms still roll it back. */
  canary?: 'skip';
  /**
   * 'off' turns the deployment groups' alarms off for this deploy, so CodeDeploy starts while a release alarm is already
   * firing, to ship the fix for it. Rollback on a failed deployment or pre-traffic check stays, and the next deploy
   * without it turns them on again.
   */
  alarms?: 'off';
  /** The control account, when control.yaml sets up the release pipeline there: it tests and publishes as this stack's release role. */
  pipelineAccount?: string;
  /**
   * Set by scripts/deploy.sh when the stack doesn't exist yet. Only then does the worker's queue mapping wait for its
   * alias, which a stack being updated already has: waiting in an update would hold the mapping back until the canary
   * ended.
   */
  firstDeploy?: boolean;
}

export class MultiscaleStack extends Stack {
  constructor(scope: Construct, id: string, props: MultiscaleStackProps) {
    const { envName, config, control, backendDist, requireBinaries, canary, alarms, pipelineAccount, firstDeploy } = props;
    super(scope, id, {
      env: { account: config.aws.account, region: config.aws.region },
      terminationProtection: forEnv(envName).stack.terminationProtection,
    });

    const namespace = `Multiscale/${envName}`;
    const ssmPrefix = `/multiscale/${envName}`;
    // The Lambdas read the same file, built into them, by ENV_NAME.
    const retention = loadRetention(envName, { read: (path) => readFileSync(path, 'utf8'), parse });

    const goCode = (name: string) => {
      const dir = join(backendDist, name);
      if (existsSync(join(dir, 'bootstrap'))) return Code.fromAsset(dir);
      if (requireBinaries) throw new Error(`${dir}/bootstrap is not built. Deploy with scripts/deploy.sh.`);
      Annotations.of(this).addWarning(`Go binary ${name} not built: synthesizing with a stand-in. Deploy with scripts/deploy.sh.`);
      return Code.fromAsset(join(import.meta.dirname, '../placeholder'));
    };

    // Sign-in

    const codes = forEnv(envName).stack.authenticatorCodes;
    const userPool = new UserPool(this, 'UserPool', {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      featurePlan: FeaturePlan.ESSENTIALS,
      // Codes from an authenticator app, asked only of the people who turn one on. Never by text message.
      ...(codes ? { mfa: Mfa.OPTIONAL, mfaSecondFactor: { otp: true, sms: false } } : {}),
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const domain = userPool.addDomain('Domain', { cognitoDomain: { domainPrefix: config.auth.cognitoDomainPrefix } });
    // The web app, on the environment's own zone when it has one, signs in like the apps.
    const webUrl = config.dns?.zone ? `https://${config.dns.zone}` : undefined;
    const signInCallbackUrls = [...config.auth.signInCallbackUrls, ...(webUrl ? [`${webUrl}/auth/callback`] : [])];
    const appClient = userPool.addClient('AppClient', {
      userPoolClientName: 'app',
      generateSecret: false,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL],
        callbackUrls: signInCallbackUrls,
        // A web app signs out in its own tab, which ends on its own page. The apps end where sign-in comes back.
        logoutUrls: [...signInCallbackUrls, ...signInCallbackUrls.filter((url) => /^https?:/.test(url)).map((url) => new URL('/', url).href)],
      },
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      refreshTokenValidity: Duration.days(365),
      preventUserExistenceErrors: true,
    });
    // Left unset, Cognito would also turn on password and SRP sign-in for the app client. The hosted UI is the only way in.
    (appClient.node.defaultChild as CfnUserPoolClient).explicitAuthFlows = ['ALLOW_REFRESH_TOKEN_AUTH'];
    // The black-box suite signs in by password with a dedicated test user, since it can't drive a browser.
    const testClient = userPool.addClient('TestClient', {
      userPoolClientName: 'integration-test',
      generateSecret: false,
      authFlows: { userPassword: true },
      disableOAuth: true,
      preventUserExistenceErrors: true,
    });
    // The suite's second user, which proves one user can't read another's records through the real authorizer, made by
    // this deploy rather than by hand (test-user/index.mjs). Its password is made there, never in the template, and goes
    // beside the first test user's, which the release role reads.
    if (secondUser(config)) {
      const parameter = `${ssmPrefix}/second-test-user-password`;
      const testUserFunction = new LambdaFunction(this, 'TestUserFunction', {
        runtime: Runtime.NODEJS_26_X,
        architecture: Architecture.ARM_64,
        code: Code.fromAsset(join(import.meta.dirname, '../test-user')),
        handler: 'index.handler',
        logGroup: new LogGroup(this, 'TestUserLogs', { retention: RetentionDays.ONE_MONTH }),
        timeout: Duration.seconds(30),
      });
      testUserFunction.addToRolePolicy(new PolicyStatement({
        actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword'],
        resources: [userPool.userPoolArn],
      }));
      testUserFunction.addToRolePolicy(new PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:PutParameter'],
        resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: parameter.slice(1) })],
      }));
      const provider = new Provider(this, 'TestUserProvider', {
        onEventHandler: testUserFunction,
        logGroup: new LogGroup(this, 'TestUserProviderLogs', { retention: RetentionDays.ONE_MONTH }),
      });
      new CustomResource(this, 'SecondTestUser', {
        serviceToken: provider.serviceToken,
        resourceType: 'Custom::TestUser',
        properties: { UserPoolId: userPool.userPoolId, Username: config.integration!.secondTestUser!, Parameter: parameter },
      });
    }

    // Data

    // Expired records go by DynamoDB's TTL, on each item's expires_at, and the retention function reads TTL's removals
    // from the stream to keep each user's expiry mark. Not a job that removes them, because:
    //   - TTL deletes cost no write units, and Lambda reads the stream at no charge;
    //   - a job would read the whole table each run, or need an index that every write pays for, and pay for each delete;
    //   - late removal is safe: pulls leave out what has expired as soon as it has, the apps remove theirs by expires_at
    //     and the API drops changes to it, so only what was really removed needs the mark (internal/sync/expiry.go);
    //   - staging's periods are minutes, so there alone a cleanup removes what TTL hasn't reached yet, every few minutes
    //     (config/retention.yaml), paced to a read budget so its scan doesn't throttle the table.
    // The stream carries the old image because the mark is the removed item's sequence number.
    const table = new Table(this, 'Table', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      stream: StreamViewType.OLD_IMAGE,
      timeToLiveAttribute: 'expires_at',
      // 35 days, as the privacy policy and the deletion screen say a deleted account stays in backups.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true, recoveryPeriodInDays: 35 },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      // So that when the DynamoThrottles alarm fires, CloudWatch Contributor Insights names the most throttled partition
      // keys, and partition and sort keys. Only throttled requests count, so it's about $1 a month: $0.50 for each of
      // those two rules, plus $0.02 per million throttled items. Staging has it too, so that a release sets it there
      // before prod, and staging's test load throttles as well. Not on by_seq: DynamoDB takes it on a table or a global
      // index only. AWS doesn't say whether a throttled query of by_seq counts here; it's the same partition either way.
      contributorInsightsSpecification: { enabled: true, mode: ContributorInsightsMode.THROTTLED_KEYS },
    });
    // Local, not global: pulls by sequence must be strongly consistent.
    table.addLocalSecondaryIndex({
      indexName: 'by_seq',
      sortKey: { name: 'seq', type: AttributeType.NUMBER },
      projectionType: ProjectionType.ALL,
    });
    // The calendar worker's window: the blocks that end after it starts, from the block_end the store gives each time
    // block (internal/sync). Keys only, so each block adds a few bytes and a write; the worker reads the blocks it finds
    // from the table, strongly consistent. Global, as a table takes a local index only when it is made.
    table.addGlobalSecondaryIndex({
      indexName: 'by_block_end',
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'block_end', type: AttributeType.NUMBER },
      projectionType: ProjectionType.KEYS_ONLY,
    });

    // People's Google connections: each one's refresh token, encrypted by this key under a context naming them, in the
    // table (internal/gcal/aws.go). Not a Secrets Manager secret each, which at $0.40 a month would cost $4,000 a month for
    // 10,000 people; the key is $1 a month and $0.03 per 10,000 decrypts, one a run. Kept if the stack goes, since every
    // stored token is unreadable without it.
    const tokenKey = new Key(this, 'GoogleTokenKey', {
      description: `Multiscale ${envName}: people's Google refresh tokens`,
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
      // The account administers it, and never uses it: only the two functions' roles may, below, whatever IAM allows.
      policy: new PolicyDocument({
        statements: [new PolicyStatement({
          sid: 'Administer',
          principals: [new AccountRootPrincipal()],
          actions: ['kms:Create*', 'kms:Describe*', 'kms:Enable*', 'kms:List*', 'kms:Put*', 'kms:Update*', 'kms:Revoke*', 'kms:Disable*',
            'kms:Get*', 'kms:Delete*', 'kms:TagResource', 'kms:UntagResource', 'kms:ScheduleKeyDeletion', 'kms:CancelKeyDeletion', 'kms:RotateKeyOnDemand'],
          resources: ['*'],
        })],
      }),
    });
    const tokenPurpose = { StringEquals: { 'kms:EncryptionContext:purpose': 'google-refresh-token', 'kms:EncryptionContext:env': envName } };

    // The worker's queue: one message a person's run, from the schedule, the stream, the API's refresh and the one retry.
    // Visible again only after six times the worker's timeout, as Lambda advises, so a run still going isn't handed out
    // twice. A run that couldn't record its failure three times goes to the dead letters, where an alarm says so; the
    // schedule runs that person again anyway.
    const calendarTimeout = Duration.minutes(5);
    const calendarDeadLetters = new Queue(this, 'CalendarDeadLetters', {
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const calendarQueue = new Queue(this, 'CalendarQueue', {
      visibilityTimeout: Duration.minutes(calendarTimeout.toMinutes() * 6),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: { queue: calendarDeadLetters, maxReceiveCount: 3 },
    });

    // Functions

    const functionLogs = (logId: string) => new LogGroup(this, logId, { retention: RetentionDays.ONE_MONTH });
    const apiLogs = functionLogs('ApiLogs');
    const calendarLogs = functionLogs('CalendarLogs');
    const retentionLogs = functionLogs('RetentionLogs');
    // Each day's totals of what the apps report, which only the retention function writes (backend/internal/totals). For
    // the 13 months the privacy policy says, which CloudWatch counts as 400 days. Not metrics: it keeps every metric for
    // 15 months, and nothing shortens that.
    const totalsLogs = new LogGroup(this, 'DailyTotalsLogs', { retention: RetentionDays.THIRTEEN_MONTHS });
    const totalsStream = 'totals';
    new LogStream(this, 'DailyTotalsStream', { logGroup: totalsLogs, logStreamName: totalsStream });
    const canaryLogs = functionLogs('CanaryLogs');
    const accountLogs = functionLogs('AccountLogs');
    const accessLogs = functionLogs('AccessLogs');

    const httpApi = new HttpApi(this, 'HttpApi', {
      createDefaultStage: false,
      defaultAuthorizer: new HttpUserPoolAuthorizer('Cognito', userPool, { userPoolClients: [appClient, testClient] }),
      // Electron loads from its own app scheme and iPhone from capacitor://. Sign-in is a bearer token, never a cookie, so an
      // open origin grants a web page nothing. The apps name their build and device on every request, so a header here is
      // allowed a release before any app sends it.
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [CorsHttpMethod.POST, CorsHttpMethod.GET],
        allowHeaders: ['authorization', 'content-type', 'x-multiscale-build', 'x-multiscale-device'],
        maxAge: Duration.days(1),
      },
      // With a zone, requests come only through CloudFront on api.<zone> (ApiEdge, below), so the gateway's own address
      // goes, and with it the plainest way round the edge.
      ...(config.dns?.zone ? { disableExecuteApiEndpoint: true } : {}),
    });
    // On the environment's own zone when it has one, so Google's redirect and the apps' address outlive the API's id.
    const apiHost = config.dns?.zone ? `api.${config.dns.zone}` : undefined;
    const apiUrl = apiHost ? `https://${apiHost}` : httpApi.apiEndpoint;
    const authHost = config.dns?.zone ? `auth.${config.dns.zone}` : undefined;
    // What the server itself signs a person in through to set up their authenticator app. Only this client may ask for the
    // permission that takes, and only with its secret, so a stolen password alone can't turn codes on through the app's
    // client and lock the person out. The API's authorizer doesn't take its tokens.
    const serverSecretParameter = `${ssmPrefix}/sign-in/server-client-secret`;
    const serverClient = codes ? userPool.addClient('ServerClient', {
      userPoolClientName: 'server',
      generateSecret: true,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.COGNITO_ADMIN],
        callbackUrls: [`${apiUrl}/account/authenticator/callback`],
      },
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      // The least Cognito takes. The server ends each one as setup ends, and never renews one.
      refreshTokenValidity: Duration.hours(1),
      preventUserExistenceErrors: true,
    }) : undefined;
    if (serverClient) {
      // As the app's client: the sign-in page is the only way in.
      (serverClient.node.defaultChild as CfnUserPoolClient).explicitAuthFlows = ['ALLOW_REFRESH_TOKEN_AUTH'];
      const secretFunction = new LambdaFunction(this, 'ClientSecretFunction', {
        runtime: Runtime.NODEJS_26_X,
        architecture: Architecture.ARM_64,
        code: Code.fromAsset(join(import.meta.dirname, '../client-secret')),
        handler: 'index.handler',
        logGroup: new LogGroup(this, 'ClientSecretLogs', { retention: RetentionDays.ONE_MONTH }),
        timeout: Duration.seconds(30),
      });
      secretFunction.addToRolePolicy(new PolicyStatement({ actions: ['cognito-idp:DescribeUserPoolClient'], resources: [userPool.userPoolArn] }));
      secretFunction.addToRolePolicy(new PolicyStatement({
        actions: ['ssm:PutParameter'],
        resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: serverSecretParameter.slice(1) })],
      }));
      const provider = new Provider(this, 'ClientSecretProvider', {
        onEventHandler: secretFunction,
        logGroup: new LogGroup(this, 'ClientSecretProviderLogs', { retention: RetentionDays.ONE_MONTH }),
      });
      new CustomResource(this, 'ServerClientSecret', {
        serviceToken: provider.serviceToken,
        resourceType: 'Custom::ClientSecret',
        properties: { UserPoolId: userPool.userPoolId, ClientId: serverClient.userPoolClientId, Parameter: serverSecretParameter },
      });
    }
    const downloadsHost = config.dns?.zone ? `downloads.${config.dns.zone}` : undefined;
    const releaseHost = config.dns?.zone ? `release.${config.dns.zone}` : undefined;
    const stage = new HttpStage(this, 'Stage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      // The Google callback is unauthenticated, so this also caps what a stranger can spend.
      throttle: { rateLimit: 50, burstLimit: 100 },
      accessLogSettings: {
        destination: new LogGroupLogDestination(accessLogs),
        // routeKey rather than the path: the callback's query string carries a Google code.
        format: AccessLogFormat.custom(JSON.stringify({
          requestId: '$context.requestId',
          time: '$context.requestTime',
          route: '$context.routeKey',
          status: '$context.status',
          latencyMs: '$context.responseLatency',
          // message, not messageString: AWS already quotes messageString, which would double the quotes here.
          error: '$context.error.message',
          authorizerError: '$context.authorizer.error',
        })),
      },
    });

    const goFunction = (functionId: string, name: string, logGroup: LogGroup, timeout: Duration, environment: Record<string, string>, functionName?: string, memorySize = 256) =>
      new LambdaFunction(this, functionId, {
        functionName,
        runtime: Runtime.PROVIDED_AL2023,
        architecture: Architecture.ARM_64,
        handler: 'bootstrap',
        code: goCode(name),
        memorySize,
        timeout,
        logGroup,
        environment: { TABLE_NAME: table.tableName, ENV_NAME: envName, SSM_PREFIX: ssmPrefix, ...environment },
      });

    // Everything invokes a function's live alias, never $LATEST, so that CodeDeploy can move traffic to a new version in
    // steps (Deployments, below). A deploy that changes a function publishes a new version.
    const live = (fn: LambdaFunction) => new Alias(this, `${fn.node.id.replace(/Function$/, '')}Live`, { aliasName: 'live', version: fn.currentVersion });

    const google = { GOOGLE_TOKEN_KEY: tokenKey.keyArn, CALENDAR_QUEUE_URL: calendarQueue.queueUrl };
    // API_URL: where Google posts the notifications for the channels the worker makes.
    const calendarFunction = goFunction('CalendarFunction', 'calendar', calendarLogs, calendarTimeout, { ...google, API_URL: apiUrl });
    const calendarAlias = live(calendarFunction);
    // The queue's mapping names the worker's alias by ARN rather than by the alias resource, below.
    const calendarLiveArn = `${calendarFunction.functionArn}:${calendarAlias.aliasName}`;
    const retentionFunction = goFunction('RetentionFunction', 'retention', retentionLogs, Duration.minutes(5), {
      API_LOG_GROUP: apiLogs.logGroupName,
      TOTALS_LOG_GROUP: totalsLogs.logGroupName,
    });
    const retentionAlias = live(retentionFunction);
    // Exports and account deletions (internal/account): an export of a five-year history with its photos, or a large
    // account's deletion, outlasts any request, so the API starts them here. Its 15 minutes are Lambda's most.
    // 1 GB, for the zip's upload and the CPU that comes with it, and no retries: the app asks for an export again and the
    // schedule carries a deletion on. No reserved concurrency: AWS keeps 100 unreserved, and an account whose limit is
    // lower, as staging's is, refuses any reservation. Each person builds one export at a time, which bounds it instead.
    // shortcut: a burst of exports from many people shares the account's concurrency with the API; raise the account's
    // Lambda quota before the beta, then reserve some here.
    const protectedEmails = [config.integration?.testUser, secondUser(config) ? config.integration?.secondTestUser : undefined].filter((e): e is string => !!e);
    // The Google key and queue, since deleting an account ends its Google connection through the same code.
    const accountFunction = goFunction('AccountFunction', 'account', accountLogs, Duration.minutes(15), { USER_POOL_ID: userPool.userPoolId, ...google }, undefined, 1024);
    const accountAlias = live(accountFunction);
    accountAlias.configureAsyncInvoke({ retryAttempts: 0 });
    // By ARN rather than the alias resource: CloudFormation makes the alias wait on its deployment group, whose alarms watch
    // the API, so the API's grant on the alias resource would make a loop it refuses (test/cycles.test.ts).
    const accountLiveArn = `${accountFunction.functionArn}:${accountAlias.aliasName}`;
    // Lambda's CPU grows with its memory: at 1,024 MB the API gets four times the 256 MB share, for building and gzipping
    // a first sync's pages of up to 2,000 records. It costs four times as much a millisecond and runs shorter.
    const apiMemoryMb = 1024;
    const apiFunction = goFunction('ApiFunction', 'api', apiLogs, Duration.seconds(25), {
      API_URL: apiUrl,
      ACCOUNT_FUNCTION_NAME: accountLiveArn,
      // For a lapsed token's question whether its account was deleted: the pool's keys and the clients it may be from.
      USER_POOL_ID: userPool.userPoolId,
      USER_POOL_CLIENT_IDS: [appClient.userPoolClientId, testClient.userPoolClientId].join(','),
      // The suites' users sign in through it, and nobody else, so their reports are marked and never counted.
      TEST_CLIENT_ID: testClient.userPoolClientId,
      // The integration suite's users, which no request deletes.
      ...(protectedEmails.length ? { PROTECTED_EMAILS: protectedEmails.join(',') } : {}),
      // Where a Google consent goes back to, for the app to finish it signed in: the addresses sign-in returns to.
      APP_RETURN_URLS: signInCallbackUrls.join(','),
      ...google,
    }, undefined, apiMemoryMb);
    const apiAlias = live(apiFunction);

    const integration = new HttpLambdaIntegration('ApiIntegration', apiAlias);
    httpApi.addRoutes({ path: '/sync', methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/calendar/connect', methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/calendar/finish', methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/calendar/refresh', methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/calendar/disconnect', methods: [HttpMethod.POST], integration });
    // OpenTelemetry events from the app, in OTLP/HTTP JSON at OTLP's own path.
    httpApi.addRoutes({ path: '/v1/logs', methods: [HttpMethod.POST], integration });
    // Attachments: an upload's presigned PUT, download links and the person's usage. Routed whether or not the
    // environment stores files, since the API answers them as not configured until it does.
    httpApi.addRoutes({ path: '/files/upload', methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/files/download', methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/files/usage', methods: [HttpMethod.GET], integration });
    // Export my data, and Delete my account and data.
    httpApi.addRoutes({ path: '/account/export', methods: [HttpMethod.GET, HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/account/delete', methods: [HttpMethod.POST], integration });
    // Google's redirect can't carry a token, so it only sends the browser back to the app, which finishes signed in.
    httpApi.addRoutes({ path: '/calendar/callback', methods: [HttpMethod.GET], integration, authorizer: new HttpNoneAuthorizer() });
    // Google's push notifications, when a watched calendar changes. Google can't send a token of ours, so the API checks
    // each against the channel the worker stored (internal/gcal/push.go), and turns a forgery away before reading
    // anything. Google retries only a 5xx, so a 429 loses a real notification, which the person's next full pass, their
    // Refresh, or the resync in docs/releasing.md makes up. So its throttle is no lower than the other routes': a flood
    // of forgeries costs no read, and the lower the limit, the less it takes to crowd Google out. Per-route metrics,
    // for its alarms.
    // With a zone, the edge's limit per address for requests without a token comes first (ApiEdge).
    // shortcut: 50 a second is about 400,000 people's notifications at 10 changes a day each; raise it, and the edge's
    // limit per address, which Google's few senders share, with them.
    const notifyRoutes = httpApi.addRoutes({ path: '/calendar/notify', methods: [HttpMethod.POST], integration, authorizer: new HttpNoneAuthorizer() });
    // The stage's settings name the route, which CloudFormation refuses before the route exists.
    stage.node.addDependency(...notifyRoutes);
    // A map CloudFormation takes as it is, so its keys are CloudFormation's own.
    (stage.node.defaultChild as CfnStage).routeSettings = {
      'POST /calendar/notify': { ThrottlingRateLimit: 50, ThrottlingBurstLimit: 100, DetailedMetricsEnabled: true },
    };
    // A device whose token has lapsed asks whether its account was deleted. The gateway refuses a lapsed token, so the
    // API checks its signature itself.
    httpApi.addRoutes({ path: '/account/status', methods: [HttpMethod.POST], integration, authorizer: new HttpNoneAuthorizer() });

    // Permissions. TransactWriteItems is not an IAM action: a sync transaction needs Put and Update, the actions inside it.
    // The consent state is a PutItem and a conditional UpdateItem.

    const dataAccess = new PolicyStatement({
      actions: ['dynamodb:BatchGetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
      resources: [table.tableArn, `${table.tableArn}/index/by_seq`, `${table.tableArn}/index/by_block_end`],
    });
    // Only the Google secrets: the test users' passwords sit beside them, for the integration suite alone. The worker
    // never starts a consent, so it doesn't get the key that signs them. The legacy connection is read and deleted only
    // to retire it, by the worker's schedule, or the API's disconnect when it names that person.
    // shortcut: drop the grants on refresh-token once every deployment logs it retired.
    const readSecrets = (names: string[]) => new PolicyStatement({
      actions: ['ssm:GetParameter'],
      resources: names.map((name) => this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `multiscale/${envName}/google/${name}` })),
    });
    apiFunction.addToRolePolicy(readSecrets(['*']));
    // The worker makes push channels, whose tokens the channel key signs.
    calendarFunction.addToRolePolicy(readSecrets(['client-id', 'client-secret', 'refresh-token', 'channel-key']));
    for (const fn of [apiFunction, calendarFunction]) fn.addToRolePolicy(dataAccess);
    const deleteLegacy = new PolicyStatement({
      actions: ['ssm:DeleteParameter'],
      resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `multiscale/${envName}/google/refresh-token` })],
    });
    for (const fn of [apiFunction, calendarFunction]) fn.addToRolePolicy(deleteLegacy);
    apiFunction.addToRolePolicy(new PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [accountLiveArn] }));
    // Whether an account is being deleted, and its export, are single items.
    apiFunction.addToRolePolicy(new PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [table.tableArn] }));
    // Whether a lapsed token's sign-in still exists. The account function deletes it; the API never can.
    apiFunction.addToRolePolicy(new PolicyStatement({ actions: ['cognito-idp:ListUsers'], resources: [userPool.userPoolArn] }));

    // The account function works in one person's partition at a time: it reads their records for an export, ends their
    // Google connection, deletes their sign-in and everything in their partition, and keeps the list of deletions under
    // way. Their files are below.
    accountFunction.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:BatchGetItem', 'dynamodb:BatchWriteItem', 'dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
      resources: [table.tableArn],
    }));
    accountFunction.addToRolePolicy(readSecrets(['client-id', 'client-secret', 'refresh-token']));
    accountFunction.addToRolePolicy(new PolicyStatement({
      actions: ['ssm:DeleteParameter'],
      resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `multiscale/${envName}/google/refresh-token` })],
    }));
    accountFunction.addToRolePolicy(new PolicyStatement({ actions: ['cognito-idp:ListUsers', 'cognito-idp:AdminDeleteUser'], resources: [userPool.userPoolArn] }));
    // Every few minutes it carries on each deletion under way, and finishes those whose tokens have all lapsed.
    new Schedule(this, 'AccountSchedule', {
      schedule: ScheduleExpression.rate(Duration.minutes(5)),
      target: new LambdaInvoke(accountAlias),
    });

    // Google connections: their items only, by partition, read and deleted with GetItem and a transaction's Delete; the
    // claim on a Google account is a Put, which the data actions above already allow. Only the API seals a token, at
    // consent; it, the worker and the account function, which ends a deleted account's connection, open them, only this
    // environment's and for that purpose, with this key alone.
    const connectionItems = new PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:DeleteItem'],
      resources: [table.tableArn],
      conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['google#connection', 'google#account'] } },
    });
    for (const fn of [apiFunction, calendarFunction]) {
      fn.addToRolePolicy(connectionItems);
      calendarQueue.grantSendMessages(fn);
    }
    accountFunction.addToRolePolicy(connectionItems);
    // Push channels (internal/gcal/push.go): a disconnect, in the API, and the worker forget them, with a transaction's
    // Delete. Each is outside every user's partition, so only these keys.
    const channelItems = new PolicyStatement({
      actions: ['dynamodb:DeleteItem'],
      resources: [table.tableArn],
      conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['google#channel', 'google#channels#*'] } },
    });
    for (const fn of [apiFunction, calendarFunction]) fn.addToRolePolicy(channelItems);
    apiFunction.addToRolePolicy(new PolicyStatement({ actions: ['kms:Encrypt'], resources: [tokenKey.keyArn], conditions: tokenPurpose }));
    for (const fn of [apiFunction, calendarFunction, accountFunction]) fn.addToRolePolicy(new PolicyStatement({ actions: ['kms:Decrypt'], resources: [tokenKey.keyArn], conditions: tokenPurpose }));
    // By role, not by function version: every version of a function shares its role, so the old and the new alike may use the
    // key through a canary, and a rollback.
    tokenKey.addToResourcePolicy(new PolicyStatement({
      sid: 'Seal', principals: [apiFunction.role!], actions: ['kms:Encrypt'], resources: ['*'], conditions: tokenPurpose,
    }));
    tokenKey.addToResourcePolicy(new PolicyStatement({
      sid: 'Open', principals: [apiFunction.role!, calendarFunction.role!, accountFunction.role!], actions: ['kms:Decrypt'], resources: ['*'], conditions: tokenPurpose,
    }));

    // What runs the worker

    // A mapping from the stream to an alias. Made here rather than by DynamoEventSource on the alias: under the function,
    // with DynamoEventSource's own id, the mapping each function already had moves to its alias in place. A new mapping
    // would read retention's stream from its start again, and both would run while the old one went.
    const fromStream = (fn: LambdaFunction, alias: Alias, options: Omit<EventSourceMappingOptions, 'eventSourceArn'>) => {
      table.grantStreamRead(alias);
      return new EventSourceMapping(fn, `DynamoDBEventSource:${Names.nodeUniqueId(table.node)}`, {
        target: alias,
        eventSourceArn: table.tableStreamArn!,
        ...options,
      });
    };

    fromStream(calendarFunction, calendarAlias, {
      startingPosition: StartingPosition.LATEST,
      batchSize: 100,
      maxBatchingWindow: Duration.seconds(60),
      retryAttempts: 2,
      // Only its inputs: blocks, the tasks and practices their events take titles from, and calendar modes. Waking on the
      // calendar record it writes itself would loop forever. cmd/local's wakesWorker keeps the same list.
      filters: [FilterCriteria.filter({ dynamodb: { Keys: { sk: { S: [
        { prefix: 'rec#time_block#' }, { prefix: 'rec#task#' }, { prefix: 'rec#practice#' }, { prefix: 'rec#calendar_source#' },
      ] } } } })],
    });
    new Schedule(this, 'CalendarSchedule', {
      schedule: ScheduleExpression.rate(Duration.minutes(30)),
      target: new LambdaInvoke(calendarAlias),
    });
    // Each person's run, ten to an invocation and run at once there. The concurrency is the bound on the load on Google
    // and on Lambda, however many people there are: four invocations of ten runs, each of about eight calls in two
    // seconds, is at most about 9,600 calls a minute, under Google's 10,000 a project. The schedule spreads its runs
    // over 15 minutes, which at 10,000 people is about 670 a minute, within that.
    //
    // The alias by its ARN, not the alias resource: anything that refers to the alias waits for the alias's CodeDeploy
    // update, so the mapping, new in this release, would appear only after the canary, and the per-person runs would
    // first run where no alarm rolls them back. Made now, both versions take batches by the alias's weights through the
    // canary; the old one runs only the legacy person for one, which is harmless. Nothing it waits on refers to the alias,
    // even through its own dependencies, except on a stack's first deploy, which has no alias yet.
    calendarQueue.grantConsumeMessages(calendarAlias);
    const queueSource = new EventSourceMapping(calendarFunction, 'CalendarQueueSource', {
      target: calendarFunction,
      eventSourceArn: calendarQueue.queueArn,
      batchSize: 10,
      maxBatchingWindow: Duration.seconds(5),
      reportBatchItemFailures: true,
      maxConcurrency: 4,
    });
    (queueSource.node.defaultChild as CfnEventSourceMapping).functionName = calendarLiveArn;
    if (firstDeploy) queueSource.node.addDependency(calendarAlias);

    // What keeps the expiry mark: TTL's removals only. A delete from anyone else, staging's cleanup included, isn't
    // expiry, and cleanup raises the mark itself before it removes anything.
    fromStream(retentionFunction, retentionAlias, {
      startingPosition: StartingPosition.TRIM_HORIZON,
      batchSize: 100,
      filters: [FilterCriteria.filter({
        eventName: FilterRule.isEqual('REMOVE'),
        userIdentity: { type: FilterRule.isEqual('Service'), principalId: FilterRule.isEqual('dynamodb.amazonaws.com') },
      })],
    });
    // Raising a mark is an UpdateItem. Cleanup also reads the table and removes what has expired. With attachments, a
    // removed attachment's file goes too: it reads the file# item, then deletes it and takes its bytes off meta#storage
    // in one transaction.
    // The expiry backfill reads the whole table too, once (below).
    retentionFunction.addToRolePolicy(new PolicyStatement({
      actions: [...new Set([
        'dynamodb:UpdateItem',
        'dynamodb:Scan',
        ...(retention.cleanup ? ['dynamodb:DeleteItem'] : []),
        ...(config.files ? ['dynamodb:GetItem', 'dynamodb:DeleteItem'] : []),
      ])],
      resources: [table.tableArn],
    }));
    // A record deleted before retention shipped has no TTL attribute, so nothing would ever remove it. The deploy that
    // creates this resource runs the backfill that gives it one (internal/sync/backfill.go), once per environment: a
    // later deploy leaves the resource as it is, and so runs nothing. On the function itself, its newest version, not the
    // alias a canary is still moving. Asynchronous, so the deploy doesn't wait on a scan of the whole table; a failure
    // shows as the function's errors, and Lambda tries twice more. The backfill is idempotent, so to run it again, bump
    // the id.
    new AwsCustomResource(this, 'ExpiryBackfill', {
      onCreate: {
        service: 'Lambda',
        action: 'invoke',
        parameters: { FunctionName: retentionFunction.functionName, InvocationType: 'Event', Payload: JSON.stringify({ backfill: 'expiry' }) },
        physicalResourceId: PhysicalResourceId.of('expiry-backfill-1'),
      },
      policy: AwsCustomResourcePolicy.fromStatements([new PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [retentionFunction.functionArn] })]),
      logGroup: functionLogs('ExpiryBackfillLogs'),
      installLatestAwsSdk: false,
    });
    if (retention.cleanup) {
      const { days, hours, minutes } = retention.cleanup;
      new Schedule(this, 'CleanupSchedule', {
        schedule: ScheduleExpression.rate(Duration.minutes((days * 24 + hours) * 60 + minutes)),
        target: new LambdaInvoke(retentionAlias),
      });
    }

    // Every night, the totals of the day before (backend/internal/totals), in UTC, as CloudWatch counts days: at 9:00, which
    // is 1 or 2 am on the US west coast. It reads the API's log group and nothing else, and writes to the one stream.
    // GetQueryResults takes no resource in IAM: a query's id, which only who started it has, is what it reads by.
    retentionFunction.addToRolePolicy(new PolicyStatement({ actions: ['logs:StartQuery'], resources: [apiLogs.logGroupArn] }));
    retentionFunction.addToRolePolicy(new PolicyStatement({ actions: ['logs:GetQueryResults'], resources: ['*'] }));
    retentionFunction.addToRolePolicy(new PolicyStatement({
      actions: ['logs:PutLogEvents'],
      resources: [this.formatArn({ service: 'logs', resource: 'log-group', resourceName: `${totalsLogs.logGroupName}:log-stream:${totalsStream}`, arnFormat: ArnFormat.COLON_RESOURCE_NAME })],
    }));
    new Schedule(this, 'DailyTotalsSchedule', {
      schedule: ScheduleExpression.cron({ hour: '9', minute: '0' }),
      target: new LambdaInvoke(retentionAlias, { input: ScheduleTargetInput.fromObject({ totals: 'yesterday' }) }),
    });

    // The release canary (cmd/canary): a sync round trip, invoking the API directly as a made-up user of its own. Before
    // a new API version takes traffic, CodeDeploy runs it against that version alone (Deployments, below). Every 5
    // minutes a schedule runs it against the live alias, so a new version's share of traffic sees real requests even
    // with one real user. It isn't split by a canary itself: it's what judges one.
    // The alias by its ARN rather than the resource: the alias waits for the canary to be updated (Deployments, below).
    const apiAliasArn = `${apiFunction.functionArn}:${apiAlias.aliasName}`;
    // Named, so its alarm can name it too: the API's deployment group lists the alarm, and the canary may report to the
    // group, so an alarm that referred to the function would make a loop. CodeDeployHook_ because the deployment
    // group's role may invoke a hook only by that name, through its managed policy, AWSCodeDeployRoleForLambdaLimited.
    // A grant of its own, made in the deploy that adds the hook, would race IAM, as the first staging deploy found.
    const canaryName = `CodeDeployHook_multiscale-${envName}-canary`;
    // Each of its three calls may wait out the API's 25 seconds.
    const canaryFunction = goFunction('CanaryFunction', 'canary', canaryLogs, Duration.minutes(2), {
      API_VERSION: apiFunction.currentVersion.functionArn,
      API_ALIAS: apiAliasArn,
    }, canaryName);
    // Any version or alias of the API, by one pattern, so the grant is the same each release: one that named the new
    // version would change in the deploy that runs the hook, and IAM takes a while to apply a change.
    canaryFunction.addToRolePolicy(new PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [`${apiFunction.functionArn}:*`] }));
    // A run retried would most likely reach the old version and pass, and its first failure is already counted.
    canaryFunction.configureAsyncInvoke({ retryAttempts: 0 });
    new Schedule(this, 'CanarySchedule', {
      schedule: ScheduleExpression.rate(Duration.minutes(5)),
      target: new LambdaInvoke(canaryFunction),
    });

    // Alarms

    const topic = new Topic(this, 'AlarmTopic');
    topic.addSubscription(new EmailSubscription(config.alarmEmail));
    const alarmAction = new SnsAction(topic);
    const fiveMinutes = Duration.minutes(5);
    const custom = (metricName: string, statistic = 'Sum', period = fiveMinutes) => new Metric({ namespace, metricName, statistic, period });
    // Throttled requests by operation: those the API and the worker make through the store (internal/sync), and the
    // consent state's put and update. Not the staging cleanup's scan and deletes, which page themselves to a budget.
    const throttled = (operation: string) => new Metric({
      namespace: 'AWS/DynamoDB',
      metricName: 'ThrottledRequests',
      dimensionsMap: { TableName: table.tableName, Operation: operation },
      statistic: 'Sum',
      period: fiveMinutes,
    });
    const apiOperations = { query: 'Query', batchGet: 'BatchGetItem', get: 'GetItem', transact: 'TransactWriteItems', put: 'PutItem', update: 'UpdateItem' };

    const apiErrorRate = new MathExpression({
      label: '5xx %',
      expression: 'IF(requests > 0, 100 * errors / requests, 0)',
      usingMetrics: { errors: httpApi.metricServerError({ period: fiveMinutes }), requests: httpApi.metricCount({ period: fiveMinutes }) },
      period: fiveMinutes,
    });
    const lambdaErrors = new MathExpression({
      label: 'Lambda errors',
      expression: 'FILL(api, 0) + FILL(calendar, 0) + FILL(retention, 0)',
      usingMetrics: {
        api: apiFunction.metricErrors({ period: fiveMinutes }),
        calendar: calendarFunction.metricErrors({ period: fiveMinutes }),
        retention: retentionFunction.metricErrors({ period: fiveMinutes }),
      },
      period: fiveMinutes,
    });
    const dynamoThrottles = new MathExpression({
      label: "DynamoDB throttles of the API's requests",
      expression: Object.keys(apiOperations).map((id) => `FILL(${id}, 0)`).join(' + '),
      usingMetrics: Object.fromEntries(Object.entries(apiOperations).map(([id, operation]) => [id, throttled(operation)])),
      period: fiveMinutes,
    });

    const anyFailure = (alarmId: string, description: string, metric: Metric | MathExpression, threshold = 1, evaluationPeriods = 1) => {
      const alarm = new Alarm(this, alarmId, {
        alarmDescription: description,
        metric,
        threshold,
        evaluationPeriods,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      alarm.addAlarmAction(alarmAction);
      return alarm;
    };

    const fns = { api: apiFunction, calendar: calendarFunction, retention: retentionFunction };
    const sum = (prefix: string) => Object.keys(fns).map((id) => `FILL(${prefix}${id}, 0)`).join(' + ');
    const settings = forEnv(envName).stack;
    const throttleAlarm = anyFailure('DynamoThrottles', "DynamoDB throttled the API's requests", dynamoThrottles);
    // These also roll a new backend version back while it takes traffic. They watch both versions together. Throttles
    // only where config/env says, prod: staging's test load goes through the API and can throttle at any time.
    const releaseAlarms = [
      anyFailure('Api5xxRate', 'At least 10% of API requests failed with a 5xx', apiErrorRate, 10),
      // Over two periods, since with one user a single slow push is the whole p99.
      anyFailure('ApiLatency', 'API p99 latency was 10 seconds or more for 10 minutes', httpApi.metricLatency({ statistic: 'p99', period: fiveMinutes }), 10_000, 2),
      // At least 3 crashes or timeouts of these functions that are also at least 1% of their invocations, in 5 minutes,
      // so one heavy account's timeout, or one passing SQS or DynamoDB error, rolls nothing back as traffic grows. A new
      // version failing on its whole share is well over 1%. It also pages (config/env/prod.yaml).
      anyFailure('LambdaErrorRate', 'At least 3 Lambda crashes or timeouts that were also 1% of invocations, in 5 minutes', new MathExpression({
        label: 'Lambda errors over the floor and rate',
        expression: 'IF(errors >= 3 AND 100 * errors / invocations >= 1, 1, 0)',
        usingMetrics: {
          errors: new MathExpression({ expression: sum('e'), usingMetrics: Object.fromEntries(Object.entries(fns).map(([id, fn]) => [`e${id}`, fn.metricErrors({ period: fiveMinutes })])), period: fiveMinutes }),
          invocations: new MathExpression({ expression: sum('i'), usingMetrics: Object.fromEntries(Object.entries(fns).map(([id, fn]) => [`i${id}`, fn.metricInvocations({ period: fiveMinutes })])), period: fiveMinutes }),
        },
        period: fiveMinutes,
      })),
      ...(settings.throttleReleaseAlarm ? [throttleAlarm] : []),
      // While there are fewer than 10 runs in five minutes, any failed run, so a deployment with a few people still rolls
      // back a broken worker. Beyond that, at least three that are also at least 2% of them all: one person's lasting
      // failure, a run every 30 minutes, never gets there, and the rate is under the smallest canary share, so a new
      // version failing every run of its 10% still fires it however many people there are. A person's removed token,
      // quota, unticked permission or organisation's policy isn't a failure at all (internal/gcal). A run that couldn't
      // reach Google counts only when its follow-up a minute later can't either; the first counts CalendarUnreachable.
      anyFailure('CalendarFailures', 'A calendar worker run failed while runs were few, or at least 3 and 2% of them did, in 5 minutes', new MathExpression({
        label: 'Failed runs over the floor and rate',
        expression: 'IF((runs < 10 AND FILL(failures, 0) >= 1) OR (FILL(failures, 0) >= 3 AND 100 * FILL(failures, 0) / runs >= 2), 1, 0)',
        usingMetrics: { failures: custom('CalendarRunFailures'), runs: custom('CalendarRunFailures', 'SampleCount') },
        period: fiveMinutes,
      })),
      // Its mapping retries a failing batch until the stream drops it, a day later, so a stuck consumer shows as age.
      anyFailure('RetentionBehind', 'The retention consumer is an hour or more behind the stream', retentionFunction.metric('IteratorAge', { statistic: 'Maximum', period: fiveMinutes }), Duration.hours(1).toMilliseconds()),
      // One failed run is enough: a new version gets about 1 run in 20, so two in a row would almost never come.
      anyFailure('CanaryFailures', "The release canary's sync round trip failed", new Metric({
        namespace: 'AWS/Lambda', metricName: 'Errors', dimensionsMap: { FunctionName: canaryName }, statistic: 'Sum', period: fiveMinutes,
      })),
    ];
    // On a message arriving, not on one being there, which it is for 14 days.
    anyFailure('CalendarDeadLetterAlarm', "A person's calendar run failed three times without recording why", new MathExpression({
      label: 'Dead letters arrived',
      expression: 'DIFF(FILL(visible, 0))',
      usingMetrics: { visible: calendarDeadLetters.metricApproximateNumberOfMessagesVisible({ period: fiveMinutes, statistic: 'Maximum' }) },
      period: fiveMinutes,
    }));
    // The migration reports every half hour whether the legacy connection is safely in its person's own; every report for
    // two hours saying not means someone looks. Not a release alarm: the fallback keeps them syncing meanwhile.
    anyFailure('CalendarLegacyNotMigrated', 'The legacy Google connection has not been migrated for 2 hours',
      custom('CalendarLegacyUnmigrated', 'Minimum', Duration.hours(1)), 1, 2);
    // A wave of people's tokens refused at once, more likely Google's doing than a release's, so not a release alarm.
    anyFailure('CalendarRevocations', "At least half the calendar runs, and 3, found the person's Google access removed", new MathExpression({
      label: 'Runs refused their token',
      expression: 'IF(FILL(revoked, 0) >= 3 AND 100 * FILL(revoked, 0) / runs >= 50, 1, 0)',
      usingMetrics: { revoked: custom('CalendarRevoked'), runs: custom('CalendarRunFailures', 'SampleCount') },
      period: fiveMinutes,
    }));
    // Google push (internal/gcal/push.go). None is a release alarm: each is more likely Google, or a prober, than a
    // release, and push has the person's next full pass, their Refresh and a resync to fall back on (docs/releasing.md).
    // A channel the worker couldn't make or renew: the next run tries again while the old one still delivers, but one
    // that keeps failing leaves a calendar unwatched once the old one expires.
    anyFailure('CalendarChannelRenewals', "A push channel couldn't be made or renewed in the last hour",
      custom('CalendarChannelRenewFailures', 'Sum', Duration.hours(1)));
    // Google's own notifications always pass, so a run of rejections is someone probing the webhook.
    anyFailure('CalendarNotificationsRejected', 'Over 100 push notifications were rejected in 5 minutes',
      custom('CalendarNotificationsRejected'), 101);
    // Shadow's schedule counts each calendar whose events changed though no notification read them. Over 5% of a day's
    // changes, and at least 3, holds push back from prod (docs/releasing.md).
    anyFailure('CalendarMissedNotifications', "Over 5% of a day's calendar changes, and at least 3, came with no notification", new MathExpression({
      label: 'Changes notifications missed',
      expression: 'IF(FILL(missed, 0) >= 3 AND 100 * FILL(missed, 0) / (FILL(missed, 0) + FILL(notified, 0)) > 5, 1, 0)',
      usingMetrics: {
        missed: custom('CalendarMissedChanges', 'Sum', Duration.days(1)),
        notified: custom('CalendarNotifications', 'Sum', Duration.days(1)),
      },
      period: Duration.days(1),
    }));
    // From the route's own metrics, so what happens before the API's code runs counts too.
    const notifyRoute = (metricName: string) => new Metric({
      namespace: 'AWS/ApiGateway',
      metricName,
      dimensionsMap: { ApiId: httpApi.apiId, Stage: '$default', Route: 'POST /calendar/notify' },
      statistic: 'Sum',
      period: fiveMinutes,
    });
    // The webhook answers 500 only when it couldn't check or queue a notification, which Google sends again, with backoff.
    anyFailure('CalendarNotify5xx', 'The push webhook answered 5 or more 500s in 5 minutes', notifyRoute('5xx'), 5);
    // The webhook itself never answers a 4xx, so any is the gateway's throttle: a flood crowding Google out, and since
    // Google doesn't retry a 429, notifications lost. A resync makes them up once it stops (docs/releasing.md).
    anyFailure('CalendarNotifyThrottled', 'The gateway turned away push notifications in the last 5 minutes', notifyRoute('4xx'));
    // The API never answers 429 on /sync, so each is the stage's throttle turning someone's sync away, which the app
    // shows only as a failed sync. From the access log: the route's own 4xx would count expired sign-ins too. Not a
    // release alarm: it's traffic, or one client's flood, outgrowing the throttle, not a release's doing.
    new MetricFilter(this, 'ThrottledSyncsFilter', {
      logGroup: accessLogs,
      filterPattern: FilterPattern.all(FilterPattern.stringValue('$.route', '=', 'POST /sync'), FilterPattern.stringValue('$.status', '=', '429')),
      metricNamespace: namespace,
      metricName: 'ThrottledSyncs',
      metricValue: '1',
    });
    anyFailure('ThrottledSyncs', "The gateway's throttle turned away syncs in the last 5 minutes. See docs/releasing.md.", custom('ThrottledSyncs'));
    // The worker emits CalendarEventsChanged once per successful run, including runs that change nothing, so the
    // sample count is the number of successes. With push on, a person's half-hourly run that asks Google nothing still
    // counts, so this needs no longer period for them.
    new Alarm(this, 'CalendarSilent', {
      alarmDescription: 'The calendar worker has not succeeded for 2 hours',
      metric: custom('CalendarEventsChanged', 'SampleCount', Duration.hours(1)),
      threshold: 1,
      evaluationPeriods: 2,
      comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.BREACHING,
    }).addAlarmAction(alarmAction);
    // Each sync that writes reports its user's size, so the Maximum is the largest writing user's. One who stops writing
    // reports nothing, which leaves the alarm as it was rather than reading as the size falling.
    const largestUser = custom('ItemCollectionSizeGB', 'Maximum');
    new Alarm(this, 'ItemCollectionSize', {
      alarmDescription: "A user's records reached 5 GB of DynamoDB's 10 GB cap per user. See docs/sync.md.",
      metric: largestUser,
      threshold: 5,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.IGNORE,
    }).addAlarmAction(alarmAction);
    // The account function crashing or timing out, as an export too large for its 15 minutes would. Not a release alarm:
    // one person's export says little about the backend a deploy would roll back.
    new Alarm(this, 'AccountFunctionErrors', {
      alarmDescription: 'The account function crashed or timed out on an export or a deletion. Its log lines say which.',
      metric: accountFunction.metricErrors({ period: fiveMinutes }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(alarmAction);
    // A deletion that keeps failing: the schedule tries again every 5 minutes, so three runs in a row mean someone looks.
    // Not a release alarm: one person's deletion says little about the backend a deploy would roll back.
    new Alarm(this, 'AccountDeletionFailing', {
      alarmDescription: "An account's deletion failed on three runs in a row. It keeps trying; its log lines say which step. See docs/retention.md.",
      metric: custom('AccountDeletionFailures'),
      threshold: 1,
      evaluationPeriods: 3,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(alarmAction);
    // A Mac app reports app-signature when Squirrel refused an app whose zip matched its signed SHA-512: the published app
    // is bad, so someone looks at once. Not a release alarm: it says nothing about the backend a deploy would roll back.
    new MetricFilter(this, 'AppSignatureFilter', {
      logGroup: apiLogs,
      filterPattern: FilterPattern.allTerms('client_event', 'app-signature'),
      metricNamespace: namespace,
      metricName: 'AppSignatureFailures',
      metricValue: '1',
    });
    new Alarm(this, 'AppSignature', {
      alarmDescription: "A Mac app refused an app update for its signature: the published app is bad. Stop it spreading with make release-surface, then revert. See docs/releasing.md.",
      metric: custom('AppSignatureFailures'),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(alarmAction);

    // Updates that break on people's devices: ones that went back to an older version, or couldn't download or install one.
    // The API names each such device in a field of its own (internal/api/telemetry.go), never a test user's, and the rule
    // counts the different ones, so one device or connection failing over and over stays 1. It pages (config/env/prod.yaml).
    // Not a release alarm: those roll the backend back, and an update comes from the web bundle or the Mac app.
    // shortcut: a count of devices, not a share, make it a share once bad connections alone reach 3 an hour.
    const brokenUpdates = new CfnInsightRule(this, 'BrokenUpdatesRule', {
      ruleName: `${id}-broken-updates`,
      ruleState: 'ENABLED',
      ruleBody: this.toJsonString({
        Schema: { Name: 'CloudWatchLogRule', Version: 1 },
        LogGroupNames: [apiLogs.logGroupName],
        LogFormat: 'JSON',
        Contribution: { Keys: ['$.brokenUpdateDevice'], Filters: [{ Match: '$.brokenUpdateDevice', IsPresent: true }] },
        AggregateOn: 'Count',
      }),
    });
    anyFailure('UpdatesBroken', 'At least 3 different devices went back to an older version, or failed to download or install an update, within an hour. Stop it spreading with make release-surface, then revert. See docs/releasing.md.', new MathExpression({
      label: 'Devices whose update broke',
      expression: `INSIGHT_RULE_METRIC("${brokenUpdates.ruleName}", "UniqueContributors")`,
      period: Duration.hours(1),
    }), 3).node.addDependency(brokenUpdates);
    // The function's own error would count towards LambdaErrorRate, which pages and rolls releases back.
    anyFailure('DailyTotalsFailed', "A night's totals of what the apps report failed. Run that day again within 13 days. See docs/performance.md, Daily totals.", custom('DailyTotalsFailures'));

    // Deployments: CodeDeploy moves each alias to a new version by config/env's canary, a share of invocations first and
    // the rest after a wait, and moves it back if a release alarm fires on the way. Only code is split like this: the
    // table, IAM, schedules and config change all at once, so they follow the compatibility rules in AGENTS.md.

    const application = new LambdaApplication(this, 'Deployments');
    // Always made, so a release that skips the canary doesn't remove it and the next one finds it again.
    const canaryConfig = new LambdaDeploymentConfig(this, 'Canary', {
      trafficRouting: new TimeBasedCanaryTrafficRouting({ percentage: settings.canaryPercent, interval: Duration.minutes(settings.canaryMinutes) }),
    });
    const deploymentConfig = canary === 'skip' ? LambdaDeploymentConfig.ALL_AT_ONCE : canaryConfig;
    // ALARMS=off, for one release that has to ship while a release alarm fires: CodeDeploy refuses to start while any of
    // its alarms is in ALARM, however old. Set explicitly both ways, so the next release turns them on again.
    const alarmsOff = alarms === 'off';
    const deployment = (id: string, alias: Alias) => {
      const group = new LambdaDeploymentGroup(this, `${id}Deployment`, {
        application,
        alias,
        deploymentConfig,
        alarms: alarmsOff ? [] : releaseAlarms,
        autoRollback: { failedDeployment: true, stoppedDeployment: true, deploymentInAlarm: !alarmsOff },
      });
      if (alarmsOff) (group.node.defaultChild as CfnDeploymentGroup).alarmConfiguration = { enabled: false, alarms: [] };
      // The alias's update runs the deployment as this role, so it waits for the role and every policy on it.
      alias.node.addDependency(group.role);
      return group;
    };
    // Only the API has a check before traffic: the worker and retention can't be run on a made-up input without side
    // effects, so their new versions are judged by the alarms alone.
    deployment('Api', apiAlias).addPreHook(canaryFunction);
    // The hook names the new version in its environment, so it has to be updated before the alias moves.
    apiAlias.node.addDependency(canaryFunction);
    deployment('Calendar', calendarAlias);
    deployment('Retention', retentionAlias);
    deployment('Account', accountAlias);

    // Dashboard

    const width = 12;
    // What the apps report through POST /v1/logs, read with Logs Insights from the API's client_event lines.
    const appEvents = (title: string, view: LogQueryVisualizationType, ...queryLines: string[]) =>
      new LogQueryWidget({ title, width, height: 6, view, logGroupNames: [apiLogs.logGroupName], queryLines: ['filter msg = "client_event"', ...queryLines] });
    // Each day's totals, a line each. A day added up twice has its lines twice, so each takes the largest.
    const dailyTotals = (title: string, view: LogQueryVisualizationType, total: string, ...queryLines: string[]) =>
      new LogQueryWidget({ title, width, height: 6, view, logGroupNames: [totalsLogs.logGroupName], queryLines: [`filter total = "${total}"`, ...queryLines] });
    const dashboard = new Dashboard(this, 'Dashboard', {
      dashboardName: id,
      widgets: [
        [
          new GraphWidget({ title: 'Requests', width, left: [httpApi.metricCount({ period: fiveMinutes }), calendarFunction.metricInvocations({ period: fiveMinutes })] }),
          new GraphWidget({ title: 'Errors', width, left: [httpApi.metricServerError({ period: fiveMinutes }), httpApi.metricClientError({ period: fiveMinutes }), lambdaErrors, dynamoThrottles] }),
        ],
        [
          new GraphWidget({ title: 'Latency', width, left: [httpApi.metricLatency({ period: fiveMinutes, statistic: 'p50' }), httpApi.metricLatency({ period: fiveMinutes, statistic: 'p99' })] }),
          new GraphWidget({ title: 'Sync volume', width, left: [custom('SyncRecordsMerged'), custom('SyncConflictRetries'), custom('SyncRequestsRejected')] }),
        ],
        [
          new GraphWidget({
            title: 'Worker health',
            width,
            left: [custom('CalendarRunFailures'), custom('CalendarUnreachable'), custom('CalendarEventsChanged'), custom('CalendarEventsChanged', 'SampleCount'), custom('CalendarRevoked'), custom('CalendarRateLimited')],
            right: [calendarFunction.metricDuration({ period: fiveMinutes }), calendarQueue.metricApproximateAgeOfOldestMessage({ period: fiveMinutes })],
          }),
          new GraphWidget({ title: 'Largest user (GB of the 10 GB cap)', width, left: [largestUser] }),
        ],
        [
          new GraphWidget({
            title: 'Google push',
            width,
            left: [custom('CalendarNotifications'), custom('CalendarNotificationsRejected'), custom('CalendarMissedChanges')],
            right: [custom('CalendarChannelsRenewed'), custom('CalendarChannelRenewFailures'), custom('CalendarPollOnlySources')],
          }),
        ],
        [
          // Counts only: the account function's lines never say whose.
          new GraphWidget({ title: 'Exports', width, left: [custom('AccountExports'), custom('AccountExportFailures')] }),
          new GraphWidget({ title: 'Account deletions', width, left: [custom('AccountDeletionsStarted'), custom('AccountsDeleted'), custom('AccountDeletionFailures')] }),
        ],
        [
          appEvents('App memory (MB), by platform and version', LogQueryVisualizationType.LINE,
            'filter ispresent(`process.memory.usage`)',
            'stats max(`process.memory.usage`) / 1048576 as app_mb by bin(5m), `app.platform`, `service.version`'),
          appEvents('App memory, by platform and version', LogQueryVisualizationType.TABLE,
            'filter ispresent(`process.memory.usage`)',
            'stats count_distinct(`session.id`) as runs, avg(`process.memory.usage`) / 1048576 as avg_mb, pct(`process.memory.usage`, 95) / 1048576 as p95_mb, max(`process.memory.usage`) / 1048576 as max_mb by `app.platform`, `service.version`',
            'sort `service.version` desc'),
        ],
        [
          appEvents('How app runs ended', LogQueryVisualizationType.TABLE,
            'filter event = "app.last_session"',
            'fields @timestamp, `app.platform` as platform, `service.version` as version, `app.last_session.state` as ended, `process.memory.peak` / 1048576 as peak_mb, `app.memory_warnings` as warnings, `app.uptime` as uptime_s, `device.model.identifier` as device, `os.version` as os',
            'sort @timestamp desc',
            'limit 20'),
          appEvents('App errors', LogQueryVisualizationType.TABLE,
            'filter event = "exception"',
            'stats count(*) as times by `app.platform`, `service.version`, `exception.type`, `code.file.path`, `code.line.number`',
            'sort times desc',
            'limit 20'),
        ],
        [
          appEvents('App events by screen', LogQueryVisualizationType.TABLE,
            'stats count(*) as events, max(`process.memory.usage`) / 1048576 as max_mb, avg(`browser.dom.nodes`) as dom_nodes by `app.platform`, `service.version`, `app.screen.name`, event',
            'sort events desc'),
        ],
        [
          // Each over-the-air update check: current, ready, needs-app, or failed with where it stopped or why native
          // code refused the release.
          appEvents('Update checks', LogQueryVisualizationType.TABLE,
            'filter event = "app.update.check"',
            'stats count(*) as checks, count_distinct(`device.id`) as devices by `app.platform`, `service.version`, `app.update.outcome`, `app.update.failure`, `app.update.build`',
            'sort checks desc',
            'limit 20'),
          // A downloaded bundle that never drew the app, reported by the bundle the app went back to.
          appEvents('Updates rolled back', LogQueryVisualizationType.TABLE,
            'filter event = "app.update.rollback"',
            'stats count(*) as times, count_distinct(`device.id`) as devices by `app.platform`, `app.update.build`, `service.version`',
            'sort times desc',
            'limit 20'),
        ],
        // The server's performance KPIs, here for this environment's own traffic (docs/performance.md).
        serverWidgets(accessLogs, [apiLogs, calendarLogs, retentionLogs]),
        [
          new TextWidget({
            width: 2 * width,
            height: 2,
            markdown: '## Daily totals\nOne point a day, in UTC, so pick a range of days. Kept for 13 months, with no account or device in them. See docs/performance.md, Daily totals.',
          }),
        ],
        [
          dailyTotals('Active devices a day, by platform', LogQueryVisualizationType.LINE, 'devices', 'stats max(devices) as active by bin(1d), platform'),
          dailyTotals('Devices a day, by version', LogQueryVisualizationType.TABLE, 'versions', 'stats max(devices) as ran by day, platform, version', 'sort day desc, platform asc, ran desc'),
        ],
        [
          dailyTotals('How updates went a day', LogQueryVisualizationType.TABLE, 'updates', 'stats max(devices) as on_devices, max(times) as in_all by day, platform, outcome', 'sort day desc, platform asc, on_devices desc'),
          dailyTotals('Milestones a day', LogQueryVisualizationType.TABLE, 'milestones', 'stats max(devices) as on_devices, max(times) as in_all by day, milestone, platform', 'sort day desc, milestone asc'),
        ],
        // Battery (docs/performance.md): report-only, split by version so a release's change shows as a step.
        [
          new TextWidget({
            width: 2 * width,
            height: 2,
            markdown: '## Battery\nReport-only: no budgets until two weeks of data, then the 90th percentile of a good week plus a margin. See docs/performance.md, Battery.',
          }),
        ],
        [
          // Each app.sync.count says how many minutes with the app open it covers, so 60 of those make an hour. Lines from
          // before the API wrote the minutes are left out. A sync loop shows here first.
          appEvents('Syncs per active hour, by platform', LogQueryVisualizationType.LINE,
            'filter event = "app.sync.count" and ispresent(`sync.minutes`)',
            'stats sum(`sync.count`) * 60 / sum(`sync.minutes`) as syncs_per_hour by bin(1h), `app.platform`'),
          appEvents('Syncs per active hour, by platform and version', LogQueryVisualizationType.TABLE,
            'filter event = "app.sync.count" and ispresent(`sync.minutes`)',
            'stats sum(`sync.count`) * 60 / sum(`sync.minutes`) as syncs_per_hour, sum(`sync.bytes`) * 60 / sum(`sync.minutes`) / 1048576 as mb_per_hour, count_distinct(`device.id`) as devices by `app.platform`, `service.version`',
            'sort `service.version` desc'),
        ],
        [
          // The menu bar app with nobody using it, which should be close to nothing. Booleans are matched as the API
          // writes them in the line.
          appEvents('Mac app idle wakeups a second, window closed, on battery', LogQueryVisualizationType.LINE,
            'filter event = "app.energy.sample" and @message like /"energy.window_visible":false/ and @message like /"device.battery.charging":false/',
            'stats avg(`energy.idle_wakeups_per_s`) as idle_wakeups_per_s by bin(1h), `energy.process`'),
          appEvents('Mac app, window closed, on battery, by process and version', LogQueryVisualizationType.TABLE,
            'filter event = "app.energy.sample" and @message like /"energy.window_visible":false/ and @message like /"device.battery.charging":false/',
            'stats pct(`energy.idle_wakeups_per_s`, 50) as wakeups_p50, pct(`energy.idle_wakeups_per_s`, 90) as wakeups_p90, pct(`energy.cpu_percent`, 50) as cpu_p50, pct(`energy.cpu_percent`, 90) as cpu_p90, count_distinct(`device.id`) as devices by `energy.process`, `service.version`',
            'sort `service.version` desc'),
        ],
        [
          // One event per device per day, so percentiles across events are across devices.
          appEvents('iPhone energy per device per day (MetricKit), by version', LogQueryVisualizationType.TABLE,
            'filter event = "app.energy.daily"',
            'stats count_distinct(`device.id`) as devices, pct(`energy.cpu_seconds`, 50) as cpu_s_p50, pct(`energy.cpu_seconds`, 90) as cpu_s_p90, pct(`energy.background_seconds`, 50) as background_s_p50, pct(`energy.background_seconds`, 90) as background_s_p90, pct(`energy.cellular_bytes`, 50) / 1048576 as cellular_mb_p50, pct(`energy.cellular_bytes`, 90) / 1048576 as cellular_mb_p90, pct(`energy.hang_seconds`, 90) as hang_s_p90 by `service.version`',
            'sort `service.version` desc'),
          // iOS stopping the app for CPU in the background, or disk writes: Apple's own "this app drained" signal. The
          // frame is a binary and an offset, which the build's symbols name.
          appEvents('iPhone CPU and disk exceptions (MetricKit)', LogQueryVisualizationType.TABLE,
            'filter event = "app.energy.exception"',
            'stats count(*) as times, count_distinct(`device.id`) as devices by `service.version`, `energy.exception.kind`, `code.function`',
            'sort times desc',
            'limit 20'),
        ],
      ],
    });
    // The performance KPIs, in the spec's sections, where CI's results are published.
    if (settings.performanceDashboard) perfDashboard(this, `${id}-performance`, accessLogs, [apiLogs, calendarLogs, retentionLogs, canaryLogs]);

    // Budgets cover the whole account, so with both environments in one account either one's alert means the total.
    // Above the API's edge, about $8 a month on its own, so the alert still means something has grown.
    new CfnBudget(this, 'Budget', {
      budget: { budgetName: id, budgetType: 'COST', timeUnit: 'MONTHLY', budgetLimit: { amount: 15, unit: 'USD' } },
      notificationsWithSubscribers: [{
        notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' },
        subscribers: [{ subscriptionType: 'EMAIL', address: config.alarmEmail }],
      }],
    });

    // Attachments, once make files-key has put a signing key in the environment's config (docs/setup.md). A file goes
    // from the device straight to a private bucket, by a PUT the API presigns after checking its size, type, the hourly
    // limit and the quota, and comes back through CloudFront, which serves only links the API signed: one file for 5
    // minutes each. Nothing runs at the edge and no WAF sits there: CloudFront checks the signature itself, and the API
    // counts downloads as it hands the links out.
    const files = config.files;
    // The apps' pages: the web app on the zone, the Mac app's own scheme (frontend/electron/main.ts), the iPhone's web
    // view, and wherever browser tests sign in to this environment from.
    const appOrigins = [...new Set([
      ...(webUrl ? [webUrl] : []),
      'multiscale-app://app',
      'capacitor://localhost',
      ...config.auth.signInCallbackUrls.filter((url) => url.startsWith('http://localhost')).map((url) => new URL(url).origin),
    ])];
    const filesBucket = files ? new Bucket(this, 'Files', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // So a delete is final: a file goes when its record does (docs/retention.md).
      versioned: false,
      // A guard against unfinished uploads, which an export's streamed upload can leave. No expiry for attachments' files,
      // since the record decides when one goes, and no move to Infrequent Access, whose 128 KB minimum and retrieval fees
      // cost more than they save at these sizes. An export goes a day after it's built: its link lasts minutes.
      lifecycleRules: [
        { abortIncompleteMultipartUploadAfter: Duration.days(1) },
        { prefix: 'exports/', expiration: Duration.days(1) },
      ],
      // PUT for the presigned uploads, which go straight from the apps. GET and HEAD for downloads: CloudFront forwards
      // Origin, which is in its cache key, and S3 answers CORS, as for the release feed, since CloudFront's own CORS
      // headers turned out to be missing from some cached copies.
      cors: [{
        allowedMethods: [HttpMethods.PUT, HttpMethods.GET, HttpMethods.HEAD],
        allowedOrigins: appOrigins,
        allowedHeaders: ['content-type', 'content-disposition', 'x-amz-checksum-sha256'],
        maxAge: Duration.days(1).toSeconds(),
      }],
    }) : undefined;
    const filesHost = files && config.dns?.zone ? `files.${config.dns.zone}` : undefined;
    const filesUploadUrl = filesBucket ? `https://${filesBucket.bucketRegionalDomainName}` : undefined;
    let filesUrl: string | undefined;

    let releaseBucket: Bucket | undefined;
    let apiOrigin: string | undefined;
    let zone: PublicHostedZone | undefined;
    let delegation: CrossAccountZoneDelegationRecord | undefined;
    let signInChecks: SignInChecks | undefined;

    // DNS: this environment's own zone, delegated from the domain in the control account, serving the API on api.<zone>
    // and sign-in on auth.<zone>.

    if (config.dns?.zone) {
      zone = new PublicHostedZone(this, 'Zone', { zoneName: config.dns.zone });
      // shortcut: the delegation handler's log group keeps CloudWatch's default retention, since CDK offers no setting and it
      // logs a few lines per deploy; give it 30 days if it ever logs more.
      delegation = new CrossAccountZoneDelegationRecord(this, 'ZoneDelegation', {
        delegatedZone: zone,
        // loadConfig only allows a zone together with control.yaml's dns section. By id, so no other zone with the
        // domain's name can be picked.
        parentHostedZoneId: control!.dns!.hostedZoneId,
        delegationRole: Role.fromRoleArn(this, 'DelegationRole', `arn:${this.partition}:iam::${control!.aws.account}:role/${DELEGATION_ROLE_NAME}`),
      });
      // On staging alone, whatever prod's setting comes to be: they make accounts, and take anyone's mail.
      if (codes && envName === 'staging') signInChecks = new SignInChecks(this, 'SignInChecks', { userPool, zone, delegation });
      // ACM checks its record over public DNS, which only reaches the zone once it's delegated.
      const certificate = new Certificate(this, 'ApiCertificate', { domainName: apiHost!, validation: CertificateValidation.fromDns(zone) });
      certificate.node.addDependency(delegation);
      const apiDomain = new DomainName(this, 'ApiDomain', { domainName: apiHost!, certificate });
      new ApiMapping(this, 'ApiMapping', { api: httpApi, domainName: apiDomain, stage });
      // api.<zone> points at CloudFront (ApiEdge), which sends each request to the gateway on a name of its own,
      // api-origin.<zone>, with a header from SSM. The API refuses any request the gateway hands it without that header
      // (cmd/api), so nothing reaches it round the edge, by either name. The gateway's domain for api.<zone> stays, so its
      // certificate and the validation record CloudFront's certificate for the same name renews by stay as they are.
      const originHost = `api-origin.${config.dns.zone}`;
      const originCertificate = new Certificate(this, 'ApiOriginCertificate', { domainName: originHost, validation: CertificateValidation.fromDns(zone) });
      originCertificate.node.addDependency(delegation);
      const originDomain = new DomainName(this, 'ApiOriginDomain', { domainName: originHost, certificate: originCertificate });
      new ApiMapping(this, 'ApiOriginMapping', { api: httpApi, domainName: originDomain, stage });
      const originRecord = new ARecord(this, 'ApiOriginRecord', {
        zone,
        recordName: originHost,
        target: RecordTarget.fromAlias(new ApiGatewayv2DomainProperties(originDomain.regionalDomainName, originDomain.regionalHostedZoneId)),
      });
      const originSecretParameter = `${ssmPrefix}/origin-verify`;
      const edge = new ApiEdge(this, 'ApiEdge', { hostname: apiHost!, zone, delegation, originHost, originSecretParameter, alarmEmail: config.alarmEmail });
      // CloudFront sends nothing until its origin's name resolves. Not until its mapping too: the mapping waits for the
      // stage, which waits for the API's alias, which waits for api.<zone> to move (below), a loop CloudFormation refuses.
      // In an update the mapping is made as the domain is, minutes before CloudFront has deployed.
      edge.distribution.node.addDependency(originRecord);
      // The version that refuses direct requests waits for api.<zone> to move, so no request already on its way straight
      // to the gateway is turned away.
      const apiRecord = new ARecord(this, 'ApiRecord', { zone, recordName: apiHost, target: RecordTarget.fromAlias(new CloudFrontTarget(edge.distribution)) });
      apiFunction.addEnvironment('ORIGIN_VERIFY_PARAM', originSecretParameter);
      apiFunction.addToRolePolicy(new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: originSecretParameter.slice(1) })],
      }));
      apiFunction.node.addDependency(apiRecord);
      apiOrigin = originHost;
      dashboard.addWidgets(new GraphWidget({ title: 'Edge blocks (us-east-1)', width, left: edge.blocked }));

      // Releases, as the release pipeline publishes them: the Mac app's disk image on downloads.<zone>, the feed
      // the apps update from on release.<zone>, and the web app on the zone itself. One private bucket, a folder per host.
      // The apps fetch the feed from their own origins: app:// on the Mac, capacitor:// on iPhone. S3 answers CORS and
      // Origin is in the release host's cache key, so every cached copy suits the request it's served to. CloudFront's
      // own CORS headers turned out to be missing from some cached copies.
      releaseBucket = new Bucket(this, 'Releases', {
        blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
        encryption: BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        cors: [{ allowedMethods: [HttpMethods.GET, HttpMethods.HEAD], allowedOrigins: ['*'] }],
      });

      // The web app: the build the apps run, on the zone's own name. Sign-in comes back to /auth/callback, which only the
      // app's page answers. Sign-in sits in the browser's storage, so the page runs only its own scripts: the Mac app's
      // policy (electron/security.ts), plus WebAssembly for SQLite and no framing. SQLite's worker falls under script-src.
      // With attachments it also uploads to the bucket, fetches from the files host and shows images from blob: URLs.
      const webCertificate = new DnsValidatedCertificate(this, 'WebCertificate', { domainName: config.dns.zone, hostedZone: zone, region: 'us-east-1' });
      webCertificate.node.addDependency(delegation);
      const webDistribution = new Distribution(this, 'WebDistribution', {
        defaultBehavior: {
          origin: S3BucketOrigin.withOriginAccessControl(releaseBucket, { originPath: '/web' }),
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          responseHeadersPolicy: new ResponseHeadersPolicy(this, 'WebHeaders', {
            securityHeadersBehavior: {
              ...securityHeaders,
              contentSecurityPolicy: {
                contentSecurityPolicy: [
                  "default-src 'none'",
                  "script-src 'self' 'wasm-unsafe-eval'",
                  "style-src 'self' 'unsafe-inline'",
                  `img-src 'self' data:${files ? ' blob:' : ''}`,
                  "font-src 'self'",
                  `connect-src 'self' https://${apiHost} https://${authHost}${files ? ` https://${filesHost} ${filesUploadUrl}` : ''}`,
                  "base-uri 'none'",
                  "form-action 'none'",
                  "frame-ancestors 'none'",
                ].join('; '),
                override: true,
              },
            },
          }),
        },
        defaultRootObject: 'index.html',
        errorResponses: [403, 404].map((httpStatus) => ({ httpStatus, responseHttpStatus: 200, responsePagePath: '/index.html' })),
        domainNames: [config.dns.zone],
        certificate: webCertificate,
        priceClass: PriceClass.PRICE_CLASS_100,
      });
      // Cognito also refuses a custom domain whose parent doesn't resolve.
      const apex = new ARecord(this, 'ZoneApexRecord', { zone, target: RecordTarget.fromAlias(new CloudFrontTarget(webDistribution)) });
      // Cognito serves sign-in through CloudFront, which only takes us-east-1 certificates. Deprecated, but the
      // replacement needs a second stack, which would need this one's zone while this one needs its certificate.
      const authCertificate = new DnsValidatedCertificate(this, 'AuthCertificate', { domainName: authHost!, hostedZone: zone, region: 'us-east-1' });
      authCertificate.node.addDependency(delegation);
      // Beside the prefix domain, which builds made before it keep signing in through.
      const authDomain = userPool.addDomain('AuthDomain', { customDomain: { domainName: authHost!, certificate: authCertificate } });
      authDomain.node.addDependency(apex);
      new ARecord(this, 'AuthRecord', { zone, recordName: authHost, target: RecordTarget.fromAlias(new UserPoolDomainTarget(authDomain)) });

      // Same certificate reasoning as auth.
      const byOrigin = new CachePolicy(this, 'ReleaseCachePolicy', {
        headerBehavior: CacheHeaderBehavior.allowList('Origin'),
        enableAcceptEncodingGzip: true,
        enableAcceptEncodingBrotli: true,
      });
      const releaseCertificate = new DnsValidatedCertificate(this, 'ReleaseCertificate', {
        domainName: downloadsHost!,
        subjectAlternativeNames: [releaseHost!],
        hostedZone: zone,
        region: 'us-east-1',
      });
      releaseCertificate.node.addDependency(delegation);
      // No CORS here: S3 answers it.
      const releaseHeaders = new ResponseHeadersPolicy(this, 'ReleaseHeaders', { securityHeadersBehavior: securityHeaders });
      for (const [id, host, folder] of [['Downloads', downloadsHost!, 'downloads'], ['Release', releaseHost!, 'release']] as const) {
        const distribution = new Distribution(this, `${id}Distribution`, {
          defaultBehavior: {
            origin: S3BucketOrigin.withOriginAccessControl(releaseBucket, { originPath: `/${folder}` }),
            viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            responseHeadersPolicy: releaseHeaders,
            ...(folder === 'release' ? { cachePolicy: byOrigin } : {}),
          },
          domainNames: [host],
          certificate: releaseCertificate,
          priceClass: PriceClass.PRICE_CLASS_100,
        });
        new ARecord(this, `${id}Record`, { zone, recordName: host, target: RecordTarget.fromAlias(new CloudFrontTarget(distribution)) });
      }
    }

    if (files && filesBucket) {
      // Every configured key is trusted, so a rotation adds the new one, moves the API to it, then drops the old.
      const publicKeys = Object.fromEntries(Object.entries(files.keys).map(([name, encodedKey]) => [name, new PublicKey(this, `FilesKey${name}`, { encodedKey })]));
      // Same certificate reasoning as auth.
      const filesCertificate = zone && filesHost ? new DnsValidatedCertificate(this, 'FilesCertificate', { domainName: filesHost, hostedZone: zone, region: 'us-east-1' }) : undefined;
      if (filesCertificate) filesCertificate.node.addDependency(delegation!);
      const filesDistribution = new Distribution(this, 'FilesDistribution', {
        defaultBehavior: {
          origin: S3BucketOrigin.withOriginAccessControl(filesBucket),
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
          trustedKeyGroups: [new KeyGroup(this, 'FilesKeys', { items: Object.values(publicKeys) })],
          cachePolicy: new CachePolicy(this, 'FilesCachePolicy', { headerBehavior: CacheHeaderBehavior.allowList('Origin') }),
          // Nothing a file holds runs on this host: no sniffing a type it wasn't given, and a page that loads nothing and
          // runs no script. The API also uploads anything but a JPEG or PNG as an attachment to save.
          responseHeadersPolicy: new ResponseHeadersPolicy(this, 'FilesHeaders', {
            securityHeadersBehavior: {
              ...securityHeaders,
              contentSecurityPolicy: { contentSecurityPolicy: "default-src 'none'; sandbox", override: true },
            },
          }),
        },
        ...(filesCertificate ? { domainNames: [filesHost!], certificate: filesCertificate } : {}),
        priceClass: PriceClass.PRICE_CLASS_100,
      });
      if (zone && filesHost) new ARecord(this, 'FilesRecord', { zone, recordName: filesHost, target: RecordTarget.fromAlias(new CloudFrontTarget(filesDistribution)) });
      filesUrl = filesHost ? `https://${filesHost}` : `https://${filesDistribution.distributionDomainName}`;

      const signingKey = `${ssmPrefix}/files/${files.signWith}`;
      apiFunction.addEnvironment('FILES_UPLOAD_URL', filesUploadUrl!);
      apiFunction.addEnvironment('FILES_URL', filesUrl);
      apiFunction.addEnvironment('FILES_KEY_ID', publicKeys[files.signWith]!.publicKeyId);
      apiFunction.addEnvironment('FILES_KEY_PARAM', signingKey);
      retentionFunction.addEnvironment('FILES_BUCKET', filesBucket.bucketName);
      // The presigned PUTs are signed with the API's own role, so it may put objects, and only under u/.
      apiFunction.addToRolePolicy(new PolicyStatement({ actions: ['s3:PutObject'], resources: [filesBucket.arnForObjects('u/*')] }));
      // Only the configured keys, beside the Google secrets. Every one, not only signWith: the role is shared by every
      // version, so when signWith moves, the version still taking traffic through the canary, or a rollback, reads the old.
      apiFunction.addToRolePolicy(new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: Object.keys(files.keys).map((name) => this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `${ssmPrefix}/files/${name}`.slice(1) })),
      }));
      // A file goes when its record does.
      retentionFunction.addToRolePolicy(new PolicyStatement({ actions: ['s3:DeleteObject'], resources: [filesBucket.arnForObjects('u/*')] }));
      // An export reads a person's files and puts its zip under exports/; a deletion lists and deletes both. Each
      // person's are under their own prefix, which the function names from their sub.
      accountFunction.addEnvironment('FILES_BUCKET', filesBucket.bucketName);
      accountFunction.addToRolePolicy(new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [filesBucket.bucketArn],
        // IfExists: a GetObject of a key that isn't there checks ListBucket with no prefix, and only then answers 404
        // rather than 403, as an export of a file whose upload never finished needs.
        conditions: { StringLikeIfExists: { 's3:prefix': ['u/*', 'exports/*'] } },
      }));
      accountFunction.addToRolePolicy(new PolicyStatement({ actions: ['s3:GetObject'], resources: [filesBucket.arnForObjects('u/*')] }));
      accountFunction.addToRolePolicy(new PolicyStatement({
        actions: ['s3:PutObject', 's3:AbortMultipartUpload'],
        resources: [filesBucket.arnForObjects('exports/*')],
      }));
      accountFunction.addToRolePolicy(new PolicyStatement({
        actions: ['s3:DeleteObject'],
        resources: [filesBucket.arnForObjects('u/*'), filesBucket.arnForObjects('exports/*')],
      }));
    }

    // Paging: the alarms config/env lists go to the central paging bus, in another account, whose pager pages someone
    // for a prod account. Only where the private config names that bus and config/env lists alarms: prod's, so staging
    // sends nothing. The rest of the alarms only email.
    const pagingIds: readonly string[] = forEnv(envName).paging.alarms;
    const paging = config.paging && pagingIds.length > 0 ? new PagingLink(this, 'PagingLink', {
      busArn: config.paging.busArn,
      alarms: pagingIds.map((id) => {
        const alarm = this.node.tryFindChild(id);
        if (!(alarm instanceof Alarm)) throw new Error(`config/env/${envName}.yaml's paging.alarms names ${id}, which is no alarm in the stack`);
        return alarm;
      }),
      alarmAction,
    }) : undefined;

    // What the release pipeline (lib/pipeline-stack.ts) signs in as to test this environment: the deployed suites' reads,
    // and the release bucket's, to see what each surface serves. The steps that sign in as it install and run npm
    // packages, so it writes nothing, but for making and deleting throwaway accounts on staging. Only the publishing step, which runs none, writes the release bucket, as the publish
    // role below. The pipeline deploys through CDK's bootstrap roles instead.
    // By account and name rather than by the role itself, which IAM would need to exist before this.
    const pipelineRole = (name: string) => new AccountPrincipal(pipelineAccount).withConditions({
      ArnEquals: { 'aws:PrincipalArn': `arn:${this.partition}:iam::${pipelineAccount}:role/${name}` },
    });
    if (pipelineAccount && releaseBucket) {
      const release = new Role(this, 'ReleaseRole', { roleName: RELEASE_ROLE_NAME, assumedBy: pipelineRole(PIPELINE_ROLE_NAME) });
      // The suites' users' passwords by name, beside the Google secrets the Lambdas read: not every password under the
      // environment's path, which holds the App Store reviewer's too.
      release.addToPolicy(new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: ['test', 'second-test', 'history'].map((user) => this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `multiscale/${envName}/${user}-user-password` })),
      }));
      // The checks of the real sign-in service: throwaway accounts, through a function that touches no others, the emails
      // they're sent, and the server's client's secret, to sign them in as the server will.
      if (signInChecks) {
        signInChecks.throwaway.grantInvoke(release);
        signInChecks.mailbox.grantRead(release);
        release.addToPolicy(new PolicyStatement({
          actions: ['ssm:GetParameter'],
          resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: serverSecretParameter.slice(1) })],
        }));
      }
      // Smoke: that logs and metrics arrive. GetMetricStatistics has no resource to scope it to.
      release.addToPolicy(new PolicyStatement({ actions: ['logs:FilterLogEvents'], resources: [apiLogs.logGroupArn, calendarLogs.logGroupArn] }));
      release.addToPolicy(new PolicyStatement({ actions: ['cloudwatch:GetMetricStatistics'], resources: ['*'] }));
      // The nightly publishes CI's performance results to the dashboard (scripts/perf-publish.sh): that namespace alone.
      if (settings.performanceDashboard) {
        release.addToPolicy(new PolicyStatement({ actions: ['cloudwatch:PutMetricData'], resources: ['*'], conditions: { StringEquals: { 'cloudwatch:namespace': PERF_NAMESPACE } } }));
      }
      // Smoke: PagingSmoke to ALARM and back, a test page down the paging path. No other alarm: set to OK, one could
      // hide an incident, and set to ALARM it would page and roll a canary back.
      if (paging) release.addToPolicy(new PolicyStatement({ actions: ['cloudwatch:SetAlarmState'], resources: [paging.smoke.alarmArn] }));
      // The outputs the app builds and suites read.
      release.addToPolicy(new PolicyStatement({ actions: ['cloudformation:DescribeStacks'], resources: [this.stackId] }));
      releaseBucket.grantRead(release);

      // What the publishing step signs in as: the outputs, which name the bucket and hosts, and the release bucket, to
      // upload a version and switch each surface to it. Nothing it does deletes anything, so it may not.
      const publish = new Role(this, 'PublishRole', { roleName: PUBLISH_ROLE_NAME, assumedBy: pipelineRole(PUBLISHER_ROLE_NAME) });
      publish.addToPolicy(new PolicyStatement({ actions: ['cloudformation:DescribeStacks'], resources: [this.stackId] }));
      releaseBucket.grantRead(publish);
      releaseBucket.grantPut(publish);
    }

    // Read by scripts/deploy.sh, scripts/smoke.sh and the setup guide.

    const outputs: Record<string, string> = {
      ApiUrl: apiUrl,
      Region: this.region,
      UserPoolId: userPool.userPoolId,
      AppClientId: appClient.userPoolClientId,
      TestClientId: testClient.userPoolClientId,
      ...(serverClient ? { ServerClientId: serverClient.userPoolClientId } : {}),
      // For the integration suite's checks of the real sign-in service.
      ...(signInChecks ? { ThrowawayFunction: signInChecks.throwaway.functionName, CheckMailbox: signInChecks.mailbox.bucketName } : {}),
      CognitoDomain: authHost ? `https://${authHost}` : domain.baseUrl(),
      ApiLogGroup: apiLogs.logGroupName,
      CalendarLogGroup: calendarLogs.logGroupName,
      // For make calendar-resync, which invokes the worker's live alias.
      CalendarWorker: calendarLiveArn,
      // Each day's totals of what the apps report, to read without the reports themselves.
      DailyTotalsLogGroup: totalsLogs.logGroupName,
      MetricNamespace: namespace,
      GoogleRedirectUri: `${apiUrl}/calendar/callback`,
      AlarmTopicArn: topic.topicArn,
      TableName: table.tableName,
      ...(releaseBucket ? { ReleaseBucket: releaseBucket.bucketName, ReleaseUrl: `https://${releaseHost}`, DownloadsUrl: `https://${downloadsHost}`, WebUrl: webUrl! } : {}),
      // The gateway's own name behind CloudFront, for the integration suite's check that it refuses requests sent there.
      ...(apiOrigin ? { ApiOrigin: apiOrigin } : {}),
      // Where the app fetches and uploads files, which its content policy names.
      ...(filesUrl ? { FilesUrl: filesUrl, FilesUploadUrl: filesUploadUrl! } : {}),
      // For the smoke check's test page, which it watches the link's rule deliver.
      ...(paging ? { PagingSmokeAlarm: paging.smoke.alarmName, PagingRule: (paging.node.findChild('Rule') as Rule).ruleName } : {}),
    };
    for (const [name, value] of Object.entries(outputs)) new CfnOutput(this, name, { value });
  }
}
