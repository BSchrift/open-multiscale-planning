import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { App } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { forEnv } from '@multiscale/config';
import { MultiscaleStack } from '../lib/stack.ts';
import type { Config, ControlConfig } from '../lib/config.ts';

const config: Config = {
  aws: { account: '111111111111', region: 'us-west-2', profile: 'test' },
  alarmEmail: 'alarms@example.com',
  auth: { cognitoDomainPrefix: 'multiscale-test', signInCallbackUrls: ['multiscale://auth/callback'] },
};
const control: ControlConfig = { aws: { account: '333333333333', region: 'us-west-2', profile: 'control' }, dns: { domain: 'example.net', hostedZoneId: 'Z0PARENTZONE' } };

function build(envName: 'staging' | 'prod' = 'staging', backendDist = '/nonexistent', requireBinaries = false, withConfig = config, canary?: 'skip', alarms?: 'off', firstDeploy?: boolean) {
  return new MultiscaleStack(new App(), `Multiscale-${envName}`, { envName, config: withConfig, control, backendDist, requireBinaries, canary, alarms, firstDeploy });
}

type Resource = { Type: string; Properties: Record<string, any>; DeletionPolicy?: string; DependsOn?: string | string[] };
let t: Template;
let all: Record<string, Resource>;
const ofType = (type: string) => Object.entries(all).filter(([, r]) => r.Type === type);
const logicalId = (prefix: string) => {
  const hit = Object.keys(all).find((id) => id.startsWith(prefix) && all[id].Type === 'AWS::Lambda::Function');
  assert.ok(hit, `no function ${prefix}`);
  return hit;
};
const policyFor = (functionPrefix: string) => {
  const role = (all[logicalId(functionPrefix)].Properties.Role as any)['Fn::GetAtt'][0];
  const statements = ofType('AWS::IAM::Policy')
    .filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === role))
    .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as any[]);
  return statements.map((s) => ({ ...s, Action: [s.Action].flat() as string[] }));
};
const actions = (functionPrefix: string) => policyFor(functionPrefix).flatMap((s) => s.Action);
// A stream mapping names its function as <name>:<alias>, from the alias's ARN.
const mappedTo = (mapping: Resource) => JSON.stringify(mapping.Properties.FunctionName).match(/"Ref":"(\w+)"/)?.[1];
const aliasOf = (functionPrefix: string) => {
  const hit = Object.keys(all).find((id) => id.startsWith(`${functionPrefix}Live`) && all[id].Type === 'AWS::Lambda::Alias');
  assert.ok(hit, `no alias for ${functionPrefix}`);
  return hit;
};
// Every host tells browsers to use only HTTPS for a year, not to sniff types, and to send only the origin to other sites.
const assertStandardHeaders = (template: Template, distribution: any) => {
  const policy = template.findResources('AWS::CloudFront::ResponseHeadersPolicy')[distribution.DefaultCacheBehavior.ResponseHeadersPolicyId?.Ref];
  assert.ok(policy, `${distribution.Aliases} sends no response headers`);
  const headers = policy.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig;
  assert.deepEqual(headers.StrictTransportSecurity, { AccessControlMaxAgeSec: 31536000, IncludeSubdomains: false, Preload: false, Override: true });
  assert.deepEqual(headers.ContentTypeOptions, { Override: true });
  assert.deepEqual(headers.ReferrerPolicy, { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true });
};

before(() => {
  t = Template.fromStack(build());
  all = t.toJSON().Resources;
});

describe('sign-in', () => {
  it('turns self sign-up off and keeps the pool', () => {
    t.hasResource('AWS::Cognito::UserPool', {
      Properties: { AdminCreateUserConfig: { AllowAdminCreateUserOnly: true }, UserPoolTier: 'ESSENTIALS', DeletionProtection: 'ACTIVE' },
      DeletionPolicy: 'Retain',
    });
  });

  it('has a hosted UI domain from config', () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolDomain', { Domain: 'multiscale-test' });
  });

  it('app client is code flow only, with no secret and long-lived refresh tokens', () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'app',
      GenerateSecret: false,
      AllowedOAuthFlows: ['code'],
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthScopes: ['openid', 'email'],
      CallbackURLs: ['multiscale://auth/callback'],
      LogoutURLs: ['multiscale://auth/callback'],
      ExplicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      RefreshTokenValidity: 60 * 24 * 365,
      TokenValidityUnits: Match.objectLike({ RefreshToken: 'minutes' }),
    });
  });

  it('signing out can end on the page of a web app run on this Mac, which has no zone', () => {
    const local = Template.fromStack(build('staging', '/nonexistent', false, { ...config, auth: { ...config.auth, signInCallbackUrls: ['http://localhost:5199/auth/callback'] } }));
    local.hasResourceProperties('AWS::Cognito::UserPoolClient', { ClientName: 'app', LogoutURLs: ['http://localhost:5199/auth/callback', 'http://localhost:5199/'] });
  });

  it('test client signs in by password so that the integration suite has real tokens, and has no hosted flow', () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'integration-test',
      GenerateSecret: false,
      ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_PASSWORD_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']),
      AllowedOAuthFlows: Match.absent(),
    });
  });
});

describe('codes from an authenticator app', () => {
  const zoned = (envName: 'staging' | 'prod') => new MultiscaleStack(new App(), `Multiscale-${envName}`, {
    envName, config: { ...config, dns: { zone: `${envName}.example.net` } }, control, backendDist: '/nonexistent', requireBinaries: false, pipelineAccount: '333333333333',
  });
  let staging: Template;
  let resources: Record<string, Resource>;
  before(() => {
    staging = Template.fromStack(zoned('staging'));
    resources = staging.toJSON().Resources;
  });
  const only = (type: string, prefix = '') => {
    const found = Object.keys(resources).filter((id) => id.startsWith(prefix) && resources[id].Type === type);
    assert.equal(found.length, 1, `${type} ${prefix}: ${found}`);
    return found[0]!;
  };
  const statementsOf = (functionPrefix: string) => {
    const role = resources[only('AWS::Lambda::Function', functionPrefix)].Properties.Role['Fn::GetAtt'][0];
    return Object.values(resources).filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === role))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as any[]);
  };

  it("are optional on staging, from an app only, and prod's pool, clients, roles and records are as they were", () => {
    staging.hasResourceProperties('AWS::Cognito::UserPool', { MfaConfiguration: 'OPTIONAL', EnabledMfas: ['SOFTWARE_TOKEN_MFA'] });
    const prod = Template.fromStack(zoned('prod'));
    prod.hasResourceProperties('AWS::Cognito::UserPool', { MfaConfiguration: Match.absent(), EnabledMfas: Match.absent(), SmsConfiguration: Match.absent() });
    prod.resourceCountIs('AWS::Cognito::UserPoolClient', 2);
    for (const type of ['Custom::ClientSecret', 'AWS::SES::EmailIdentity', 'AWS::SES::ReceiptRuleSet', 'AWS::SES::ReceiptRule']) prod.resourceCountIs(type, 0);
    assert.doesNotMatch(JSON.stringify(prod.toJSON()), /check-mail|server-client-secret|[Tt]hrowaway/);
  });

  it("are set up through the server's own client, which has a secret and comes back only to the API", () => {
    staging.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'server',
      GenerateSecret: true,
      AllowedOAuthFlows: ['code'],
      AllowedOAuthScopes: ['openid', 'aws.cognito.signin.user.admin'],
      CallbackURLs: ['https://api.staging.example.net/account/authenticator/callback'],
      ExplicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      PreventUserExistenceErrors: 'ENABLED',
    });
    // Nobody else's may ask for that permission.
    for (const client of Object.values(resources).filter((r) => r.Type === 'AWS::Cognito::UserPoolClient' && r.Properties.ClientName !== 'server')) {
      assert.ok(!(client.Properties.AllowedOAuthScopes ?? []).includes('aws.cognito.signin.user.admin'), client.Properties.ClientName);
    }
    // Its tokens, which carry it, aren't the API's.
    const audiences = JSON.stringify(Object.values(resources).filter((r) => r.Type === 'AWS::ApiGatewayV2::Authorizer').map((r) => r.Properties.JwtConfiguration.Audience));
    assert.ok(!audiences.includes(only('AWS::Cognito::UserPoolClient', 'UserPoolServerClient')), audiences);
  });

  it("keep the server's client's secret in SSM, copied there by the deploy and never in the template", () => {
    const { ServiceToken, ...properties } = resources[only('Custom::ClientSecret')].Properties;
    assert.ok(ServiceToken);
    assert.deepEqual(properties, {
      UserPoolId: { Ref: only('AWS::Cognito::UserPool') },
      ClientId: { Ref: only('AWS::Cognito::UserPoolClient', 'UserPoolServerClient') },
      Parameter: '/multiscale/staging/sign-in/server-client-secret',
    });
    assert.ok(!JSON.stringify(resources).includes('"ClientSecret"'));
    const [describePool, put] = statementsOf('ClientSecretFunction');
    assert.deepEqual([describePool.Action, put.Action], ['cognito-idp:DescribeUserPoolClient', 'ssm:PutParameter']);
    assert.match(JSON.stringify(put.Resource), /:parameter\/multiscale\/staging\/sign-in\/server-client-secret"/);
  });

  it('are checked on throwaway accounts, whose emails are kept for a day', () => {
    const pool = { 'Fn::GetAtt': [only('AWS::Cognito::UserPool'), 'Arn'] };
    for (const s of statementsOf('SignInChecksThrowaway')) {
      assert.deepEqual(s.Resource, pool);
      assert.ok([s.Action].flat().every((a: string) => a.startsWith('cognito-idp:')), JSON.stringify(s.Action));
    }
    const mailbox = only('AWS::S3::Bucket', 'SignInChecksMailbox');
    const { LifecycleConfiguration, PublicAccessBlockConfiguration } = resources[mailbox].Properties;
    assert.equal(LifecycleConfiguration.Rules[0].ExpirationInDays, 1);
    assert.ok(Object.values(PublicAccessBlockConfiguration).every(Boolean));
    staging.hasResourceProperties('AWS::SES::ReceiptRule', { Rule: { Enabled: true, Recipients: ['check-mail.staging.example.net'], Actions: [{ S3Action: { BucketName: { Ref: mailbox } } }] } });
    staging.hasResourceProperties('AWS::Route53::RecordSet', { Type: 'MX', Name: 'check-mail.staging.example.net.', ResourceRecords: ['10 inbound-smtp.us-west-2.amazonaws.com'] });
  });

  it("let the release role on staging read those emails and the server's client's secret, and call that one function, and nothing more", () => {
    const role = Object.keys(resources).find((id) => resources[id].Properties?.RoleName === 'multiscale-release')!;
    const statements = Object.values(resources).filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === role))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as any[]);
    const invoke = statements.filter((s) => [s.Action].flat().some((a: string) => a.startsWith('lambda:')));
    assert.equal(invoke.length, 1);
    assert.deepEqual([...new Set([invoke[0].Resource].flat().map((r: any) => JSON.stringify(r).match(/"(SignInChecksThrowaway\w*)"/)?.[1]))], [only('AWS::Lambda::Function', 'SignInChecksThrowaway')]);
    const mailbox = statements.filter((s) => JSON.stringify(s.Resource).includes('SignInChecksMailbox')).flatMap((s) => [s.Action].flat());
    assert.ok(mailbox.length > 0 && mailbox.every((a: string) => /^s3:(Get|List)/.test(a)), mailbox.join());
    assert.ok(!statements.some((s) => [s.Action].flat().some((a: string) => a.startsWith('cognito-idp:'))));
    assert.ok(statements.some((s) => s.Action === 'ssm:GetParameter' && JSON.stringify(s.Resource).includes('sign-in/server-client-secret')));
  });

  it("leave a staging with no zone without the checks' accounts and mailbox, since there's nowhere to send the mail", () => {
    t.resourceCountIs('AWS::SES::EmailIdentity', 0);
    t.hasResourceProperties('AWS::Cognito::UserPool', { MfaConfiguration: 'OPTIONAL' });
  });
});

describe('the second test user', () => {
  const withSecond = (envName: 'staging' | 'prod', capabilities: string[]) => {
    const integration = { testUser: 'test@example.net', secondTestUser: 'second-test@example.net', capabilities };
    return Template.fromStack(build(envName, '/nonexistent', false, { ...config, integration })).toJSON().Resources as Record<string, Resource>;
  };
  const ids = (resources: Record<string, Resource>, type: string) => Object.keys(resources).filter((id) => resources[id].Type === type);

  it("is made by each deploy that has secondUser in integration.capabilities, with its password beside the first test user's", () => {
    for (const envName of ['staging', 'prod'] as const) {
      const resources = withSecond(envName, ['googleClient', 'secondUser']);
      const users = ids(resources, 'Custom::TestUser');
      assert.equal(users.length, 1, envName);
      const { ServiceToken, ...properties } = resources[users[0]].Properties;
      assert.ok(ServiceToken, envName);
      assert.deepEqual(properties, {
        UserPoolId: { Ref: ids(resources, 'AWS::Cognito::UserPool')[0] },
        Username: 'second-test@example.net',
        Parameter: `/multiscale/${envName}/second-test-user-password`,
      });
    }
  });

  it('is not made without secondUser', () => {
    assert.deepEqual(ofType('Custom::TestUser'), []);
    assert.deepEqual(ids(withSecond('staging', ['googleClient']), 'Custom::TestUser'), []);
  });

  it('is made by a function that may only look up, make and set the password of users in this pool, and only write its own password', () => {
    const resources = withSecond('staging', ['googleClient', 'secondUser']);
    const fn = Object.keys(resources).find((id) => id.startsWith('TestUserFunction') && resources[id].Type === 'AWS::Lambda::Function')!;
    assert.ok(fn);
    assert.equal(resources[fn].Properties.Runtime, 'nodejs26.x');
    assert.deepEqual(resources[fn].Properties.Architectures, ['arm64']);
    const role = resources[fn].Properties.Role['Fn::GetAtt'][0];
    const statements = ids(resources, 'AWS::IAM::Policy')
      .filter((id) => resources[id].Properties.Roles.some((r: any) => r.Ref === role))
      .flatMap((id) => resources[id].Properties.PolicyDocument.Statement as any[])
      .map((s) => ({ Action: [s.Action].flat().sort(), Resource: JSON.stringify(s.Resource) }));
    const pool = ids(resources, 'AWS::Cognito::UserPool')[0];
    assert.deepEqual(statements.map((s) => s.Action), [
      ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminGetUser', 'cognito-idp:AdminSetUserPassword'],
      ['ssm:GetParameter', 'ssm:PutParameter'],
    ]);
    assert.equal(statements[0].Resource, JSON.stringify({ 'Fn::GetAtt': [pool, 'Arn'] }));
    assert.match(statements[1].Resource, /:parameter\/multiscale\/staging\/second-test-user-password"/);
    assert.doesNotMatch(statements[1].Resource, /\*/);
  });

  it("keeps the function's logs for 30 days, as every function's", () => {
    const resources = withSecond('staging', ['googleClient', 'secondUser']);
    const fn = Object.keys(resources).find((id) => id.startsWith('TestUserFunction') && resources[id].Type === 'AWS::Lambda::Function')!;
    const group = resources[fn].Properties.LoggingConfig.LogGroup.Ref;
    assert.equal(resources[group].Properties.RetentionInDays, 30);
  });
});

describe('API', () => {
  const route = (key: string) => {
    const hit = ofType('AWS::ApiGatewayV2::Route').find(([, r]) => r.Properties.RouteKey === key);
    assert.ok(hit, `no route ${key}`);
    return hit[1].Properties;
  };

  it('has exactly the fifteen routes, the files ones whether or not the environment stores files', () => {
    const keys = ofType('AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties.RouteKey).sort();
    assert.deepEqual(keys, [
      'GET /account/export', 'GET /calendar/callback', 'GET /files/usage', 'POST /account/delete', 'POST /account/export', 'POST /account/status',
      'POST /calendar/connect', 'POST /calendar/disconnect', 'POST /calendar/finish', 'POST /calendar/notify', 'POST /calendar/refresh',
      'POST /files/download', 'POST /files/upload', 'POST /sync', 'POST /v1/logs',
    ]);
  });

  it("protects every route with the JWT authorizer except Google's callback and notifications and a lapsed token's account status", () => {
    for (const key of [
      'POST /sync', 'POST /calendar/connect', 'POST /calendar/finish', 'POST /calendar/refresh', 'POST /calendar/disconnect', 'POST /v1/logs',
      'POST /files/upload', 'POST /files/download', 'GET /files/usage', 'POST /account/export', 'GET /account/export', 'POST /account/delete',
    ]) {
      assert.equal(route(key).AuthorizationType, 'JWT', key);
      assert.ok(route(key).AuthorizerId, key);
    }
    // The API checks a lapsed token's signature itself, against the pool's keys.
    for (const key of ['GET /calendar/callback', 'POST /calendar/notify', 'POST /account/status']) assert.equal(route(key).AuthorizationType, 'NONE', key);
  });

  it('authorizer accepts the app and test clients, from this pool', () => {
    const [[, a]] = ofType('AWS::ApiGatewayV2::Authorizer');
    assert.equal(a.Properties.AuthorizerType, 'JWT');
    assert.equal(a.Properties.JwtConfiguration.Audience.length, 2);
    assert.match(JSON.stringify(a.Properties.JwtConfiguration.Issuer), /cognito-idp/);
  });

  it('allows browser-style preflight from the app, which has no fixed web origin', () => {
    // The build and device headers must be allowed a release before any app sends them, or every request fails its
    // preflight.
    t.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      ProtocolType: 'HTTP',
      CorsConfiguration: Match.objectLike({
        AllowOrigins: ['*'],
        AllowHeaders: Match.arrayWith(['authorization', 'content-type', 'x-multiscale-build', 'x-multiscale-device']),
      }),
    });
    const cors = ofType('AWS::ApiGatewayV2::Api')[0][1].Properties.CorsConfiguration;
    assert.notEqual(cors.AllowCredentials, true);
  });

  it('writes access logs without the query string, which carries the Google code', () => {
    const [[, stage]] = ofType('AWS::ApiGatewayV2::Stage');
    assert.equal(stage.Properties.StageName, '$default');
    assert.equal(stage.Properties.AutoDeploy, true);
    assert.ok(stage.Properties.AccessLogSettings.DestinationArn);
    const format = stage.Properties.AccessLogSettings.Format;
    assert.match(format, /\$context\.routeKey/);
    assert.doesNotMatch(format, /path|querystring|authorizer\.claims/i);
    assert.ok(stage.Properties.DefaultRouteSettings.ThrottlingRateLimit > 0);
  });

  it("gives Google's notifications per-route metrics, and a throttle no lower than every other route's", () => {
    const [[, stage]] = ofType('AWS::ApiGatewayV2::Stage');
    const notify = stage.Properties.RouteSettings['POST /calendar/notify'];
    assert.equal(notify.DetailedMetricsEnabled, true);
    // A lower limit would take less of a flood to crowd Google's own out, and Google doesn't retry a 429.
    assert.equal(notify.ThrottlingRateLimit, stage.Properties.DefaultRouteSettings.ThrottlingRateLimit);
    assert.equal(notify.ThrottlingBurstLimit, stage.Properties.DefaultRouteSettings.ThrottlingBurstLimit);
  });

  it('writes access log lines that stay valid JSON when the gateway reports an error', () => {
    const [[, stage]] = ofType('AWS::ApiGatewayV2::Stage');
    // AWS fills $context.error.messageString with an already quoted string and every other variable bare.
    const line = stage.Properties.AccessLogSettings.Format
      .replace(/\$context\.error\.messageString/g, '"Unauthorized"')
      .replace(/\$context\.[\w.]+/g, 'Unauthorized');
    assert.equal(JSON.parse(line).error, 'Unauthorized');
  });
});

describe('Lambdas', () => {
  // Apart from the deploy's own: CDK's custom resource function, for its one invoke of the expiry backfill, and the two
  // that copy the server's sign-in client's secret to SSM.
  const goFunctions = () => ofType('AWS::Lambda::Function').filter(([id]) => !id.startsWith('AWS') && !id.startsWith('ClientSecret'));
  it('are exactly five arm64 Go functions', () => {
    const fns = goFunctions();
    assert.equal(fns.length, 5);
    for (const [, f] of fns) {
      assert.deepEqual(f.Properties.Architectures, ['arm64']);
      assert.equal(f.Properties.Runtime, 'provided.al2023');
      assert.equal(f.Properties.Handler, 'bootstrap');
    }
  });

  it('each has its own role', () => {
    const roles = new Set(goFunctions().map(([, f]) => f.Properties.Role['Fn::GetAtt'][0]));
    assert.equal(roles.size, 5);
  });

  it('get what they need through the environment', () => {
    const env = all[logicalId('Api')].Properties.Environment.Variables;
    assert.ok(env.TABLE_NAME);
    assert.equal(env.ENV_NAME, 'staging');
    assert.equal(env.SSM_PREFIX, '/multiscale/staging');
    // Exactly what the Go code reads: the metric namespace comes from ENV_NAME there, so it isn't passed twice.
    assert.deepEqual(Object.keys(env).sort(), [
      'ACCOUNT_FUNCTION_NAME', 'API_URL', 'APP_RETURN_URLS', 'CALENDAR_QUEUE_URL', 'ENV_NAME', 'GOOGLE_TOKEN_KEY', 'SSM_PREFIX', 'TABLE_NAME',
      'TEST_CLIENT_ID', 'USER_POOL_CLIENT_IDS', 'USER_POOL_ID',
    ]);
    // A Google consent goes back only to where sign-in does.
    assert.equal(env.APP_RETURN_URLS, 'multiscale://auth/callback');
    // The app's client and the integration suite's, which a lapsed token may be from.
    assert.equal(env.USER_POOL_CLIENT_IDS['Fn::Join'][1].length, 3);
    assert.ok(env.API_URL);
    const worker = all[logicalId('Calendar')].Properties.Environment.Variables;
    assert.ok(worker.TABLE_NAME);
    // Where Google posts the notifications for the channels the worker makes.
    assert.deepEqual(worker.API_URL, env.API_URL);
    assert.equal(worker.SSM_PREFIX, '/multiscale/staging');
    // Both start runs through the queue and read people's tokens with the key.
    for (const vars of [env, worker]) {
      assert.deepEqual(vars.CALENDAR_QUEUE_URL, { Ref: ofType('AWS::SQS::Queue').find(([id]) => id.startsWith('CalendarQueue'))![0] });
      assert.deepEqual(vars.GOOGLE_TOKEN_KEY, { 'Fn::GetAtt': [ofType('AWS::KMS::Key')[0][0], 'Arn'] });
    }
    // The retention periods are built into the binaries, picked by ENV_NAME, so they aren't passed here.
    const retention = all[logicalId('Retention')].Properties.Environment.Variables;
    assert.ok(retention.TABLE_NAME);
    assert.equal(retention.ENV_NAME, 'staging');
    const accounts = all[logicalId('Account')].Properties;
    // The Google key and queue, which ending a deleted account's Google connection reads, as the API's and the worker's do.
    assert.deepEqual(Object.keys(accounts.Environment.Variables).sort(), ['CALENDAR_QUEUE_URL', 'ENV_NAME', 'GOOGLE_TOKEN_KEY', 'SSM_PREFIX', 'TABLE_NAME', 'USER_POOL_ID']);
    // Lambda's most: an export of a five-year history with its photos takes a while.
    assert.equal(accounts.Timeout, 900);
  });

  it('gives the API four times the CPU of the calendar and retention functions, for building and gzipping pages', () => {
    // Lambda's CPU grows with its memory, and a first sync's pages are up to 2,000 records each.
    const memory = (prefix: string) => all[logicalId(prefix)].Properties.MemorySize;
    assert.equal(memory('Api'), 1024);
    assert.equal(memory('Calendar'), 256);
    assert.equal(memory('Retention'), 256);
  });

  it("gives the account function the memory a zip's upload needs, no reserved concurrency, and no retries", () => {
    const accounts = all[logicalId('Account')].Properties;
    assert.ok(accounts.MemorySize >= 1024, String(accounts.MemorySize));
    // Reserving any would fail the deploy while an account's concurrency limit is under 100 more than what's reserved,
    // as staging's 10 is. One export at a time per person, and the delete gate, bound it instead.
    assert.equal(accounts.ReservedConcurrentExecutions, undefined);
    for (const [, fn] of ofType('AWS::Lambda::Function')) assert.equal(fn.Properties.ReservedConcurrentExecutions, undefined);
    // The API starts jobs on the alias, so that's where retries are turned off: a retried export or deletion only adds
    // to what the app's next request or the schedule does anyway.
    const configs = ofType('AWS::Lambda::EventInvokeConfig').filter(([, r]) => JSON.stringify(r.Properties.FunctionName).includes(logicalId('Account')));
    assert.equal(configs.length, 1);
    assert.equal(configs[0]![1].Properties.MaximumRetryAttempts, 0);
    assert.match(JSON.stringify(configs[0]![1].Properties.Qualifier), new RegExp(aliasOf('Account')));
  });

  it("names the integration suite's users to the API, which never deletes them", () => {
    const resources = Template.fromStack(build('staging', '/nonexistent', false, {
      ...config, integration: { testUser: 'integration-test@example.com', secondTestUser: 'second-test@example.com', capabilities: ['secondUser'] },
    } as Config)).toJSON().Resources as Record<string, Resource>;
    const api = Object.entries(resources).find(([id, r]) => id.startsWith('ApiFunction') && r.Type === 'AWS::Lambda::Function')![1];
    assert.equal(api.Properties.Environment.Variables.PROTECTED_EMAILS, 'integration-test@example.com,second-test@example.com');
  });

  it("keeps the app's and the integration suite's tokens to an hour, which the account function's mark outlasts", () => {
    // The mark stays for Settle after the sign-in goes, which only works while no token either client can be issued
    // lives longer: the API takes both.
    const source = readFileSync(join(import.meta.dirname, '../../backend/internal/account/account.go'), 'utf8');
    const settle = Number(source.match(/Settle = (\d+) \* time\.Minute/)?.[1]);
    assert.ok(settle > 60, `Settle is ${settle} minutes`);
    const clients = ofType('AWS::Cognito::UserPoolClient').filter(([id]) => id.startsWith('UserPoolAppClient') || id.startsWith('UserPoolTestClient'));
    assert.equal(clients.length, 2);
    for (const [id, { Properties: client }] of clients) {
      for (const field of ['AccessTokenValidity', 'IdTokenValidity']) {
        const minutes = client[field] === undefined ? 60 : client.TokenValidityUnits?.[field === 'AccessTokenValidity' ? 'AccessToken' : 'IdToken'] === 'minutes' ? client[field] : client[field] * 60;
        assert.ok(minutes <= 60 && minutes < settle, `${id} ${field}: ${minutes} minutes`);
      }
    }
  });
});

describe('table', () => {
  it('is on demand with the keys, by_seq index, stream, PITR, deletion protection and retain', () => {
    t.hasResource('AWS::DynamoDB::Table', {
      Properties: {
        BillingMode: 'PAY_PER_REQUEST',
        KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
        LocalSecondaryIndexes: [{
          IndexName: 'by_seq',
          KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'seq', KeyType: 'RANGE' }],
          Projection: { ProjectionType: 'ALL' },
        }],
        // The old image, for the sequence number of what TTL removed.
        StreamSpecification: { StreamViewType: 'OLD_IMAGE' },
        TimeToLiveSpecification: { AttributeName: 'expires_at', Enabled: true },
        // docs/retention.md and the privacy policy say a deleted account stays in backups for 35 days.
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true, RecoveryPeriodInDays: 35 },
        DeletionProtectionEnabled: true,
      },
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
  });

  // The calendar worker reads only the blocks that reach its window: those that end after it starts. Keys only, so a
  // block costs the index a few bytes; the worker reads the blocks it finds from the table.
  it('finds time blocks by when they end', () => {
    const [table] = Object.values(t.findResources('AWS::DynamoDB::Table'));
    assert.deepEqual(table.Properties.GlobalSecondaryIndexes, [{
      IndexName: 'by_block_end',
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'block_end', KeyType: 'RANGE' }],
      Projection: { ProjectionType: 'KEYS_ONLY' },
    }]);
    assert.ok(table.Properties.AttributeDefinitions.some((a: { AttributeName: string; AttributeType: string }) => a.AttributeName === 'block_end' && a.AttributeType === 'N'));
  });

  it('names the keys DynamoDB throttles, and only those, on staging and prod', () => {
    for (const template of [t, Template.fromStack(build('prod'))]) {
      const [table] = Object.values(template.findResources('AWS::DynamoDB::Table'));
      assert.deepEqual(table.Properties.ContributorInsightsSpecification, { Enabled: true, Mode: 'THROTTLED_KEYS' });
      // CloudFormation and DynamoDB take contributor insights on a table or a global index only, not on by_seq.
      assert.equal(table.Properties.LocalSecondaryIndexes[0].ContributorInsightsSpecification, undefined);
    }
  });
});

describe('calendar triggers', () => {
  it('runs every 30 minutes from EventBridge Scheduler', () => {
    t.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'rate(30 minutes)',
      Target: Match.objectLike({ Arn: { Ref: aliasOf('Calendar') } }),
    });
  });

  it('runs from the stream with a 60 second window, for its inputs only and not the record it writes itself', () => {
    const [, mapping] = ofType('AWS::Lambda::EventSourceMapping').find(([, m]) => mappedTo(m) === aliasOf('Calendar'))!;
    assert.equal(mapping.Properties.MaximumBatchingWindowInSeconds, 60);
    const pattern = JSON.parse(mapping.Properties.FilterCriteria.Filters[0].Pattern);
    // Events take their titles from tasks and practices, so renaming one is an input too.
    assert.deepEqual(pattern.dynamodb.Keys.sk.S, [
      { prefix: 'rec#time_block#' }, { prefix: 'rec#task#' }, { prefix: 'rec#practice#' }, { prefix: 'rec#calendar_source#' },
    ]);
    assert.ok(mapping.Properties.MaximumRetryAttempts <= 3, 'the next run fixes anything a failed one missed');
  });

  // Every person's run goes through one queue, the API's refresh included, so its concurrency bounds Google's load and
  // the worker's however many people there are.
  it("runs each person's run from the queue, ten at a time, at bounded concurrency, handing back only failures", () => {
    const queueId = ofType('AWS::SQS::Queue').find(([id]) => id.startsWith('CalendarQueue'))![0];
    const [, mapping] = ofType('AWS::Lambda::EventSourceMapping').find(([, m]) => JSON.stringify(m.Properties.EventSourceArn).includes(queueId))!;
    assert.deepEqual(mapping.Properties.FunctionName, { 'Fn::Join': ['', [{ 'Fn::GetAtt': [logicalId('Calendar'), 'Arn'] }, ':live']] });
    assert.equal(mapping.Properties.BatchSize, 10);
    assert.deepEqual(mapping.Properties.FunctionResponseTypes, ['ReportBatchItemFailures']);
    assert.ok(mapping.Properties.ScalingConfig.MaximumConcurrency <= 5, 'the bound keeps Google under 10,000 calls a minute');
    const queue = all[queueId].Properties;
    // Long enough that a run still going is never handed out again: six times the worker's timeout, as Lambda advises.
    assert.ok(queue.VisibilityTimeout >= 6 * all[logicalId('Calendar')].Properties.Timeout);
    assert.equal(queue.RedrivePolicy.maxReceiveCount, 3);
    assert.equal(queue.SqsManagedSseEnabled, true);
  });

  // By the alias's ARN, with nothing that waits on the alias: anything that refers to the alias, even through another
  // resource, waits for its CodeDeploy update, so the mapping would first appear after the canary, and the per-person
  // runs would first run where no alarm rolls them back. Only a stack's first deploy, which has no alias yet, makes the
  // mapping wait for it.
  it('names the alias by ARN and waits on nothing that waits on it, so it exists through the canary', () => {
    const queueMapping = (template: Template) => {
      const resources = template.toJSON().Resources as Record<string, Resource & { DependsOn?: string | string[] }>;
      const queueId = Object.keys(resources).find((id) => id.startsWith('CalendarQueue') && resources[id].Type === 'AWS::SQS::Queue')!;
      return { resources, mapping: Object.values(resources).find((r) => r.Type === 'AWS::Lambda::EventSourceMapping' && JSON.stringify(r.Properties.EventSourceArn).includes(queueId))! };
    };
    const { resources, mapping } = queueMapping(t);
    assert.doesNotMatch(JSON.stringify(mapping), new RegExp(`"${aliasOf('Calendar')}"`));
    // Nothing it depends on refers to the alias, directly or through its own dependencies.
    const refersToAlias = (id: string, seen = new Set<string>()): boolean => {
      if (seen.has(id)) return false;
      seen.add(id);
      const r = resources[id];
      if (id === aliasOf('Calendar') || JSON.stringify(r.Properties ?? {}).includes(`"${aliasOf('Calendar')}"`)) return true;
      return [r.DependsOn ?? []].flat().some((d) => refersToAlias(d, seen));
    };
    for (const d of [mapping.DependsOn ?? []].flat()) assert.ok(!refersToAlias(d), `depends on ${d}`);
    // A first deploy waits for the alias, which an update already has.
    const first = queueMapping(Template.fromStack(build('staging', '/nonexistent', false, config, undefined, undefined, true)));
    const alias = Object.keys(first.resources).find((id) => id.startsWith('CalendarLive') && first.resources[id].Type === 'AWS::Lambda::Alias')!;
    assert.ok([first.mapping.DependsOn ?? []].flat().includes(alias), JSON.stringify(first.mapping.DependsOn));
  });

  // On arrivals, not on what's there: a message stays up to 14 days, and an alarm on the count would stay in alarm.
  it('alarms when a run lands in the dead-letter queue, outside the release alarms', () => {
    const dead = ofType('AWS::CloudWatch::Alarm').find(([id]) => id.startsWith('CalendarDeadLetterAlarm'))![1].Properties;
    const [expression] = dead.Metrics.filter((m: any) => m.Expression);
    assert.match(expression.Expression, /DIFF/);
    assert.equal(dead.Metrics.find((m: any) => m.MetricStat).MetricStat.Metric.MetricName, 'ApproximateNumberOfMessagesVisible');
    assert.equal(dead.Threshold, 1);
  });
});

describe("people's Google tokens", () => {
  it('are encrypted with a key of their own, rotated, and kept if the stack goes', () => {
    const [[, key], ...others] = ofType('AWS::KMS::Key');
    assert.equal(others.length, 0);
    assert.equal(key.Properties.EnableKeyRotation, true);
    assert.equal(key.DeletionPolicy, 'Retain');
  });

  const condition = { StringEquals: { 'kms:EncryptionContext:purpose': 'google-refresh-token', 'kms:EncryptionContext:env': 'staging' } };

  // Only the API seals tokens, at consent. Deleting an account ends its Google connection, which opens the token to
  // revoke it at Google.
  it('may be encrypted only by the API, decrypted by it, the worker and the account function, with this key alone, only for this environment and purpose', () => {
    const kms = (fn: string) => policyFor(fn).filter((s) => s.Action.some((a: string) => a.startsWith('kms:')));
    assert.deepEqual(kms('Api').flatMap((s) => s.Action).sort(), ['kms:Decrypt', 'kms:Encrypt']);
    assert.deepEqual(kms('Calendar').flatMap((s) => s.Action), ['kms:Decrypt']);
    assert.deepEqual(kms('Account').flatMap((s) => s.Action), ['kms:Decrypt']);
    for (const s of [...kms('Api'), ...kms('Calendar'), ...kms('Account')]) {
      assert.deepEqual(s.Condition, condition);
      assert.deepEqual(s.Resource, { 'Fn::GetAtt': [ofType('AWS::KMS::Key')[0][0], 'Arn'] });
    }
  });

  // The key's own policy lets the account administer it, never use it, so only the two roles can, whatever IAM says.
  it("lets only the three functions' roles use the key, by its own policy", () => {
    const [[, key]] = ofType('AWS::KMS::Key');
    const statements = key.Properties.KeyPolicy.Statement as any[];
    const role = (fn: string) => (all[logicalId(fn)].Properties.Role as any)['Fn::GetAtt'][0];
    const uses = statements.filter((s) => [s.Action].flat().some((a: string) => a === 'kms:Decrypt' || a === 'kms:Encrypt' || a === 'kms:*'));
    for (const s of uses) {
      assert.deepEqual(s.Condition, condition);
      for (const principal of [s.Principal.AWS].flat()) assert.ok([role('Api'), role('Calendar'), role('Account')].includes(principal['Fn::GetAtt']?.[0]), JSON.stringify(principal));
    }
    const decrypt = uses.filter((s) => [s.Action].flat().includes('kms:Decrypt')).flatMap((s) => [s.Principal.AWS].flat().map((p: any) => p['Fn::GetAtt'][0]));
    assert.deepEqual(decrypt.sort(), [role('Api'), role('Calendar'), role('Account')].sort());
    const encrypt = uses.filter((s) => [s.Action].flat().includes('kms:Encrypt')).flatMap((s) => [s.Principal.AWS].flat().map((p: any) => p['Fn::GetAtt'][0]));
    assert.deepEqual(encrypt, [role('Api')]);
  });
});

describe('retention', () => {
  const mapping = (template: Template) => {
    const id = Object.entries(template.toJSON().Resources as Record<string, Resource>).find(([k, r]) => k.startsWith('RetentionLive') && r.Type === 'AWS::Lambda::Alias')![0];
    return Object.values(template.toJSON().Resources as Record<string, Resource>).find((r) => r.Type === 'AWS::Lambda::EventSourceMapping' && mappedTo(r) === id)!;
  };

  it("reads only TTL's removals from the stream, from as far back as it holds", () => {
    const m = mapping(t);
    assert.equal(m.Properties.StartingPosition, 'TRIM_HORIZON');
    assert.deepEqual(JSON.parse(m.Properties.FilterCriteria.Filters[0].Pattern), {
      eventName: ['REMOVE'],
      userIdentity: { type: ['Service'], principalId: ['dynamodb.amazonaws.com'] },
    });
  });

  it('runs the expiry backfill once, when the deploy creates it, on the newest version and without waiting for it', () => {
    for (const env of ['staging', 'prod'] as const) {
      const resources = Object.values(Template.fromStack(build(env)).toJSON().Resources as Record<string, Resource>);
      const backfill = resources.filter((r) => r.Type === 'Custom::AWS');
      assert.equal(backfill.length, 1, env);
      const create = JSON.stringify(backfill[0].Properties.Create);
      assert.match(create, /\\"action\\":\\"invoke\\"/);
      assert.match(create, /\\"InvocationType\\":\\"Event\\"/);
      assert.match(create, /backfill.*expiry/);
      assert.match(create, /\\"physicalResourceId\\":\{\\"id\\":\\"expiry-backfill-1\\"\}/);
      // The function by name, so $LATEST, the version this deploy made, not the alias a canary moves.
      assert.match(create, /\{"Ref":"RetentionFunction\w+"\}/);
      assert.equal(backfill[0].Properties.Update, undefined, 'a later deploy runs nothing');
    }
  });

  it("runs staging's cleanup every 4 minutes, from retention.yaml, and prod has none", () => {
    t.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'rate(4 minutes)',
      Target: Match.objectLike({ Arn: { Ref: aliasOf('Retention') } }),
    });
    const prod = Template.fromStack(build('prod'));
    const prodSchedules = Object.values(prod.toJSON().Resources as Record<string, Resource>).filter((r) => r.Type === 'AWS::Scheduler::Schedule');
    // The nightly totals', the worker's, the canary's and the account function's.
    assert.deepEqual(prodSchedules.map((r) => r.Properties.ScheduleExpression).sort(), ['cron(0 9 * * ? *)', 'rate(30 minutes)', 'rate(5 minutes)', 'rate(5 minutes)']);
    assert.ok(mapping(prod));
  });

  // Each night's totals of what the apps reported the day before, in UTC (backend/internal/totals).
  it('adds up the day before each night, on staging and prod, from the API log into a log group kept for 13 months', () => {
    for (const env of ['staging', 'prod'] as const) {
      const resources = Object.entries(Template.fromStack(build(env)).toJSON().Resources as Record<string, Resource>);
      const [, schedule] = resources.find(([, r]) => r.Type === 'AWS::Scheduler::Schedule' && r.Properties.ScheduleExpression.startsWith('cron'))!;
      assert.equal(schedule.Properties.ScheduleExpressionTimezone, 'Etc/UTC', env);
      assert.match(schedule.Properties.Target.Arn.Ref, /^RetentionLive/);
      assert.deepEqual(JSON.parse(schedule.Properties.Target.Input), { totals: 'yesterday' });
      const [group] = resources.find(([id, r]) => id.startsWith('DailyTotalsLogs') && r.Type === 'AWS::Logs::LogGroup')!;
      const [, stream] = resources.find(([, r]) => r.Type === 'AWS::Logs::LogStream')!;
      assert.deepEqual(stream.Properties, { LogGroupName: { Ref: group }, LogStreamName: 'totals' });
      const env_ = resources.find(([id, r]) => id.startsWith('RetentionFunction') && r.Type === 'AWS::Lambda::Function')![1].Properties.Environment.Variables;
      assert.deepEqual(env_.TOTALS_LOG_GROUP, { Ref: group });
      assert.match(env_.API_LOG_GROUP.Ref, /^ApiLogs/);
    }
  });

  it('may query the API log alone, and write to the totals stream alone', () => {
    const logs = policyFor('Retention').filter((s) => s.Action.some((a: string) => a.startsWith('logs:')));
    assert.deepEqual(logs.map((s) => s.Action), [['logs:StartQuery'], ['logs:GetQueryResults'], ['logs:PutLogEvents']]);
    const [read, results, write] = logs.map((s) => JSON.stringify(s.Resource));
    assert.match(read, /^\{"Fn::GetAtt":\["ApiLogs\w+","Arn"\]\}$/);
    // IAM takes no resource for it, and a query's id is known only to who started it.
    assert.equal(results, '"*"');
    assert.match(write, /"Ref":"DailyTotalsLogs\w+"\},":log-stream:totals"/);
  });

  it('may raise marks and read the table, and only on staging remove from it', () => {
    const dynamo = policyFor('Retention').flatMap((s) => s.Action).filter((a: string) => a.startsWith('dynamodb:') && !/Stream|Shard|GetRecords/.test(a));
    assert.deepEqual(dynamo.sort(), ['dynamodb:DeleteItem', 'dynamodb:Scan', 'dynamodb:UpdateItem']);
    const prod = Template.fromStack(build('prod')).toJSON().Resources as Record<string, Resource>;
    const role = (Object.entries(prod).find(([k, r]) => k.startsWith('Retention') && r.Type === 'AWS::Lambda::Function')![1].Properties.Role as any)['Fn::GetAtt'][0];
    const prodActions = Object.values(prod)
      .filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === role))
      .flatMap((r) => r.Properties.PolicyDocument.Statement.flatMap((st: any) => [st.Action].flat()))
      .filter((a: string) => a.startsWith('dynamodb:') && !/Stream|Shard|GetRecords/.test(a));
    assert.deepEqual(prodActions.sort(), ['dynamodb:Scan', 'dynamodb:UpdateItem']);
    assert.ok(!actions('Retention').some((a) => a.startsWith('ssm:')));
  });
});

describe('least privilege', () => {
  const data = ['dynamodb:BatchGetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'];
  const connections = ['dynamodb:DeleteItem', 'dynamodb:GetItem'];

  for (const fn of ['Api', 'Calendar']) {
    it(`${fn} has only the data actions a sync transaction uses, on this table, and reads or deletes only connections`, () => {
      const isStream = (a: string) => /Stream|Shard|GetRecords/.test(a);
      const dynamo = policyFor(fn).filter((s) => s.Action.some((a: string) => a.startsWith('dynamodb:') && !isStream(a)));
      const [general, keyed] = [dynamo.filter((s) => !s.Condition), dynamo.filter((s) => s.Condition)];
      // The API also reads single items: an account's deletion mark and its export.
      const expected = fn === 'Api' ? [...data, 'dynamodb:GetItem'].sort() : data;
      assert.deepEqual(general.flatMap((s) => s.Action).filter((a: string) => !isStream(a)).sort(), expected);
      const connection = keyed.filter((s) => s.Condition['ForAllValues:StringEquals']);
      assert.deepEqual(connection.flatMap((s) => s.Action).sort(), connections);
      assert.deepEqual(connection[0].Condition, { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['google#connection', 'google#account'] } });
      // A disconnect, in the API, and the worker forget push channels, and only those.
      const channels = keyed.filter((s) => !s.Condition['ForAllValues:StringEquals']);
      assert.deepEqual(channels.flatMap((s) => s.Action), ['dynamodb:DeleteItem']);
      assert.deepEqual(channels[0].Condition, { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['google#channel', 'google#channels#*'] } });
      for (const s of dynamo) assert.notEqual(s.Resource, '*');
    });

    it(`${fn} may read the table's two indexes, and no other table's`, () => {
      const general = policyFor(fn).filter((s) => !s.Condition && s.Action.includes('dynamodb:Query'));
      assert.equal(general.length, 1);
      const resources = JSON.stringify(general[0].Resource);
      for (const index of ['by_seq', 'by_block_end']) assert.match(resources, new RegExp(`/index/${index}"`));
      assert.doesNotMatch(resources, /index\/\*/);
    });

    it(`${fn} may only send to the worker's queue`, () => {
      const send = policyFor(fn).filter((s) => s.Action.includes('sqs:SendMessage'));
      assert.equal(send.length, 1);
      assert.match(JSON.stringify(send[0].Resource), /CalendarQueue/);
    });

    it(`${fn} has no wildcard actions or a wildcard resource, except what the stream API needs`, () => {
      for (const s of policyFor(fn)) {
        for (const a of s.Action) assert.ok(!a.endsWith(':*') && a !== '*', a);
        if (s.Resource === '*') assert.deepEqual(s.Action, ['dynamodb:ListStreams']);
      }
    });
  }

  it('Retention has no wildcard actions or a wildcard resource, except what the stream API and reading a query need', () => {
    for (const s of policyFor('Retention')) {
      for (const a of s.Action) assert.ok(!a.endsWith(':*') && a !== '*', a);
      if (s.Resource === '*') assert.ok(['dynamodb:ListStreams', 'logs:GetQueryResults'].includes(s.Action.join()), s.Action.join());
      else assert.doesNotMatch(JSON.stringify(s.Resource), /index/);
    }
  });

  // The legacy connection is only ever deleted now: by the worker's schedule once its person has their own, or by the
  // API's disconnect of that person.
  it('lets both functions delete only the legacy connection, and neither write a secret', () => {
    for (const fn of ['Api', 'Calendar']) {
      const remove = policyFor(fn).filter((s) => s.Action.includes('ssm:DeleteParameter'));
      assert.equal(remove.length, 1, fn);
      assert.match(JSON.stringify(remove[0].Resource), /parameter\/multiscale\/staging\/google\/refresh-token"/, fn);
      assert.ok(!actions(fn).includes('ssm:PutParameter'), fn);
    }
  });

  it("lets both functions read only this environment's Google secrets, never the test users' passwords beside them", () => {
    for (const fn of ['Api', 'Calendar']) {
      const get = policyFor(fn).filter((s) => s.Action.includes('ssm:GetParameter'));
      assert.equal(get.length, 1, fn);
      for (const resource of [get[0].Resource].flat()) assert.match(JSON.stringify(resource), /parameter\/multiscale\/staging\/google\//, fn);
    }
    assert.match(JSON.stringify(policyFor('Api').find((s) => s.Action.includes('ssm:GetParameter'))!.Resource), /google\/\*"/);
  });

  it("lets the worker read only the client, the connection and the key that signs channels' tokens, not the key that signs consents", () => {
    const get = policyFor('Calendar').filter((s) => s.Action.includes('ssm:GetParameter'));
    const names = [get[0].Resource].flat().map((r: unknown) => JSON.stringify(r).match(/google\/([a-z-]+)"/)?.[1]);
    assert.deepEqual(names.sort(), ['channel-key', 'client-id', 'client-secret', 'refresh-token']);
  });

  it('only the worker reads the stream', () => {
    assert.ok(actions('Calendar').includes('dynamodb:GetRecords'));
    assert.ok(!actions('Api').includes('dynamodb:GetRecords'));
  });

  it('Account has no wildcard actions or resources, and works only on this table, pool and Google connection', () => {
    for (const s of policyFor('Account')) {
      for (const a of s.Action) assert.ok(!a.endsWith(':*') && a !== '*', a);
      assert.notEqual(s.Resource, '*');
    }
    const dynamo = policyFor('Account').filter((s) => s.Action.some((a: string) => a.startsWith('dynamodb:')));
    const [general, connection] = [dynamo.filter((s) => !s.Condition), dynamo.filter((s) => s.Condition)];
    assert.deepEqual(general.flatMap((s) => s.Action).sort(), [
      'dynamodb:BatchGetItem', 'dynamodb:BatchWriteItem', 'dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem',
    ]);
    // A person's Google connection, as the API and the worker read and delete it.
    assert.deepEqual(connection.flatMap((s) => s.Action).sort(), ['dynamodb:DeleteItem', 'dynamodb:GetItem']);
    assert.deepEqual(connection[0].Condition, { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['google#connection', 'google#account'] } });
    for (const s of dynamo) assert.doesNotMatch(JSON.stringify(s.Resource), /index/);
    const get = policyFor('Account').find((s) => s.Action.includes('ssm:GetParameter'))!;
    const names = [get.Resource].flat().map((r: unknown) => JSON.stringify(r).match(/google\/([a-z-]+)"/)?.[1]);
    assert.deepEqual(names.sort(), ['client-id', 'client-secret', 'refresh-token']);
    const remove = policyFor('Account').filter((s) => s.Action.includes('ssm:DeleteParameter'));
    assert.equal(remove.length, 1);
    assert.match(JSON.stringify(remove[0].Resource), /google\/refresh-token"/);
    assert.ok(!actions('Account').includes('ssm:PutParameter'));
    const cognito = policyFor('Account').filter((s) => s.Action.some((a: string) => a.startsWith('cognito-idp:')));
    assert.deepEqual(cognito.flatMap((s) => s.Action).sort(), ['cognito-idp:AdminDeleteUser', 'cognito-idp:ListUsers']);
    for (const s of cognito) assert.match(JSON.stringify(s.Resource), /UserPool/);
  });

  it('lets the API find a sign-in but never delete one', () => {
    const cognito = policyFor('Api').filter((s) => s.Action.some((a: string) => a.startsWith('cognito-idp:')));
    assert.deepEqual(cognito.flatMap((s) => s.Action), ['cognito-idp:ListUsers']);
    for (const fn of ['Calendar', 'Retention']) assert.ok(!actions(fn).some((a) => a.startsWith('cognito-idp:')), fn);
  });

  // Every run starts through the queue, so nothing invokes the worker; the API starts only an export or a deletion.
  it('nothing invokes the worker, and the API only the account function', () => {
    assert.ok(actions('Api').includes('lambda:InvokeFunction'));
    assert.ok(!actions('Calendar').includes('lambda:InvokeFunction'));
  });
});

describe('the backend canary', () => {
  const functions = ['Api', 'Calendar', 'Retention', 'Account'];
  // Staging's: its test load goes through the API, so a throttle there isn't a release's doing. Prod adds DynamoThrottles.
  const releaseAlarms = ['Api5xxRate', 'ApiLatency', 'LambdaErrorRate', 'CalendarFailures', 'RetentionBehind', 'CanaryFailures'];
  const prodReleaseAlarms = [...releaseAlarms, 'DynamoThrottles'];
  const resources = (template: Template) => template.toJSON().Resources as Record<string, Resource & { UpdatePolicy?: any }>;
  const groups = (template: Template) => Object.values(resources(template)).filter((r) => r.Type === 'AWS::CodeDeploy::DeploymentGroup');

  it('gives each function a live alias on its published version', () => {
    for (const fn of functions) {
      const alias = all[aliasOf(fn)];
      assert.equal(alias.Properties.Name, 'live');
      assert.deepEqual(alias.Properties.FunctionName, { Ref: logicalId(fn) });
      const version = alias.Properties.FunctionVersion['Fn::GetAtt'][0];
      assert.equal(all[version].Type, 'AWS::Lambda::Version');
    }
  });

  it('invokes every function through its alias, never $LATEST', () => {
    const [, integration] = ofType('AWS::ApiGatewayV2::Integration')[0];
    assert.deepEqual(integration.Properties.IntegrationUri, { Ref: aliasOf('Api') });
    for (const [id, schedule] of ofType('AWS::Scheduler::Schedule').filter(([id]) => !id.startsWith('CanarySchedule'))) {
      assert.ok([aliasOf('Calendar'), aliasOf('Retention'), aliasOf('Account')].includes(schedule.Properties.Target.Arn.Ref), `${id}: ${JSON.stringify(schedule.Properties.Target)}`);
    }
    // The streams' by the alias resource; the queue's by the alias's ARN (calendar triggers, above).
    const calendarLive = { 'Fn::Join': ['', [{ 'Fn::GetAtt': [logicalId('Calendar'), 'Arn'] }, ':live']] };
    const mapped = ofType('AWS::Lambda::EventSourceMapping').map(([, m]) => mappedTo(m) ?? JSON.stringify(m.Properties.FunctionName)).sort();
    assert.deepEqual(mapped, [aliasOf('Calendar'), aliasOf('Retention'), JSON.stringify(calendarLive)].sort());
    // The API starts the account function by this name, and may invoke only its alias, by ARN, not the alias resource,
    // which would make a loop through the alias's deployment group (cycles.test.ts). Nothing names the worker.
    assert.equal(all[logicalId('Api')].Properties.Environment.Variables.CALENDAR_FUNCTION_NAME, undefined);
    const accountLive = { 'Fn::Join': ['', [{ 'Fn::GetAtt': [logicalId('Account'), 'Arn'] }, ':live']] };
    assert.deepEqual(all[logicalId('Api')].Properties.Environment.Variables.ACCOUNT_FUNCTION_NAME, accountLive);
    const invoke = policyFor('Api').filter((s) => s.Action.includes('lambda:InvokeFunction'));
    assert.deepEqual(invoke.flatMap((s) => [s.Resource].flat()), [accountLive]);
  });

  it('keeps the stream mappings where they are, so they move to the alias in place rather than start over', () => {
    // A new mapping would read retention's stream from its start again, and both would run while the old one went.
    // Their ids from before the aliases.
    const ids = ofType('AWS::Lambda::EventSourceMapping').filter(([, m]) => m.Properties.StartingPosition).map(([id]) => id).sort();
    assert.deepEqual(ids, ['CalendarFunctionDynamoDBEventSourceMultiscalestagingTable7176ACF0553642AA', 'RetentionFunctionDynamoDBEventSourceMultiscalestagingTable7176ACF049B960A6']);
  });

  it('shifts each alias with CodeDeploy, and any release alarm rolls it back', () => {
    const found = groups(t);
    assert.equal(found.length, 4);
    const alarmIds = (group: Resource) => group.Properties.AlarmConfiguration.Alarms.map((a: any) => a.Name.Ref.replace(/[0-9A-F]{8}$/, '')).sort();
    for (const group of found) {
      assert.equal(group.Properties.AlarmConfiguration.Enabled, true);
      assert.deepEqual(alarmIds(group), [...releaseAlarms].sort());
      assert.equal(group.Properties.AutoRollbackConfiguration.Enabled, true);
      assert.deepEqual([...group.Properties.AutoRollbackConfiguration.Events].sort(), ['DEPLOYMENT_FAILURE', 'DEPLOYMENT_STOP_ON_ALARM', 'DEPLOYMENT_STOP_ON_REQUEST']);
    }
    for (const fn of functions) {
      const policy = (all[aliasOf(fn)] as any).UpdatePolicy.CodeDeployLambdaAliasUpdate;
      assert.ok(policy.DeploymentGroupName.Ref.startsWith(`${fn}Deployment`), JSON.stringify(policy));
    }
  });

  const canaryOf = (template: Template) => {
    const configs = Object.entries(resources(template)).filter(([, r]) => r.Type === 'AWS::CodeDeploy::DeploymentConfig');
    assert.equal(configs.length, 1);
    const [[id, config]] = configs;
    return { id, routing: config.Properties.TrafficRoutingConfig };
  };

  it("canaries 5% for 10 minutes on staging, so a release there is quick to test", () => {
    const { id, routing } = canaryOf(t);
    assert.deepEqual(routing, { Type: 'TimeBasedCanary', TimeBasedCanary: { CanaryPercentage: 5, CanaryInterval: 10 } });
    for (const group of groups(t)) assert.deepEqual(group.Properties.DeploymentConfigName, { Ref: id });
  });

  it('canaries 5% for a day on prod', () => {
    const prod = Template.fromStack(build('prod'));
    const { id, routing } = canaryOf(prod);
    assert.deepEqual(routing, { Type: 'TimeBasedCanary', TimeBasedCanary: { CanaryPercentage: 10, CanaryInterval: 5 } });
    for (const group of groups(prod)) assert.deepEqual(group.Properties.DeploymentConfigName, { Ref: id });
  });

  it('skips the canary when asked, sending all traffic at once, and keeps the alarms and rollback', () => {
    const skipped = Template.fromStack(build('prod', '/nonexistent', false, config, 'skip'));
    // The canary's config stays, so the next release goes back to it without making a new one.
    canaryOf(skipped);
    for (const group of groups(skipped)) {
      assert.equal(group.Properties.DeploymentConfigName, 'CodeDeployDefault.LambdaAllAtOnce');
      assert.equal(group.Properties.AlarmConfiguration.Alarms.length, prodReleaseAlarms.length);
      assert.equal(group.Properties.AutoRollbackConfiguration.Enabled, true);
    }
  });

  const alarmNames = (group: Resource) => (group.Properties.AlarmConfiguration?.Alarms ?? []).map((a: any) => a.Name.Ref.replace(/[0-9A-F]{8}$/, '')).sort();

  it('counts DynamoDB throttles as a release alarm on prod, and not on staging, where test load can throttle', () => {
    for (const group of groups(Template.fromStack(build('prod')))) assert.deepEqual(alarmNames(group), [...prodReleaseAlarms].sort());
    for (const group of groups(t)) assert.ok(!alarmNames(group).includes('DynamoThrottles'));
    // Staging still emails it.
    const [, throttles] = ofType('AWS::CloudWatch::Alarm').find(([id]) => id.startsWith('DynamoThrottles'))!;
    const [[topicId]] = ofType('AWS::SNS::Topic');
    assert.deepEqual(throttles.Properties.AlarmActions, [{ Ref: topicId }]);
  });

  it('turns the release alarms off for one release when asked, keeping rollback on a failed deployment or check', () => {
    for (const envName of ['staging', 'prod'] as const) {
      const off = Template.fromStack(build(envName, '/nonexistent', false, config, undefined, 'off'));
      for (const group of groups(off)) {
        // CodeDeploy then doesn't refuse to start for an alarm already firing, nor stop on one.
        assert.equal(group.Properties.AlarmConfiguration.Enabled, false);
        assert.deepEqual(group.Properties.AlarmConfiguration.Alarms, []);
        assert.equal(group.Properties.AutoRollbackConfiguration.Enabled, true);
        assert.deepEqual([...group.Properties.AutoRollbackConfiguration.Events].sort(), ['DEPLOYMENT_FAILURE', 'DEPLOYMENT_STOP_ON_REQUEST']);
      }
      // The pre-traffic check stays, and the alarms themselves still email.
      assert.ok((Object.values(resources(off)).find((r) => r.Type === 'AWS::Lambda::Alias' && (r as any).UpdatePolicy?.CodeDeployLambdaAliasUpdate?.BeforeAllowTrafficHook)));
      assert.equal(Object.values(resources(off)).filter((r) => r.Type === 'AWS::CloudWatch::Alarm').length, ofType('AWS::CloudWatch::Alarm').length);
      // The next release without the switch sets them back, explicitly, so CloudFormation turns them on again.
      const next = Template.fromStack(build(envName));
      for (const group of groups(next)) {
        assert.equal(group.Properties.AlarmConfiguration.Enabled, true);
        assert.deepEqual(alarmNames(group), envName === 'prod' ? [...prodReleaseAlarms].sort() : [...releaseAlarms].sort());
        assert.ok(group.Properties.AutoRollbackConfiguration.Events.includes('DEPLOYMENT_STOP_ON_ALARM'));
      }
    }
  });

  const alarmProps = (name: string) => ofType('AWS::CloudWatch::Alarm').find(([id]) => id.startsWith(name))![1].Properties;

  it("alarms when the API's p99 latency stays at 10 seconds or more for 10 minutes", () => {
    const latency = alarmProps('ApiLatency');
    assert.equal(latency.ExtendedStatistic, 'p99');
    assert.equal(latency.MetricName, 'Latency');
    assert.equal(latency.Threshold, 10_000);
    assert.equal(latency.EvaluationPeriods, 2);
    assert.equal(latency.Period, 300);
  });

  // The canary names the API's alias by its ARN, since the alias waits for the canary to be updated.
  const aliasArn = { 'Fn::Join': ['', [{ 'Fn::GetAtt': ['ApiFunctionCE271BD4', 'Arn'] }, ':live']] };

  it('checks a new API version alone before it takes traffic, and only the API', () => {
    const hooks = Object.fromEntries(functions.map((fn) => [fn, (all[aliasOf(fn)] as any).UpdatePolicy.CodeDeployLambdaAliasUpdate.BeforeAllowTrafficHook]));
    assert.deepEqual(hooks.Api, { Ref: logicalId('Canary') });
    assert.equal(hooks.Calendar, undefined);
    assert.equal(hooks.Retention, undefined);
    // It names the version being deployed, so CloudFormation updates it before moving the alias.
    const env = all[logicalId('Canary')].Properties.Environment.Variables;
    const version = all[aliasOf('Api')].Properties.FunctionVersion['Fn::GetAtt'][0];
    assert.deepEqual(env.API_VERSION, { Ref: version });
    assert.deepEqual(env.API_ALIAS, aliasArn);
    assert.ok([(all[aliasOf('Api')] as any).DependsOn].flat().includes(logicalId('Canary')));
  });

  it('runs the canary against the live alias every 5 minutes, once each, since a retry would likely reach the old version', () => {
    t.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'rate(5 minutes)',
      Target: Match.objectLike({ Arn: { 'Fn::GetAtt': [logicalId('Canary'), 'Arn'] } }),
    });
    t.hasResourceProperties('AWS::Lambda::EventInvokeConfig', { FunctionName: { Ref: logicalId('Canary') }, MaximumRetryAttempts: 0 });
  });

  it('lets the canary invoke only the API, any version or alias of it, and tell CodeDeploy how the check went', () => {
    const statements = policyFor('Canary');
    const invoke = statements.filter((s) => s.Action.includes('lambda:InvokeFunction')).flatMap((s) => [s.Resource].flat());
    // Every version by one pattern, so the grant is the same each release and no deploy changes it just before the
    // hook runs: IAM takes a while to apply a change.
    assert.deepEqual(invoke, [{ 'Fn::Join': ['', [{ 'Fn::GetAtt': [logicalId('Api'), 'Arn'] }, ':*']] }]);
    const prod = Template.fromStack(build('prod')).toJSON().Resources as Record<string, Resource>;
    const canaryPolicyOf = (resources: Record<string, Resource>) => JSON.stringify(Object.entries(resources)
      .filter(([id, r]) => r.Type === 'AWS::IAM::Policy' && id.startsWith('CanaryFunctionServiceRoleDefaultPolicy'))
      .map(([, r]) => r.Properties.PolicyDocument));
    // The same with another build of the API, as a release has.
    const built = mkdtempSync(join(tmpdir(), 'dist-'));
    for (const name of ['api', 'calendar', 'retention', 'canary', 'account']) {
      mkdirSync(join(built, name));
      writeFileSync(join(built, name, 'bootstrap'), `${name} as released`);
    }
    const released = Template.fromStack(build('staging', built, true)).toJSON().Resources as Record<string, Resource>;
    assert.notDeepEqual(released[aliasOf('Api')].Properties.FunctionVersion, all[aliasOf('Api')].Properties.FunctionVersion);
    assert.equal(canaryPolicyOf(released), canaryPolicyOf(all));
    assert.ok(canaryPolicyOf(prod).includes(':*'));
    assert.deepEqual(statements.flatMap((s) => s.Action).filter((a) => !a.startsWith('lambda:') && !a.startsWith('logs:')).sort(), ['codedeploy:PutLifecycleEventHookExecutionStatus']);
    assert.ok(!statements.some((s) => s.Action.some((a: string) => a.startsWith('dynamodb:') || a.startsWith('ssm:'))));
  });

  it("names the API's hook so CodeDeploy's managed policy already lets its role invoke it", () => {
    // AWSCodeDeployRoleForLambdaLimited allows lambda:InvokeFunction on function:CodeDeployHook_* and nothing else, so a
    // grant made in the same deploy as the hook would race IAM.
    const hook = (all[aliasOf('Api')] as any).UpdatePolicy.CodeDeployLambdaAliasUpdate.BeforeAllowTrafficHook;
    assert.match(all[hook.Ref].Properties.FunctionName, /^CodeDeployHook_/);
    const [group] = ofType('AWS::CodeDeploy::DeploymentGroup').filter(([id]) => id.startsWith('ApiDeployment'));
    const role = all[group[1].Properties.ServiceRoleArn['Fn::GetAtt'][0]];
    assert.deepEqual(role.Properties.ManagedPolicyArns, [{ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::aws:policy/service-role/AWSCodeDeployRoleForLambdaLimited']] }]);
  });

  it("moves each alias only once its deployment group's role and that role's policies are in place", () => {
    for (const fn of functions) {
      const [, group] = ofType('AWS::CodeDeploy::DeploymentGroup').find(([id]) => id.startsWith(`${fn}Deployment`))!;
      const roleId = group.Properties.ServiceRoleArn['Fn::GetAtt'][0];
      const policies = ofType('AWS::IAM::Policy').filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === roleId)).map(([id]) => id);
      const dependsOn = [(all[aliasOf(fn)] as any).DependsOn ?? []].flat();
      for (const id of [roleId, ...policies]) assert.ok(dependsOn.includes(id), `${fn}'s alias doesn't wait for ${id}: ${dependsOn}`);
    }
  });

  it('alarms on one failed canary run, since a new version gets about one run in 20', () => {
    const failures = alarmProps('CanaryFailures');
    assert.equal(failures.Threshold, 1);
    assert.equal(failures.EvaluationPeriods, 1);
    assert.deepEqual(failures.Dimensions, [{ Name: 'FunctionName', Value: 'CodeDeployHook_multiscale-staging-canary' }]);
    assert.equal(all[logicalId('Canary')].Properties.FunctionName, 'CodeDeployHook_multiscale-staging-canary');
  });

  it('alarms when the retention consumer falls an hour behind the stream', () => {
    const behind = alarmProps('RetentionBehind');
    assert.equal(behind.MetricName, 'IteratorAge');
    assert.equal(behind.Statistic, 'Maximum');
    assert.equal(behind.Threshold, 3_600_000);
    assert.deepEqual(behind.Dimensions, [{ Name: 'FunctionName', Value: { Ref: logicalId('Retention') } }]);
  });
});

describe('observability', () => {
  it('sets 30-day retention on all nine log groups but the daily totals, and every function uses its own', () => {
    const groups = ofType('AWS::Logs::LogGroup').filter(([id]) => !id.startsWith('DailyTotalsLogs'));
    assert.equal(groups.length, 9);
    for (const [, g] of groups) assert.equal(g.Properties.RetentionInDays, 30);
    // CloudWatch's 13 months, as the privacy policy says (site/privacy.html).
    const [[, totals]] = ofType('AWS::Logs::LogGroup').filter(([id]) => id.startsWith('DailyTotalsLogs'));
    assert.equal(totals.Properties.RetentionInDays, 400);
    for (const [, f] of ofType('AWS::Lambda::Function')) assert.ok(f.Properties.LoggingConfig.LogGroup);
  });

  it('has exactly twenty-three alarms, all sent to one topic that emails the configured address', () => {
    const alarms = ofType('AWS::CloudWatch::Alarm');
    assert.equal(alarms.length, 23);
    const [[topicId]] = ofType('AWS::SNS::Topic');
    for (const [, a] of alarms) assert.deepEqual(a.Properties.AlarmActions, [{ Ref: topicId }]);
    t.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'alarms@example.com' });
  });

  const alarm = (name: string) => {
    const hit = ofType('AWS::CloudWatch::Alarm').find(([id]) => id.startsWith(name));
    assert.ok(hit, `no alarm ${name}`);
    return hit[1].Properties;
  };

  it('API 5xx alarm is a rate', () => {
    const a = alarm('Api5xxRate');
    assert.match(JSON.stringify(a.Metrics), /5xx/);
    assert.match(JSON.stringify(a.Metrics), /Count/);
    assert.equal(a.TreatMissingData, 'notBreaching');
  });

  // A single timeout or passing SQS error neither rolls a release back nor pages: at least three errors that are also at
  // least 1% of the functions' invocations in five minutes do both. No alarm counts single errors.
  it('Lambda error rate alarm fires on three errors that are also 1% of invocations, across every function but one', () => {
    assert.ok(!ofType('AWS::CloudWatch::Alarm').some(([id]) => id.startsWith('LambdaErrors')));
    const a = alarm('LambdaErrorRate');
    assert.equal(a.Threshold, 1);
    assert.equal(a.TreatMissingData, 'notBreaching');
    const [expression] = a.Metrics.filter((m: any) => m.Expression && m.ReturnData !== false);
    assert.match(expression.Expression, /errors >= 3 AND 100 \* errors \/ invocations >= 1/);
    const body = JSON.stringify(a.Metrics);
    for (const fn of ['Api', 'Calendar', 'Retention']) assert.ok(body.includes(logicalId(fn)), fn);
    assert.ok(!body.includes(logicalId('Account')));
    const names = a.Metrics.filter((m: any) => m.MetricStat).map((m: any) => m.MetricStat.Metric.MetricName).sort();
    assert.deepEqual(names, ['Errors', 'Errors', 'Errors', 'Invocations', 'Invocations', 'Invocations']);
  });

  // The API never answers 429 on /sync, so each is the gateway's throttle turning someone's sync away.
  it('alarms on the gateway refusing syncs, from the access log, without holding back a release', () => {
    const [[, filter]] = ofType('AWS::Logs::MetricFilter').filter(([, f]) => f.Properties.MetricTransformations[0].MetricName === 'ThrottledSyncs');
    assert.equal(filter.Properties.FilterPattern, '{ ($.route = "POST /sync") && ($.status = "429") }');
    assert.match(filter.Properties.LogGroupName.Ref, /^AccessLogs/);
    assert.equal(filter.Properties.MetricTransformations[0].MetricNamespace, 'Multiscale/staging');
    const a = alarm('ThrottledSyncs');
    assert.equal(a.MetricName, 'ThrottledSyncs');
    assert.equal(a.Statistic, 'Sum');
    assert.equal(a.Threshold, 1);
    assert.equal(a.TreatMissingData, 'notBreaching');
    assert.ok(a.AlarmActions?.length);
    const [[id]] = ofType('AWS::CloudWatch::Alarm').filter(([id]) => id.startsWith('ThrottledSyncs'));
    assert.ok(!JSON.stringify(ofType('AWS::CodeDeploy::DeploymentGroup')).includes(id));
  });

  it("alarms on the account function's own errors, without holding back a release", () => {
    const a = alarm('AccountFunctionErrors');
    assert.ok(JSON.stringify(a).includes(logicalId('Account')));
    const [[id]] = ofType('AWS::CloudWatch::Alarm').filter(([id]) => id.startsWith('AccountFunctionErrors'));
    assert.ok(!JSON.stringify(ofType('AWS::CodeDeploy::DeploymentGroup')).includes(id));
  });

  it("alarms on a deletion failing three runs in a row, without holding back a release", () => {
    const a = alarm('AccountDeletionFailing');
    assert.equal(a.MetricName, 'AccountDeletionFailures');
    assert.equal(a.EvaluationPeriods, 3);
    const [[id]] = ofType('AWS::CloudWatch::Alarm').filter(([id]) => id.startsWith('AccountDeletionFailing'));
    assert.ok(!JSON.stringify(ofType('AWS::CodeDeploy::DeploymentGroup')).includes(id));
  });

  it("throttle alarm counts only the API's own operations, not the cleanup's scan and deletes", () => {
    const metrics = alarm('DynamoThrottles').Metrics as any[];
    const operations = metrics.filter((m) => m.MetricStat).map((m) => {
      assert.equal(m.MetricStat.Metric.MetricName, 'ThrottledRequests');
      return m.MetricStat.Metric.Dimensions.find((d: any) => d.Name === 'Operation').Value;
    });
    // What the API and the worker call, through the store: the sync's reads and its transaction, and the consent state.
    assert.deepEqual(operations.sort(), ['BatchGetItem', 'GetItem', 'PutItem', 'Query', 'TransactWriteItems', 'UpdateItem']);
    const [expression] = metrics.filter((m) => m.Expression);
    for (const m of metrics.filter((x) => x.MetricStat)) assert.ok(expression.Expression.includes(`FILL(${m.Id}, 0)`), expression.Expression);
  });

  // A count floor and a rate under the smallest canary share: one person's lasting failure, a run every 30 minutes, never
  // reaches three in five minutes, and a new version failing all its runs at a 10% canary is still over 2% of them all.
  // A person's removed token, quota, unticked permission or organisation's policy isn't a failure at all (internal/gcal).
  // While runs are few, any failure fires it, so one person's deployment still rolls back a broken worker.
  it('worker failure alarm fires on any failed run while runs are few, else on three that are also 2% of them', () => {
    const a = alarm('CalendarFailures');
    assert.equal(a.Threshold, 1);
    const [expression] = a.Metrics.filter((m: any) => m.Expression);
    assert.match(expression.Expression, /runs < 10 AND FILL\(failures, 0\) >= 1/);
    assert.match(expression.Expression, /FILL\(failures, 0\) >= 3 AND 100 \* FILL\(failures, 0\) \/ runs >= 2/);
    const stats = Object.fromEntries(a.Metrics.filter((m: any) => m.MetricStat).map((m: any) => [m.Id, m.MetricStat]));
    for (const [id, stat] of [['failures', 'Sum'], ['runs', 'SampleCount']]) {
      assert.equal(stats[id].Metric.MetricName, 'CalendarRunFailures');
      assert.equal(stats[id].Metric.Namespace, 'Multiscale/staging');
      assert.equal(stats[id].Metric.Dimensions, undefined, 'each dimension combination is billed as a metric');
      assert.equal(stats[id].Stat, stat);
    }
  });

  // Not a release alarm: the migration reports each half hour, and two hours of it unfinished means someone looks.
  it('alarms when the legacy connection stays unmigrated for two hours', () => {
    const a = alarm('CalendarLegacyNotMigrated');
    assert.equal(a.MetricName, 'CalendarLegacyUnmigrated');
    assert.equal(a.Statistic, 'Minimum');
    assert.equal(a.Period * a.EvaluationPeriods, 2 * 3600);
    assert.equal(a.Threshold, 1);
    assert.equal(a.TreatMissingData, 'notBreaching');
  });

  // Not a release alarm: a wave of people's tokens refused at once is more likely Google than a release, but someone looks.
  it('alarms when at least half the runs, and at least three, find their token refused', () => {
    const a = alarm('CalendarRevocations');
    assert.equal(a.Threshold, 1);
    const [expression] = a.Metrics.filter((m: any) => m.Expression);
    assert.match(expression.Expression, /FILL\(revoked, 0\) >= 3/);
    assert.match(expression.Expression, /100 \* FILL\(revoked, 0\) \/ runs >= 50/);
    assert.equal(a.Metrics.find((m: any) => m.Id === 'revoked').MetricStat.Metric.MetricName, 'CalendarRevoked');
  });

  // Google push (internal/gcal/push.go). None is a release alarm: each is more likely Google, or a prober, than a release.
  it('alarms on any push channel the worker could not make or renew in an hour', () => {
    const a = alarm('CalendarChannelRenewals');
    assert.equal(a.MetricName, 'CalendarChannelRenewFailures');
    assert.equal(a.Statistic, 'Sum');
    assert.equal(a.Period, 3600);
    assert.equal(a.Threshold, 1);
    assert.equal(a.TreatMissingData, 'notBreaching');
  });

  it('alarms on over 100 rejected notifications in 5 minutes, a sign of probing', () => {
    const a = alarm('CalendarNotificationsRejected');
    assert.equal(a.MetricName, 'CalendarNotificationsRejected');
    assert.equal(a.Period, 300);
    assert.equal(a.Threshold, 101);
    assert.equal(a.TreatMissingData, 'notBreaching');
  });

  it("alarms when shadow's schedule finds over 5% of a day's changes, and at least 3, that no notification reported", () => {
    const a = alarm('CalendarMissedNotifications');
    const [expression] = a.Metrics.filter((m: any) => m.Expression);
    assert.match(expression.Expression, /FILL\(missed, 0\) >= 3/);
    assert.match(expression.Expression, /100 \* FILL\(missed, 0\) \/ \(FILL\(missed, 0\) \+ FILL\(notified, 0\)\) > 5/);
    for (const [id, name] of [['missed', 'CalendarMissedChanges'], ['notified', 'CalendarNotifications']]) {
      const stat = a.Metrics.find((m: any) => m.Id === id).MetricStat;
      assert.equal(stat.Metric.MetricName, name);
      assert.equal(stat.Period, 86400);
    }
  });

  it("alarms on the notify route's own 5xx, from API Gateway's metrics for that route", () => {
    const a = alarm('CalendarNotify5xx');
    assert.equal(a.Namespace, 'AWS/ApiGateway');
    assert.equal(a.MetricName, '5xx');
    assert.deepEqual(a.Dimensions.find((d: any) => d.Name === 'Route'), { Name: 'Route', Value: 'POST /calendar/notify' });
    assert.equal(a.Threshold, 5);
    assert.equal(a.TreatMissingData, 'notBreaching');
  });

  it("graphs Google push on the stack's dashboard", () => {
    const [[, dashboard]] = ofType('AWS::CloudWatch::Dashboard').filter(([, d]) => d.Properties.DashboardName === 'Multiscale-staging');
    const body = JSON.stringify(dashboard.Properties.DashboardBody);
    for (const name of ['CalendarNotifications', 'CalendarNotificationsRejected', 'CalendarMissedChanges', 'CalendarChannelsRenewed', 'CalendarChannelRenewFailures', 'CalendarPollOnlySources']) {
      assert.match(body, new RegExp(`${name}\\b`), name);
    }
  });

  it("alarms on any notification the gateway's throttle turned away, since Google doesn't retry a 429", () => {
    const a = alarm('CalendarNotifyThrottled');
    assert.equal(a.Namespace, 'AWS/ApiGateway');
    assert.equal(a.MetricName, '4xx');
    assert.deepEqual(a.Dimensions.find((d: any) => d.Name === 'Route'), { Name: 'Route', Value: 'POST /calendar/notify' });
    assert.equal(a.Threshold, 1);
  });

  it('keeps the push alarms out of the release alarms', () => {
    const groups = Object.values(t.toJSON().Resources as Record<string, any>).filter((r) => r.Type === 'AWS::CodeDeploy::DeploymentGroup');
    const release = JSON.stringify(groups.map((g) => g.Properties.AlarmConfiguration));
    for (const name of ['CalendarChannelRenewals', 'CalendarNotificationsRejected', 'CalendarMissedNotifications', 'CalendarNotify5xx', 'CalendarNotifyThrottled']) {
      assert.doesNotMatch(release, new RegExp(name), name);
    }
  });

  it('worker silence alarm fires after 2 hours with no success, and missing data breaches', () => {
    const a = alarm('CalendarSilent');
    assert.equal(a.TreatMissingData, 'breaching');
    assert.equal(a.Period * a.EvaluationPeriods, 2 * 3600);
    assert.equal(a.MetricName, 'CalendarEventsChanged');
    assert.equal(a.Statistic, 'SampleCount');
    assert.equal(a.Dimensions, undefined);
  });

  // The by_seq index caps each user's records at 10 GB, and the API reports each writing user's size, so the Maximum is
  // the largest user's. A user who stops writing reports nothing, which mustn't read as the size falling.
  it('item collection alarm fires on the largest user reaching half the 10 GB cap, and holds through missing data', () => {
    const a = alarm('ItemCollectionSize');
    assert.equal(a.MetricName, 'ItemCollectionSizeGB');
    assert.equal(a.Namespace, 'Multiscale/staging');
    assert.equal(a.Statistic, 'Maximum');
    assert.equal(a.Threshold, 5);
    assert.equal(a.ComparisonOperator, 'GreaterThanOrEqualToThreshold');
    assert.equal(a.TreatMissingData, 'ignore');
    assert.equal(a.Dimensions, undefined);
    assert.match(a.AlarmDescription, /docs\/sync\.md/);
  });

  // Squirrel refused a Mac app whose zip passed its SHA-512: the published app is bad, so someone must look at once.
  it('alarms when a Mac app reports an app it refused for its signature, from the app events in the API log', () => {
    const a = alarm('AppSignature');
    assert.equal(a.MetricName, 'AppSignatureFailures');
    assert.equal(a.Namespace, 'Multiscale/staging');
    assert.equal(a.Statistic, 'Sum');
    assert.equal(a.Threshold, 1);
    assert.equal(a.ComparisonOperator, 'GreaterThanOrEqualToThreshold');
    assert.equal(a.TreatMissingData, 'notBreaching');
    assert.match(a.AlarmDescription, /docs\/releasing\.md/);
    assert.ok(a.AlarmActions?.length);
    const [[, filter]] = ofType('AWS::Logs::MetricFilter').filter(([, f]) => f.Properties.MetricTransformations[0].MetricName === 'AppSignatureFailures');
    assert.match(filter.Properties.FilterPattern, /client_event/);
    assert.match(filter.Properties.FilterPattern, /app-signature/);
    assert.equal(filter.Properties.MetricTransformations[0].MetricNamespace, 'Multiscale/staging');
  });

  // Several devices, so one bad connection doesn't: a rule counts the different ones the API names (telemetry.go).
  it('alarms when 3 different devices report a broken update within an hour', () => {
    const [[ruleId, rule], ...others] = ofType('AWS::CloudWatch::InsightRule');
    assert.equal(others.length, 0);
    assert.equal(rule.Properties.RuleState, 'ENABLED');
    const [before, group, after] = rule.Properties.RuleBody['Fn::Join'][1];
    assert.match(group.Ref, /^ApiLogs/);
    assert.deepEqual(JSON.parse(`${before}the-api-log${after}`), {
      Schema: { Name: 'CloudWatchLogRule', Version: 1 },
      LogGroupNames: ['the-api-log'],
      LogFormat: 'JSON',
      Contribution: { Keys: ['$.brokenUpdateDevice'], Filters: [{ Match: '$.brokenUpdateDevice', IsPresent: true }] },
      AggregateOn: 'Count',
    });
    const a = alarm('UpdatesBroken');
    const [metric, ...more] = a.Metrics;
    assert.equal(more.length, 0);
    assert.equal(metric.Expression, `INSIGHT_RULE_METRIC("${rule.Properties.RuleName}", "UniqueContributors")`);
    assert.equal(metric.Period, 3600);
    assert.equal(a.Threshold, 3);
    assert.equal(a.EvaluationPeriods, 1);
    assert.equal(a.ComparisonOperator, 'GreaterThanOrEqualToThreshold');
    assert.equal(a.TreatMissingData, 'notBreaching');
    assert.match(a.AlarmDescription, /docs\/releasing\.md/);
    // The alarm names the rule by its name alone, which CloudFormation can't see.
    const [, resource] = ofType('AWS::CloudWatch::Alarm').find(([id]) => id.startsWith('UpdatesBroken'))!;
    assert.ok([resource.DependsOn].flat().includes(ruleId));
  });

  it('emails when a night\'s totals fail', () => {
    const a = alarm('DailyTotalsFailed');
    assert.equal(a.MetricName, 'DailyTotalsFailures');
    assert.equal(a.Namespace, 'Multiscale/staging');
    assert.equal(a.Threshold, 1);
    assert.equal(a.TreatMissingData, 'notBreaching');
    assert.match(a.AlarmDescription, /docs\/performance\.md/);
  });

  it('has a dashboard of its own with requests, errors, latency, sync volume, worker health and the largest user', () => {
    // Beside it on staging, the performance KPIs' (test/perf-dashboard.test.ts).
    const dashboards = ofType('AWS::CloudWatch::Dashboard').filter(([, d]) => d.Properties.DashboardName === 'Multiscale-staging');
    assert.equal(dashboards.length, 1);
    const body = JSON.stringify(dashboards[0][1].Properties.DashboardBody);
    for (const title of ['Requests', 'Errors', 'Latency', 'Sync volume', 'Worker health', 'Largest user (GB of the 10 GB cap)']) assert.ok(body.includes(title), title);
    for (const metric of ['SyncRecordsMerged', 'SyncConflictRetries', 'SyncRequestsRejected', 'CalendarRunFailures', 'CalendarUnreachable', 'CalendarEventsChanged', 'ItemCollectionSizeGB']) {
      assert.ok(body.includes(metric), metric);
    }
    assert.match(body, /ItemCollectionSizeGB[^\]]*Maximum/);
  });

  it('shows what the apps report, from Logs Insights on the API log group', () => {
    const body = JSON.stringify(ofType('AWS::CloudWatch::Dashboard')[0]![1].Properties.DashboardBody);
    for (const title of ['App memory (MB), by platform and version', 'App memory, by platform and version', 'How app runs ended', 'App errors', 'App events by screen', 'Update checks', 'Updates rolled back']) {
      assert.ok(body.includes(title), title);
    }
    // Those seven, the server's two (per-route latency and Lambda init), the Battery section's six and the totals' four.
    assert.equal(body.match(/\\"type\\":\\"log\\"/g)?.length, 19);
    assert.equal(body.match(/client_event/g)?.length, 13);
    // Every panel tells desktop from mobile, the Battery section's by the events only one platform sends, and one build
    // from another.
    assert.equal(body.match(/app\.platform/g)?.length, 9);
    assert.equal(body.match(/service\.version/g)?.length, 15);
    for (const field of ['app.update.check', 'app.update.outcome', 'app.update.failure', 'app.update.rollback', 'app.update.build']) assert.ok(body.includes(field), field);
    assert.ok(body.includes('ApiLogs'));
  });

  it('has a Daily totals section, read from their own log group, taking the largest of a day added up twice', () => {
    const body = JSON.stringify(ofType('AWS::CloudWatch::Dashboard')[0]![1].Properties.DashboardBody);
    assert.match(body, /## Daily totals/);
    for (const title of ['Active devices a day, by platform', 'Devices a day, by version', 'How updates went a day', 'Milestones a day']) assert.ok(body.includes(title), title);
    assert.equal(body.match(/"Ref":"DailyTotalsLogs/g)?.length, 4);
    for (const total of ['devices', 'versions', 'updates', 'milestones']) assert.ok(body.includes(`total = \\\\\\"${total}\\\\\\"`), total);
  });

  it('has a Battery section, report-only, split by version: syncs an hour, the Mac in the background, the iPhone each day', () => {
    const body = JSON.stringify(ofType('AWS::CloudWatch::Dashboard')[0]![1].Properties.DashboardBody);
    assert.match(body, /## Battery/);
    for (const title of [
      'Syncs per active hour, by platform',
      'Syncs per active hour, by platform and version',
      'Mac app idle wakeups a second, window closed, on battery',
      'Mac app, window closed, on battery, by process and version',
      'iPhone energy per device per day (MetricKit), by version',
      'iPhone CPU and disk exceptions (MetricKit)',
    ]) {
      assert.ok(body.includes(title), title);
    }
    for (const event of ['app.sync.count', 'app.energy.sample', 'app.energy.daily', 'app.energy.exception']) assert.ok(body.includes(event), event);
    // Each app.sync.count says how many minutes it covers, 5 or, from older apps, 1, so an hour is 60 of those.
    assert.match(body, /sum\(`sync\.count`\) \* 60 \/ sum\(`sync\.minutes`\)/);
    assert.match(body, /sum\(`sync\.bytes`\) \* 60 \/ sum\(`sync\.minutes`\)/);
    // The Mac's background: the window closed and on battery, read from the line as the API writes it.
    assert.match(body, /energy\.window_visible\\\\\\":false/);
    assert.match(body, /device\.battery\.charging\\\\\\":false/);
    for (const field of ['energy.cpu_seconds', 'energy.background_seconds', 'energy.cellular_bytes', 'energy.hang_seconds', 'energy.exception.kind', 'code.function', 'energy.idle_wakeups_per_s', 'energy.cpu_percent']) {
      assert.ok(body.includes(field), field);
    }
    // Medians and 90th percentiles across devices.
    assert.match(body, /pct\(`energy\.cpu_seconds`, 50\)/);
    assert.match(body, /pct\(`energy\.cpu_seconds`, 90\)/);
  });

  // The two per-person outcomes, and a run left to its follow-up, count apart from the worker's failures, so none can roll
  // a release back.
  it('uses only the nine allowed custom metrics', () => {
    const text = JSON.stringify(t.toJSON());
    const used = new Set([...text.matchAll(/\b(Sync[A-Z]\w+|Calendar(?:Run|Events|Revoked|RateLimited|LegacyUnmigrated|Unreachable)\w*)\b/g)].map((m) => m[1]));
    assert.deepEqual([...used].sort(), ['CalendarEventsChanged', 'CalendarLegacyUnmigrated', 'CalendarRateLimited', 'CalendarRevoked', 'CalendarRunFailures', 'CalendarUnreachable', 'SyncConflictRetries', 'SyncRecordsMerged', 'SyncRequestsRejected']);
  });

  it('has a budget that alerts at $15 a month, above the API edge alone', () => {
    t.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetLimit: { Amount: 15, Unit: 'USD' }, TimeUnit: 'MONTHLY', BudgetType: 'COST' }),
      NotificationsWithSubscribers: [Match.objectLike({
        Notification: Match.objectLike({ NotificationType: 'ACTUAL', Threshold: 100 }),
        Subscribers: [{ SubscriptionType: 'EMAIL', Address: 'alarms@example.com' }],
      })],
    });
  });
});

describe('environments', () => {
  it("takes each stack's settings from config/env", () => {
    assert.equal(forEnv('prod').stack.terminationProtection, true);
    assert.equal(build('staging').terminationProtection, forEnv('staging').stack.terminationProtection);
    assert.throws(() => forEnv('dev'), /No environment "dev" in config\/env/);
  });

  it('prod has its own namespace, secrets path and termination protection', () => {
    const stack = build('prod');
    assert.equal(stack.terminationProtection, true);
    const text = JSON.stringify(Template.fromStack(stack).toJSON());
    assert.ok(text.includes('Multiscale/prod'));
    assert.ok(text.includes('/multiscale/prod'));
    assert.ok(!text.includes('/multiscale/staging'));
  });

  it('outputs what deploy writes into the app and test configs', () => {
    const outputs = Object.keys(t.toJSON().Outputs).sort();
    for (const name of ['ApiUrl', 'Region', 'UserPoolId', 'AppClientId', 'TestClientId', 'CognitoDomain', 'ApiLogGroup', 'CalendarLogGroup', 'DailyTotalsLogGroup', 'MetricNamespace', 'GoogleRedirectUri', 'AlarmTopicArn']) {
      assert.ok(outputs.includes(name), name);
    }
  });

  it("outputs the calendar worker's live alias, which make calendar-resync invokes", () => {
    const value = JSON.stringify(t.toJSON().Outputs.CalendarWorker.Value);
    assert.match(value, new RegExp(logicalId('Calendar')));
    assert.match(value, /:live/);
  });
});

describe('Go binaries', () => {
  it('warn and use a stand-in when not built, so that synth needs no Go', () => {
    Annotations.fromStack(build()).hasWarning('*', Match.stringLikeRegexp('not built'));
  });

  it('refuse to deploy a stand-in', () => {
    assert.throws(() => build('staging', '/nonexistent', true), /scripts\/deploy\.sh|not built/);
  });

  const dist = (files: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'dist-'));
    for (const name of ['api', 'calendar', 'retention', 'canary', 'account']) {
      mkdirSync(join(dir, name));
      for (const file of files) writeFileSync(join(dir, name, file), name);
    }
    return dir;
  };

  it('use the build output when it is there', () => {
    const stack = build('staging', dist(['bootstrap']), true);
    Annotations.fromStack(stack).hasNoWarning('*', Match.stringLikeRegexp('not built'));
  });
});

describe('DNS', () => {
  const zoned = (envName: 'staging' | 'prod', zone: string) =>
    Template.fromStack(build(envName, '/nonexistent', false, { ...config, dns: { zone } }));

  it('is skipped until the environment sets dns.zone', () => {
    t.resourceCountIs('AWS::Route53::HostedZone', 0);
    t.resourceCountIs('Custom::CrossAccountZoneDelegation', 0);
    t.resourceCountIs('AWS::ApiGatewayV2::DomainName', 0);
  });

  for (const [envName, zone] of [['staging', 'staging.example.net'], ['prod', 'app.example.net']] as const) {
    it(`${envName} creates its zone and delegates it from the control account's zone by id`, () => {
      const z = zoned(envName, zone);
      z.hasResourceProperties('AWS::Route53::HostedZone', { Name: `${zone}.` });
      // By id, so another zone with the domain's name can never be picked.
      z.hasResourceProperties('Custom::CrossAccountZoneDelegation', {
        ParentZoneId: 'Z0PARENTZONE',
        ParentZoneName: Match.absent(),
        DelegatedZoneName: zone,
        AssumeRoleArn: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:role/multiscale-dns-delegation']] },
      });
    });

    it(`${envName} serves the API on api.${zone}, and Google redirects there`, () => {
      const z = zoned(envName, zone);
      const host = `api.${zone}`;
      z.hasResourceProperties('AWS::ApiGatewayV2::DomainName', { DomainName: host });
      // And api-origin.<zone>, which CloudFront sends to (the API's edge, below).
      z.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 2);
      z.hasResourceProperties('AWS::Route53::RecordSet', { Name: `${host}.`, Type: 'A' });
      // Validated over public DNS, so it must wait for the delegation.
      const [cert] = Object.values(z.findResources('AWS::CertificateManager::Certificate', { Properties: { DomainName: host } }));
      const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
      assert.ok(([] as string[]).concat(cert.DependsOn ?? []).includes(delegation));
      z.hasOutput('ApiUrl', { Value: `https://${host}` });
      z.hasOutput('GoogleRedirectUri', { Value: `https://${host}/calendar/callback` });
      const [fn] = Object.values(z.findResources('AWS::Lambda::Function', { Properties: { Environment: { Variables: { API_URL: Match.anyValue() } } } }));
      assert.equal(fn.Properties.Environment.Variables.API_URL, `https://${host}`);
    });

    it(`${envName} signs in on auth.${zone}, keeping the Cognito prefix domain for builds that use it`, () => {
      const z = zoned(envName, zone);
      const host = `auth.${zone}`;
      // Cognito serves it through CloudFront, which only takes us-east-1 certificates.
      const [cert] = Object.values(z.findResources('AWS::CloudFormation::CustomResource', { Properties: { DomainName: host, Region: 'us-east-1' } }));
      const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
      assert.ok(([] as string[]).concat(cert.DependsOn ?? []).includes(delegation));
      z.resourceCountIs('AWS::Cognito::UserPoolDomain', 2);
      const [domain] = Object.values(z.findResources('AWS::Cognito::UserPoolDomain', { Properties: { Domain: host } }));
      assert.ok(domain.Properties.CustomDomainConfig.CertificateArn);
      // Cognito refuses a custom domain whose parent doesn't resolve.
      const [apex] = Object.keys(z.findResources('AWS::Route53::RecordSet', { Properties: { Name: `${zone}.`, Type: 'A' } }));
      assert.ok(([] as string[]).concat(domain.DependsOn ?? []).includes(apex));
      z.hasResourceProperties('AWS::Route53::RecordSet', { Name: `${host}.`, Type: 'A', AliasTarget: Match.objectLike({}) });
      z.hasOutput('CognitoDomain', { Value: `https://${host}` });
    });

    it(`${envName} serves releases on downloads.${zone} and release.${zone}, from one private bucket`, () => {
      const z = zoned(envName, zone);
      // Beside the mailbox of staging's sign-in checks.
      const releases = Object.keys(z.findResources('AWS::S3::Bucket')).filter((id) => !id.startsWith('SignInChecks'));
      assert.equal(releases.length, 1);
      z.hasResourceProperties('AWS::S3::Bucket', {
        PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      });
      // CloudFront only takes us-east-1 certificates; one covers both names.
      const [cert] = Object.values(
        z.findResources('AWS::CloudFormation::CustomResource', { Properties: { DomainName: `downloads.${zone}`, SubjectAlternativeNames: [`release.${zone}`], Region: 'us-east-1' } }),
      );
      const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
      assert.ok(([] as string[]).concat(cert.DependsOn ?? []).includes(delegation));
      const distributions = Object.values(z.findResources('AWS::CloudFront::Distribution')).map((d) => d.Properties.DistributionConfig);
      const byHost = (host: string) => distributions.find((d) => d.Aliases.includes(host));
      // Each host serves its own folder of the bucket.
      assert.equal(byHost(`downloads.${zone}`).Origins[0].OriginPath, '/downloads');
      assert.equal(byHost(`release.${zone}`).Origins[0].OriginPath, '/release');
      // The apps fetch the feed from their own origins. S3 answers CORS, and Origin is in the cache key, so a copy cached
      // for a request without one never reaches the apps.
      z.hasResourceProperties('AWS::S3::Bucket', { CorsConfiguration: { CorsRules: [{ AllowedMethods: ['GET', 'HEAD'], AllowedOrigins: ['*'] }] } });
      const policies = z.findResources('AWS::CloudFront::CachePolicy');
      const releasePolicy = policies[byHost(`release.${zone}`).DefaultCacheBehavior.CachePolicyId.Ref];
      assert.deepEqual(releasePolicy.Properties.CachePolicyConfig.ParametersInCacheKeyAndForwardedToOrigin.HeadersConfig, { HeaderBehavior: 'whitelist', Headers: ['Origin'] });
      const headerPolicies = z.findResources('AWS::CloudFront::ResponseHeadersPolicy');
      for (const host of [`downloads.${zone}`, `release.${zone}`]) {
        assert.equal(headerPolicies[byHost(host).DefaultCacheBehavior.ResponseHeadersPolicyId.Ref].Properties.ResponseHeadersPolicyConfig.CorsConfig, undefined);
      }
      for (const host of [`downloads.${zone}`, `release.${zone}`]) {
        assert.equal(byHost(host).DefaultCacheBehavior.ViewerProtocolPolicy, 'redirect-to-https');
        z.hasResourceProperties('AWS::Route53::RecordSet', { Name: `${host}.`, Type: 'A', AliasTarget: Match.objectLike({}) });
      }
      z.hasOutput('ReleaseUrl', { Value: `https://release.${zone}` });
      z.hasOutput('DownloadsUrl', { Value: `https://downloads.${zone}` });
      z.hasOutput('ReleaseBucket', { Value: Match.anyValue() });
    });

    it(`${envName} serves the web app on ${zone} itself, from the same bucket, and lets it sign in`, () => {
      const z = zoned(envName, zone);
      const web = Object.values(z.findResources('AWS::CloudFront::Distribution'))
        .map((d) => d.Properties.DistributionConfig)
        .find((d) => d.Aliases.includes(zone));
      assert.equal(web.Origins[0].OriginPath, '/web');
      assert.equal(web.DefaultRootObject, 'index.html');
      assert.equal(web.DefaultCacheBehavior.ViewerProtocolPolicy, 'redirect-to-https');
      // Sign-in comes back to /auth/callback, which only the app's page can answer.
      assert.deepEqual(
        web.CustomErrorResponses.map((r: { ErrorCode: number; ResponseCode: number; ResponsePagePath: string }) => [r.ErrorCode, r.ResponseCode, r.ResponsePagePath]),
        [[403, 200, '/index.html'], [404, 200, '/index.html']],
      );
      // Only the app's own scripts run, with SQLite's WebAssembly, and it talks only to its API and sign-in.
      const policies = z.findResources('AWS::CloudFront::ResponseHeadersPolicy');
      const csp = policies[web.DefaultCacheBehavior.ResponseHeadersPolicyId.Ref].Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy;
      assert.ok(csp.Override);
      assert.match(csp.ContentSecurityPolicy, /script-src 'self' 'wasm-unsafe-eval';/);
      // The database runs in a worker from the app's own files, which script-src allows while nothing narrower is set.
      assert.doesNotMatch(csp.ContentSecurityPolicy, /worker-src|child-src/);
      assert.ok(csp.ContentSecurityPolicy.includes(`connect-src 'self' https://api.${zone} https://auth.${zone};`));
      assert.match(csp.ContentSecurityPolicy, /frame-ancestors 'none'/);
      const [cert] = Object.values(z.findResources('AWS::CloudFormation::CustomResource', { Properties: { DomainName: zone, Region: 'us-east-1' } }));
      const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
      assert.ok(([] as string[]).concat(cert.DependsOn ?? []).includes(delegation));
      // The zone's own name, which Cognito needs to resolve, is the app.
      z.hasResourceProperties('AWS::Route53::RecordSet', { Name: `${zone}.`, Type: 'A', AliasTarget: Match.objectLike({}) });
      z.hasResourceProperties('AWS::Cognito::UserPoolClient', { ClientName: 'app', CallbackURLs: Match.arrayWith([`https://${zone}/auth/callback`]) });
      // Signing out can end on the app's own page, or where sign-in comes back, as apps and pages already open ask.
      z.hasResourceProperties('AWS::Cognito::UserPoolClient', { ClientName: 'app', LogoutURLs: ['multiscale://auth/callback', `https://${zone}/auth/callback`, `https://${zone}/`] });
      // And a Google consent started there goes back there.
      z.hasResourceProperties('AWS::Lambda::Function', { Environment: { Variables: Match.objectLike({ APP_RETURN_URLS: `multiscale://auth/callback,https://${zone}/auth/callback` }) } });
      z.hasOutput('WebUrl', { Value: `https://${zone}` });
    });

    it(`${envName} tells browsers to use HTTPS, not sniff types and send only the origin to other sites, from every host`, () => {
      const z = zoned(envName, zone);
      const distributions = Object.values(z.findResources('AWS::CloudFront::Distribution')).map((d) => d.Properties.DistributionConfig);
      assert.deepEqual(distributions.map((d) => d.Aliases[0]).sort(), [zone, `api.${zone}`, `downloads.${zone}`, `release.${zone}`].sort());
      for (const d of distributions) assertStandardHeaders(z, d);
    });
  }

  it('has no release hosting without a zone', () => {
    t.resourceCountIs('AWS::S3::Bucket', 0);
    t.resourceCountIs('AWS::CloudFront::Distribution', 0);
  });
});

describe("the API's edge", () => {
  const zone = 'staging.example.net';
  const host = `api.${zone}`;
  let z: Template;
  let resources: Record<string, Resource>;
  before(() => {
    z = Template.fromStack(build('staging', '/nonexistent', false, { ...config, dns: { zone } }));
    resources = z.toJSON().Resources;
  });
  const distribution = () => {
    const [[id, d]] = Object.entries(z.findResources('AWS::CloudFront::Distribution')).filter(([, d]) => d.Properties.DistributionConfig.Aliases.includes(host));
    return { id, config: d.Properties.DistributionConfig };
  };
  const acl = () => {
    const [[id, resource]] = Object.entries(z.findResources('Custom::WebAcl'));
    return { id, name: resource.Properties.Name as string, settings: JSON.parse(resource.Properties.Acl) };
  };
  const functionId = (prefix: string) => {
    const hit = Object.keys(resources).find((id) => id.startsWith(prefix) && resources[id].Type === 'AWS::Lambda::Function');
    assert.ok(hit, `no function ${prefix}`);
    return hit;
  };
  const statementsFor = (prefix: string) => {
    const role = (resources[functionId(prefix)].Properties.Role as any)['Fn::GetAtt'][0];
    return Object.values(resources)
      .filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === role))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as any[])
      .map((s): { Action: string[]; Resource: unknown } => ({ ...s, Action: [s.Action].flat() }));
  };
  // AwsCustomResource's calls, as JSON in its Create property, joined around the partition where an ARN names it.
  const text = (v: any): string =>
    typeof v === 'string' ? v : v['Fn::Join'] ? v['Fn::Join'][1].map(text).join(v['Fn::Join'][0]) : v.Ref === 'AWS::Partition' ? 'aws' : '<token>';
  const sdkCalls = () => Object.values(z.findResources('Custom::AWS')).map((r) => JSON.parse(text(r.Properties.Create)));
  const call = (action: string) => {
    const found = sdkCalls().find((c) => c.action === action);
    assert.ok(found, `no ${action} call`);
    return found;
  };

  it('serves api.<zone> from CloudFront, which caches nothing and passes every header, method and body to the gateway as sent', () => {
    const { config: d } = distribution();
    const [origin] = d.Origins;
    assert.equal(origin.DomainName, `api-origin.${zone}`);
    assert.equal(origin.CustomOriginConfig.OriginProtocolPolicy, 'https-only');
    // Managed-CachingDisabled, and Managed-AllViewerExceptHostHeader, which passes Authorization too.
    assert.equal(d.DefaultCacheBehavior.CachePolicyId, '4135ea2d-6df8-44a3-9df3-4b5a84be39ad');
    assert.equal(d.DefaultCacheBehavior.OriginRequestPolicyId, 'b689b0a8-53d0-40ab-baf2-68738e2966ac');
    assert.deepEqual(d.DefaultCacheBehavior.AllowedMethods, ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE']);
    // The API gzips its own answers.
    assert.equal(d.DefaultCacheBehavior.Compress, false);
    assert.equal(d.DefaultCacheBehavior.ViewerProtocolPolicy, 'https-only');
    // IPv4 only: one IPv6 client holds many addresses, which would each get the per-address limit.
    assert.equal(d.IPV6Enabled, false);
    // CloudFront only takes us-east-1 certificates, validated once the zone is delegated.
    const [cert] = Object.values(z.findResources('AWS::CloudFormation::CustomResource', { Properties: { DomainName: host, Region: 'us-east-1' } }));
    const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
    assert.ok(([] as string[]).concat(cert.DependsOn ?? []).includes(delegation));
    assert.ok(d.ViewerCertificate.AcmCertificateArn);
  });

  it('reaches the gateway on api-origin.<zone>, a custom domain of its own, which resolves before CloudFront sends to it', () => {
    const originHost = `api-origin.${zone}`;
    const [[domain, resource]] = Object.entries(z.findResources('AWS::ApiGatewayV2::DomainName', { Properties: { DomainName: originHost } }));
    const [cert] = Object.keys(z.findResources('AWS::CertificateManager::Certificate', { Properties: { DomainName: originHost } }));
    assert.deepEqual(resource.Properties.DomainNameConfigurations[0].CertificateArn, { Ref: cert });
    const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
    assert.ok(([] as string[]).concat(resources[cert].DependsOn ?? []).includes(delegation));
    const [mapping] = Object.keys(z.findResources('AWS::ApiGatewayV2::ApiMapping', { Properties: { DomainName: { Ref: domain } } }));
    const [record] = Object.keys(z.findResources('AWS::Route53::RecordSet', { Properties: { Name: `${originHost}.`, Type: 'A', AliasTarget: { DNSName: { 'Fn::GetAtt': [domain, 'RegionalDomainName'] } } } }));
    assert.ok(mapping && record);
    const { id } = distribution();
    assert.ok(([] as string[]).concat(resources[id].DependsOn ?? []).includes(record));
    // The gateway's domain for api.<zone> stays, with its certificate.
    z.hasResourceProperties('AWS::ApiGatewayV2::DomainName', { DomainName: host });
  });

  it('moves api.<zone> to CloudFront, keeping the address the apps and Google already use', () => {
    const { id } = distribution();
    z.hasResourceProperties('AWS::Route53::RecordSet', {
      Name: `${host}.`,
      Type: 'A',
      AliasTarget: { DNSName: { 'Fn::GetAtt': [id, 'DomainName'] }, HostedZoneId: Match.anyValue() },
    });
    z.hasOutput('ApiUrl', { Value: `https://${host}` });
  });

  it('puts the web ACL on the distribution, made in us-east-1 by a custom resource', () => {
    const { id, name } = acl();
    assert.equal(name, 'Multiscale-staging-api');
    assert.deepEqual(distribution().config.WebACLId, { 'Fn::GetAtt': [id, 'Arn'] });
    assert.equal(resources[functionId('ApiEdgeAclFunction')].Properties.Runtime, 'nodejs26.x');
    const handler = statementsFor('ApiEdgeAclFunction');
    const waf = handler.filter((s) => s.Action.some((a) => a.startsWith('wafv2:')));
    assert.deepEqual(waf.flatMap((s) => s.Action).sort(), ['wafv2:CreateWebACL', 'wafv2:DeleteWebACL', 'wafv2:GetWebACL', 'wafv2:ListWebACLs', 'wafv2:UpdateWebACL']);
    // Listing has no resource to scope it to.
    for (const s of waf.filter((s) => !s.Action.includes('wafv2:ListWebACLs'))) assert.match(JSON.stringify(s.Resource), /:wafv2:us-east-1:111111111111:global\/webacl\/\*/);
  });

  it('limits each sign-in token to 3,000 requests in 5 minutes, by the Authorization header', () => {
    const { settings } = acl();
    assert.deepEqual(settings.DefaultAction, { Allow: {} });
    const rule = settings.Rules.find((r: any) => r.Name === 'PerSignInToken');
    assert.deepEqual(rule.Statement, {
      RateBasedStatement: {
        Limit: 3000,
        EvaluationWindowSec: 300,
        AggregateKeyType: 'CUSTOM_KEYS',
        CustomKeys: [{ Header: { Name: 'authorization', TextTransformations: [{ Priority: 0, Type: 'NONE' }] } }],
      },
    });
    assert.deepEqual(rule.VisibilityConfig, { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'PerSignInToken' });
  });

  it('limits each address to 1,500 requests in 5 minutes when they carry no Authorization header', () => {
    const rule = acl().settings.Rules.find((r: any) => r.Name === 'PerAddressWithoutSignIn');
    assert.deepEqual(rule.Statement, {
      RateBasedStatement: {
        Limit: 1500,
        EvaluationWindowSec: 300,
        AggregateKeyType: 'IP',
        ScopeDownStatement: {
          NotStatement: {
            Statement: {
              SizeConstraintStatement: {
                FieldToMatch: { SingleHeader: { Name: 'authorization' } },
                ComparisonOperator: 'GT',
                Size: 0,
                TextTransformations: [{ Priority: 0, Type: 'NONE' }],
              },
            },
          },
        },
      },
    });
    assert.deepEqual(rule.VisibilityConfig, { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'PerAddressWithoutSignIn' });
  });

  it('limits each address to 10,000 requests in 5 minutes whatever they carry, so made-up tokens get past neither limit', () => {
    const { settings } = acl();
    assert.deepEqual(settings.Rules.map((r: any) => [r.Name, r.Priority]), [['PerSignInToken', 0], ['PerAddressWithoutSignIn', 1], ['PerAddress', 2]]);
    const rule = settings.Rules.find((r: any) => r.Name === 'PerAddress');
    assert.deepEqual(rule.Statement, { RateBasedStatement: { Limit: 10000, EvaluationWindowSec: 300, AggregateKeyType: 'IP' } });
    assert.deepEqual(rule.VisibilityConfig, { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'PerAddress' });
  });

  it("answers every rule with 429 rate_limited and a Retry-After of the rule's window, which the apps' pages can read", () => {
    const { settings } = acl();
    for (const rule of settings.Rules) {
      assert.deepEqual(rule.Action, {
        Block: {
          CustomResponse: {
            ResponseCode: 429,
            CustomResponseBodyKey: 'rate-limited',
            ResponseHeaders: [
              { Name: 'retry-after', Value: String(rule.Statement.RateBasedStatement.EvaluationWindowSec) },
              { Name: 'access-control-allow-origin', Value: '*' },
              // Retry-After isn't one of the headers a page may read without being told.
              { Name: 'access-control-expose-headers', Value: 'retry-after' },
            ],
          },
        },
      });
      assert.equal(rule.Statement.RateBasedStatement.EvaluationWindowSec, 300);
    }
    assert.deepEqual(settings.CustomResponseBodies, { 'rate-limited': { ContentType: 'APPLICATION_JSON', Content: '{"error":"rate_limited"}' } });
    assert.deepEqual(settings.VisibilityConfig, { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'Multiscale-staging-api' });
  });

  it('emails alarmEmail from us-east-1, where WAF counts, when the token rule blocks anything', () => {
    const alarm = call('putMetricAlarm');
    assert.equal(alarm.region, 'us-east-1');
    assert.deepEqual(alarm.parameters, {
      AlarmName: 'Multiscale-staging-edge-token-blocked',
      AlarmDescription: alarm.parameters.AlarmDescription,
      Namespace: 'AWS/WAFV2',
      MetricName: 'BlockedRequests',
      Dimensions: [{ Name: 'WebACL', Value: 'Multiscale-staging-api' }, { Name: 'Rule', Value: 'PerSignInToken' }],
      Statistic: 'Sum',
      Period: 300,
      EvaluationPeriods: 1,
      Threshold: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      TreatMissingData: 'notBreaching',
      AlarmActions: [alarm.parameters.AlarmActions[0]],
    });
    assert.match(alarm.parameters.AlarmActions[0], /:sns:us-east-1:111111111111:Multiscale-staging-edge-alarms$/);
    // An alarm can only notify a topic in its own region, so the edge has a topic there.
    const topic = call('createTopic');
    assert.deepEqual([topic.region, topic.parameters], ['us-east-1', { Name: 'Multiscale-staging-edge-alarms' }]);
    const subscription = call('subscribe');
    assert.deepEqual(subscription.parameters, { TopicArn: alarm.parameters.AlarmActions[0], Protocol: 'email', Endpoint: 'alarms@example.com' });
    assert.ok(!sdkCalls().some((c) => JSON.stringify(c).includes('events')), 'it does not page');
  });

  it('turns the gateway\'s own execute-api address off', () => {
    z.hasResourceProperties('AWS::ApiGatewayV2::Api', { DisableExecuteApiEndpoint: true });
  });

  it("has the API refuse what reached the gateway without CloudFront's header, which comes from SSM", () => {
    const parameter = '/multiscale/staging/origin-verify';
    const [origin] = distribution().config.Origins;
    assert.deepEqual(origin.OriginCustomHeaders, [{ HeaderName: 'x-origin-verify', HeaderValue: `{{resolve:ssm:${parameter}}}` }]);
    const api = resources[functionId('ApiFunction')];
    assert.equal(api.Properties.Environment.Variables.ORIGIN_VERIFY_PARAM, parameter);
    assert.ok(statementsFor('ApiFunction').some((s) => s.Action.includes('ssm:GetParameter') && JSON.stringify(s.Resource).includes(`:parameter${parameter}`)));
    // Only after api.<zone> points at CloudFront does a version that refuses direct requests start, so no request on its
    // way straight to the gateway is turned away.
    const [record] = Object.keys(z.findResources('AWS::Route53::RecordSet', { Properties: { Name: `${host}.`, Type: 'A' } }));
    assert.ok(([] as string[]).concat(api.DependsOn ?? []).includes(record));
    // For the integration suite's check that the gateway refuses a request that skipped CloudFront.
    z.hasOutput('ApiOrigin', { Value: `api-origin.${zone}` });
  });

  it('is left out without a zone, where the API keeps its execute-api address', () => {
    t.resourceCountIs('Custom::WebAcl', 0);
    t.hasResourceProperties('AWS::ApiGatewayV2::Api', { DisableExecuteApiEndpoint: Match.absent() });
    assert.equal(all[logicalId('ApiFunction')].Properties.Environment.Variables.ORIGIN_VERIFY_PARAM, undefined);
  });
});

describe('release role', () => {
  const withPipeline = (envName: 'staging' | 'prod', zone?: string) => {
    const app = new App();
    const stack = new MultiscaleStack(app, `Multiscale-${envName}`, {
      envName, config: { ...config, ...(zone ? { dns: { zone } } : {}) }, control, backendDist: '/nonexistent', requireBinaries: false, pipelineAccount: '333333333333',
    });
    return Template.fromStack(stack).toJSON().Resources as Record<string, Resource>;
  };
  const roleOf = (resources: Record<string, Resource>) => Object.entries(resources).find(([, r]) => r.Type === 'AWS::IAM::Role' && r.Properties.RoleName === 'multiscale-release');

  it("is there only when control.yaml sets up the pipeline, and the environment has somewhere to release to", () => {
    assert.equal(roleOf(all), undefined);
    assert.equal(roleOf(withPipeline('staging')), undefined);
    assert.ok(roleOf(withPipeline('staging', 'staging.example.net')));
  });

  it("trusts only the pipeline's build role, in the control account", () => {
    const [, role] = roleOf(withPipeline('prod', 'app.example.net'))!;
    const [statement] = role.Properties.AssumeRolePolicyDocument.Statement;
    assert.equal(statement.Action, 'sts:AssumeRole');
    assert.deepEqual(statement.Principal, { AWS: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:root']] } });
    assert.deepEqual(statement.Condition, { ArnEquals: { 'aws:PrincipalArn': { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:role/multiscale-pipeline']] } } });
  });

  const statementsOf = (resources: Record<string, Resource>, roleId: string) => Object.values(resources)
    .filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === roleId))
    .flatMap((p) => p.Properties.PolicyDocument.Statement as any[]);

  it("may read the test users' passwords, logs, metrics, outputs and the release bucket, and write nothing", () => {
    const resources = withPipeline('prod', 'app.example.net');
    const [roleId] = roleOf(resources)!;
    const statements = statementsOf(resources, roleId);
    const actionsOf = statements.flatMap((s) => [s.Action].flat()).sort();
    assert.deepEqual(actionsOf.filter((a) => !a.startsWith('s3:')), ['cloudformation:DescribeStacks', 'cloudwatch:GetMetricStatistics', 'logs:FilterLogEvents', 'ssm:GetParameter']);
    // The suites' users by name, so no other password under the environment's path, such as the App Store reviewer's.
    const ssm = statements.find((s) => s.Action === 'ssm:GetParameter');
    const names = [ssm.Resource].flat().map((r: any) => JSON.stringify(r).match(/parameter\/multiscale\/prod\/([\w*-]+)"/)![1]);
    assert.deepEqual(names, ['test-user-password', 'second-test-user-password', 'history-user-password']);
    assert.ok(!actionsOf.some((a) => a.startsWith('dynamodb:') || a.startsWith('lambda:') || a === '*'));
    // Reads only: the steps that sign in as it install and run npm packages.
    const s3 = actionsOf.filter((a) => a.startsWith('s3:'));
    assert.ok(s3.length > 0 && s3.every((a) => /^s3:(Get|List)/.test(a)), s3.join());
    const bucket = statements.filter((s) => [s.Action].flat().some((a: string) => a.startsWith('s3:'))).flatMap((s) => [s.Resource].flat());
    assert.ok(bucket.every((r: any) => JSON.stringify(r).includes('Releases')), JSON.stringify(bucket));
  });

  const publishOf = (resources: Record<string, Resource>) => Object.entries(resources).find(([, r]) => r.Type === 'AWS::IAM::Role' && r.Properties.RoleName === 'multiscale-publish');

  it("has a publish role beside it, trusted only by the pipeline's publishing step, in the control account", () => {
    assert.equal(publishOf(all), undefined);
    assert.equal(publishOf(withPipeline('staging')), undefined);
    const [, role] = publishOf(withPipeline('prod', 'app.example.net'))!;
    const [statement] = role.Properties.AssumeRolePolicyDocument.Statement;
    assert.deepEqual(statement.Principal, { AWS: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:root']] } });
    assert.deepEqual(statement.Condition, { ArnEquals: { 'aws:PrincipalArn': { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:role/multiscale-pipeline-publisher']] } } });
  });

  it("lets the publish role read the stack's outputs and read and write the release bucket, and delete nothing", () => {
    const resources = withPipeline('prod', 'app.example.net');
    const [roleId] = publishOf(resources)!;
    const statements = statementsOf(resources, roleId);
    const actionsOf = statements.flatMap((s) => [s.Action].flat()).sort();
    assert.deepEqual(actionsOf.filter((a) => !a.startsWith('s3:')), ['cloudformation:DescribeStacks']);
    assert.ok(actionsOf.includes('s3:PutObject'));
    assert.ok(!actionsOf.some((a) => /^s3:(Delete|\*)/.test(a) || a === '*'), actionsOf.join());
    const bucket = statements.filter((s) => [s.Action].flat().some((a: string) => a.startsWith('s3:'))).flatMap((s) => [s.Resource].flat());
    assert.ok(bucket.every((r: any) => JSON.stringify(r).includes('Releases')), JSON.stringify(bucket));
  });
});

describe('paging', () => {
  const busArn = 'arn:aws:events:us-west-2:444444444444:event-bus/paging';
  const pagingConfig: Config = { ...config, paging: { busArn } };
  const synth = (envName: 'staging' | 'prod', withConfig = pagingConfig) => {
    const stack = new MultiscaleStack(new App(), `Multiscale-${envName}`, {
      envName, config: { ...withConfig, dns: { zone: `${envName}.example.net` } }, control, backendDist: '/nonexistent', requireBinaries: false, pipelineAccount: '333333333333',
    });
    return Template.fromStack(stack).toJSON() as { Resources: Record<string, Resource>; Outputs: Record<string, { Value: unknown }> };
  };
  const forwards = (resources: Record<string, Resource>) =>
    Object.values(resources).filter((r) => r.Type === 'AWS::Events::Rule' && JSON.stringify(r.Properties.Targets ?? []).includes(busArn));
  const smokes = (resources: Record<string, Resource>) => Object.entries(resources).filter(([, r]) => r.Type === 'AWS::CloudWatch::Alarm' && r.Properties.AlarmName === 'PagingSmoke');
  const releaseStatements = (resources: Record<string, Resource>) => {
    const [roleId] = Object.entries(resources).find(([, r]) => r.Type === 'AWS::IAM::Role' && r.Properties.RoleName === 'multiscale-release')!;
    return Object.values(resources)
      .filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === roleId))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as any[]);
  };

  it("forwards only prod's five user-impacting alarms, and its PagingSmoke, to the paging bus", () => {
    const { Resources } = synth('prod');
    const [rule, ...others] = forwards(Resources);
    assert.ok(rule, 'no rule forwards to the bus');
    assert.equal(others.length, 0);
    const forwarded = (rule.Properties.EventPattern.resources as any[]).map((r) => r['Fn::GetAtt'][0].replace(/[0-9A-F]{8}$/, ''));
    // The Lambda error rate, not the count: one crash or timeout emails and can roll a canary back, but pages no one.
    assert.deepEqual(forwarded, ['Api5xxRate', 'ApiLatency', 'LambdaErrorRate', 'CanaryFailures', 'UpdatesBroken', 'PagingLinkPagingSmoke']);
    assert.deepEqual(rule.Properties.EventPattern.detail, { state: { value: ['ALARM', 'OK'] } });
  });

  it('forwards nothing from staging, even with a bus in its config, since none of its alarms page', () => {
    const { Resources } = synth('staging');
    assert.deepEqual(forwards(Resources), []);
    assert.deepEqual(smokes(Resources), []);
    assert.ok(!releaseStatements(Resources).some((s) => [s.Action].flat().includes('cloudwatch:SetAlarmState')));
  });

  it('adds nothing for paging where the config names no bus', () => {
    const { Resources, Outputs } = synth('prod', config);
    assert.deepEqual(forwards(Resources), []);
    assert.deepEqual(smokes(Resources), []);
    assert.equal(Outputs.PagingSmokeAlarm, undefined);
  });

  it('has a PagingSmoke in prod, which is never a release alarm', () => {
    const { Resources } = synth('prod');
    const [[smokeId], ...others] = smokes(Resources);
    assert.equal(others.length, 0);
    for (const [, group] of Object.entries(Resources).filter(([, r]) => r.Type === 'AWS::CodeDeploy::DeploymentGroup')) {
      assert.ok(!JSON.stringify(group.Properties.AlarmConfiguration).includes(smokeId), 'PagingSmoke would hold a release back and roll a canary back');
    }
  });

  // On any alarm, SetAlarmState could set Api5xxRate to OK and hide an incident, or to ALARM, which pages and rolls a
  // canary back.
  it("lets the release role set PagingSmoke's state, and no other alarm's", () => {
    const { Resources } = synth('prod');
    const [[smokeId]] = smokes(Resources);
    const sets = releaseStatements(Resources).filter((s) => [s.Action].flat().includes('cloudwatch:SetAlarmState'));
    assert.deepEqual(sets, [{ Action: 'cloudwatch:SetAlarmState', Effect: 'Allow', Resource: { 'Fn::GetAtt': [smokeId, 'Arn'] } }]);
  });

  it("names PagingSmoke and the link's rule for the smoke check", () => {
    const { Resources, Outputs } = synth('prod');
    const [[smokeId]] = smokes(Resources);
    const [ruleId] = Object.entries(Resources).find(([, r]) => forwards({ x: r }).length === 1)!;
    assert.deepEqual(Outputs.PagingSmokeAlarm.Value, { Ref: smokeId });
    assert.deepEqual(Outputs.PagingRule.Value, { Ref: ruleId });
  });
});

describe('attachments', () => {
  const publicKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }) as string;
  // Two keys, as during a rotation: both trusted, the API signing with the newer.
  const keys = { k1: publicKey(), k2: publicKey() };
  const zone = 'staging.example.net';
  const withFiles = (envName: 'staging' | 'prod', zoned: boolean, pipelineAccount?: string) => {
    const filesConfig: Config = {
      ...config,
      auth: { ...config.auth, signInCallbackUrls: [...config.auth.signInCallbackUrls, 'http://localhost:5199/auth/callback'] },
      ...(zoned ? { dns: { zone } } : {}),
      files: { keys, signWith: 'k2' },
    };
    const stack = new MultiscaleStack(new App(), `Multiscale-${envName}`, { envName, config: filesConfig, control, backendDist: '/nonexistent', requireBinaries: false, pipelineAccount });
    return Template.fromStack(stack);
  };
  const resourcesOf = (template: Template) => template.toJSON().Resources as Record<string, Resource>;
  const idOf = (resources: Record<string, Resource>, type: string, prefix: string) => {
    const hit = Object.keys(resources).find((id) => id.startsWith(prefix) && resources[id].Type === type);
    assert.ok(hit, `no ${type} ${prefix}`);
    return hit;
  };
  const roleOf = (resources: Record<string, Resource>, functionPrefix: string) =>
    (resources[idOf(resources, 'AWS::Lambda::Function', functionPrefix)].Properties.Role as any)['Fn::GetAtt'][0];
  const statementsOf = (resources: Record<string, Resource>, role: string) => Object.values(resources)
    .filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === role))
    .flatMap((p) => p.Properties.PolicyDocument.Statement as any[])
    .map((s) => ({ ...s, Action: [s.Action].flat() as string[] }));
  const policyIn = (resources: Record<string, Resource>, functionPrefix: string) => statementsOf(resources, roleOf(resources, functionPrefix));
  const underU = (bucket: string) => ({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [bucket, 'Arn'] }, '/u/*']] });

  let z: Template;
  let zr: Record<string, Resource>;
  let bare: Template;
  let bucket: string;
  let distribution: any;
  before(() => {
    z = withFiles('staging', true);
    zr = resourcesOf(z);
    bare = withFiles('staging', false);
    bucket = idOf(zr, 'AWS::S3::Bucket', 'Files');
    distribution = Object.values(zr)
      .filter((r) => r.Type === 'AWS::CloudFront::Distribution')
      .map((r) => r.Properties.DistributionConfig)
      .find((d) => d.Aliases.includes(`files.${zone}`));
  });

  it('keeps files in a private bucket: no public access, encrypted, HTTPS only, no versions, kept with the stack gone', () => {
    const b = zr[bucket];
    assert.deepEqual(b.Properties.PublicAccessBlockConfiguration, { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
    assert.deepEqual(b.Properties.BucketEncryption.ServerSideEncryptionConfiguration, [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }]);
    // A delete is final: the record decides when a file goes.
    assert.equal(b.Properties.VersioningConfiguration, undefined);
    assert.equal(b.DeletionPolicy, 'Retain');
  });

  it('aborts uploads left unfinished for a day, expires exports after a day, and never expires or moves a file', () => {
    assert.deepEqual(zr[bucket].Properties.LifecycleConfiguration.Rules, [
      { AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 }, Status: 'Enabled' },
      { ExpirationInDays: 1, Prefix: 'exports/', Status: 'Enabled' },
    ]);
  });

  it('lets only the files distribution read the bucket, through origin access control, and refuses plain HTTP', () => {
    const [policy] = Object.values(zr).filter((r) => r.Type === 'AWS::S3::BucketPolicy' && r.Properties.Bucket.Ref === bucket);
    const statements = policy.Properties.PolicyDocument.Statement as any[];
    const allows = statements.filter((s) => s.Effect === 'Allow');
    assert.equal(allows.length, 1, JSON.stringify(allows));
    assert.equal(allows[0].Action, 's3:GetObject');
    assert.deepEqual(allows[0].Principal, { Service: 'cloudfront.amazonaws.com' });
    const filesDistribution = idOf(zr, 'AWS::CloudFront::Distribution', 'FilesDistribution');
    assert.match(JSON.stringify(allows[0].Condition.StringEquals['AWS:SourceArn']), new RegExp(`"Ref":"${filesDistribution}"`));
    const denies = statements.filter((s) => s.Effect === 'Deny');
    assert.equal(denies.length, 1);
    assert.deepEqual(denies[0].Condition, { Bool: { 'aws:SecureTransport': 'false' } });
  });

  it("takes uploads, and answers downloads' CORS, only from the apps' own origins", () => {
    const origins = ['multiscale-app://app', 'capacitor://localhost', 'http://localhost:5199'];
    for (const [template, expected] of [[z, [`https://${zone}`, ...origins]], [bare, origins]] as const) {
      const [rule] = resourcesOf(template)[idOf(resourcesOf(template), 'AWS::S3::Bucket', 'Files')].Properties.CorsConfiguration.CorsRules;
      assert.deepEqual(rule, {
        AllowedMethods: ['PUT', 'GET', 'HEAD'],
        AllowedOrigins: expected,
        AllowedHeaders: ['content-type', 'content-disposition', 'x-amz-checksum-sha256'],
        MaxAge: 86400,
      });
    }
  });

  it(`serves files on files.${zone} only to requests signed by a trusted key, with Origin in the cache key`, () => {
    const behaviour = distribution.DefaultCacheBehavior;
    assert.deepEqual(behaviour.TrustedKeyGroups, [{ Ref: idOf(zr, 'AWS::CloudFront::KeyGroup', 'FilesKeys') }]);
    assert.equal(behaviour.ViewerProtocolPolicy, 'redirect-to-https');
    assert.deepEqual(behaviour.AllowedMethods, ['GET', 'HEAD']);
    assert.ok(distribution.Origins[0].OriginAccessControlId);
    assert.ok(!distribution.Origins[0].OriginPath);
    const policy = zr[behaviour.CachePolicyId.Ref].Properties.CachePolicyConfig;
    assert.deepEqual(policy.ParametersInCacheKeyAndForwardedToOrigin.HeadersConfig, { HeaderBehavior: 'whitelist', Headers: ['Origin'] });
    assert.equal(distribution.PriceClass, 'PriceClass_100');
    // CloudFront only takes us-east-1 certificates, validated once the zone is delegated.
    const [cert] = Object.values(z.findResources('AWS::CloudFormation::CustomResource', { Properties: { DomainName: `files.${zone}`, Region: 'us-east-1' } }));
    const [delegation] = Object.keys(z.findResources('Custom::CrossAccountZoneDelegation'));
    assert.ok(([] as string[]).concat(cert.DependsOn ?? []).includes(delegation));
    z.hasResourceProperties('AWS::Route53::RecordSet', { Name: `files.${zone}.`, Type: 'A', AliasTarget: Match.objectLike({}) });
  });

  it('runs nothing at the edge: no Lambda@Edge, no functions, no WAF, and nothing a file holds can run', () => {
    for (const template of [z, bare]) {
      // Only the API's own distribution has WAF (the API's edge, above).
      const distributions = Object.values(template.findResources('AWS::CloudFront::Distribution')).map((r) => r.Properties.DistributionConfig);
      for (const d of distributions.filter((d) => !d.Aliases?.includes(`api.${zone}`))) {
        assert.equal(d.DefaultCacheBehavior.LambdaFunctionAssociations, undefined);
        assert.equal(d.DefaultCacheBehavior.FunctionAssociations, undefined);
        assert.equal(d.WebACLId, undefined);
      }
      assert.equal(Object.values(resourcesOf(template)).filter((r) => r.Type.startsWith('AWS::WAFv2::') || r.Type === 'AWS::CloudFront::Function').length, 0);
    }
    const headers = zr[distribution.DefaultCacheBehavior.ResponseHeadersPolicyId.Ref].Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig;
    assert.deepEqual(headers.ContentTypeOptions, { Override: true });
    assert.deepEqual(headers.ContentSecurityPolicy, { ContentSecurityPolicy: "default-src 'none'; sandbox", Override: true });
    assertStandardHeaders(z, distribution);
  });

  it('trusts every configured public key, and the API signs with the one signWith names', () => {
    const publicKeys = Object.entries(zr).filter(([, r]) => r.Type === 'AWS::CloudFront::PublicKey');
    assert.deepEqual(publicKeys.map(([, r]) => r.Properties.PublicKeyConfig.EncodedKey).sort(), [keys.k1, keys.k2].sort());
    const group = zr[idOf(zr, 'AWS::CloudFront::KeyGroup', 'FilesKeys')].Properties.KeyGroupConfig;
    assert.deepEqual(group.Items.map((item: any) => item.Ref).sort(), publicKeys.map(([id]) => id).sort());
    const signer = publicKeys.find(([, r]) => r.Properties.PublicKeyConfig.EncodedKey === keys.k2)![0];
    const env = zr[idOf(zr, 'AWS::Lambda::Function', 'ApiFunction')].Properties.Environment.Variables;
    assert.deepEqual(env.FILES_KEY_ID, { Ref: signer });
    assert.equal(env.FILES_KEY_PARAM, '/multiscale/staging/files/k2');
  });

  it('tells the API where uploads go and where files are served, and retention which bucket to delete from', () => {
    const upload = { 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [bucket, 'RegionalDomainName'] }]] };
    const api = zr[idOf(zr, 'AWS::Lambda::Function', 'ApiFunction')].Properties.Environment.Variables;
    assert.deepEqual(api.FILES_UPLOAD_URL, upload);
    assert.equal(api.FILES_URL, `https://files.${zone}`);
    assert.deepEqual(zr[idOf(zr, 'AWS::Lambda::Function', 'RetentionFunction')].Properties.Environment.Variables.FILES_BUCKET, { Ref: bucket });
    z.hasOutput('FilesUrl', { Value: `https://files.${zone}` });
    z.hasOutput('FilesUploadUrl', { Value: upload });
    // Without a zone, the distribution's own name.
    const br = resourcesOf(bare);
    const bareDistribution = idOf(br, 'AWS::CloudFront::Distribution', 'FilesDistribution');
    const own = { 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [bareDistribution, 'DomainName'] }]] };
    assert.deepEqual(br[idOf(br, 'AWS::Lambda::Function', 'ApiFunction')].Properties.Environment.Variables.FILES_URL, own);
    bare.hasOutput('FilesUrl', { Value: own });
    assert.equal(br[bareDistribution].Properties.DistributionConfig.Aliases, undefined);
  });

  it('lets the API presign uploads only into u/, and read only the configured keys beside the Google secrets', () => {
    const api = policyIn(zr, 'Api');
    const s3 = api.filter((s) => s.Action.some((a: string) => a.startsWith('s3:')));
    assert.deepEqual(s3.map((s) => [s.Action, s.Resource]), [[['s3:PutObject'], underU(bucket)]]);
    // Beside them, the edge's header (the API's edge, above).
    const get = api.filter((s) => s.Action.includes('ssm:GetParameter') && !JSON.stringify(s.Resource).includes('/origin-verify'));
    assert.equal(get.length, 2);
    const files = get.find((s) => JSON.stringify(s.Resource).includes('/files/'))!;
    assert.deepEqual(files.Action, ['ssm:GetParameter']);
    // Both while signWith moves to k2: the role changes before the canary ends, and the version still taking most
    // traffic reads k1, the key it signs with.
    const named = [files.Resource].flat().map((r: unknown) => JSON.stringify(r).match(/:parameter\/multiscale\/staging\/files\/(\w+)"\]\]\}$/)?.[1]);
    assert.deepEqual(named.sort(), ['k1', 'k2']);
    assert.match(JSON.stringify(get.find((s) => s !== files)!.Resource), /google\/\*"/);
  });

  it('lets retention delete only files under u/, and read and remove what the API keeps about them', () => {
    const retention = policyIn(zr, 'Retention');
    const s3 = retention.filter((s) => s.Action.some((a: string) => a.startsWith('s3:')));
    assert.deepEqual(s3.map((s) => [s.Action, s.Resource]), [[['s3:DeleteObject'], underU(bucket)]]);
    const dynamo = (statements: any[]) => statements.flatMap((s) => s.Action).filter((a: string) => a.startsWith('dynamodb:') && !/Stream|Shard|GetRecords/.test(a)).sort();
    assert.deepEqual(dynamo(retention), ['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Scan', 'dynamodb:UpdateItem']);
    const prod = resourcesOf(withFiles('prod', true));
    assert.deepEqual(dynamo(policyIn(prod, 'Retention')), ['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Scan', 'dynamodb:UpdateItem']);
  });

  it('gives no other role any access to the files bucket', () => {
    const resources = resourcesOf(withFiles('staging', true, '333333333333'));
    const files = idOf(resources, 'AWS::S3::Bucket', 'Files');
    const allowed = new Set([roleOf(resources, 'Api'), roleOf(resources, 'Retention'), roleOf(resources, 'Account')]);
    const naming = Object.values(resources)
      .filter((r) => r.Type === 'AWS::IAM::Policy' && JSON.stringify(r.Properties.PolicyDocument).includes(`"${files}"`))
      .flatMap((r) => r.Properties.Roles.map((x: any) => x.Ref));
    assert.deepEqual(new Set(naming), allowed);
    for (const r of Object.values(resources).filter((r) => r.Type === 'AWS::IAM::Role')) {
      assert.doesNotMatch(JSON.stringify(r.Properties.Policies ?? []), new RegExp(`"${files}"`));
    }
  });

  it("lets the account function reach only people's own prefixes: read files, put exports, list and delete both", () => {
    const resources = resourcesOf(withFiles('staging', true, '333333333333'));
    const files = idOf(resources, 'AWS::S3::Bucket', 'Files');
    const role = roleOf(resources, 'Account');
    const statements = Object.values(resources)
      .filter((r) => r.Type === 'AWS::IAM::Policy' && r.Properties.Roles.some((x: any) => x.Ref === role))
      .flatMap((r) => r.Properties.PolicyDocument.Statement as any[])
      .filter((st) => JSON.stringify(st.Resource).includes(`"${files}"`));
    const byAction = (action: string) => statements.filter((st) => [st.Action].flat().includes(action)).flatMap((st) => [st.Resource].flat().map((r: unknown) => JSON.stringify(r)));
    const under = (prefix: string) => new RegExp(`"/${prefix.replace('*', '\\*')}"`);
    assert.ok(byAction('s3:GetObject').every((r) => under('u/*').test(r)));
    assert.ok(byAction('s3:PutObject').length > 0 && byAction('s3:PutObject').every((r) => under('exports/*').test(r)));
    assert.deepEqual(byAction('s3:DeleteObject').map((r) => (under('u/*').test(r) ? 'u' : under('exports/*').test(r) ? 'exports' : r)), ['u', 'exports']);
    const list = statements.find((st) => [st.Action].flat().includes('s3:ListBucket'));
    // IfExists: a GetObject of a key that isn't there checks ListBucket with no prefix, and so answers 404, not 403.
    assert.deepEqual(list.Condition, { StringLikeIfExists: { 's3:prefix': ['u/*', 'exports/*'] } });
  });

  it("adds the files host and the bucket to the web app's connect-src, and blob: images", () => {
    const web = Object.values(zr).filter((r) => r.Type === 'AWS::CloudFront::Distribution').map((r) => r.Properties.DistributionConfig).find((d) => d.Aliases.includes(zone));
    const csp = JSON.stringify(zr[web.DefaultCacheBehavior.ResponseHeadersPolicyId.Ref].Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy);
    assert.ok(csp.includes(`connect-src 'self' https://api.${zone} https://auth.${zone} https://files.${zone} https://"`), csp);
    assert.ok(csp.includes(`{"Fn::GetAtt":["${bucket}","RegionalDomainName"]}`), csp);
    assert.ok(csp.includes("img-src 'self' data: blob:"), csp);
  });

  it('has none of it until the environment sets files', () => {
    for (const type of ['AWS::CloudFront::KeyGroup', 'AWS::CloudFront::PublicKey', 'AWS::CloudFront::Distribution', 'AWS::S3::Bucket']) t.resourceCountIs(type, 0);
    for (const fn of ['Api', 'Retention', 'Account']) assert.ok(!actions(fn).some((a) => a.startsWith('s3:')), fn);
    const variables = ofType('AWS::Lambda::Function').flatMap(([, r]) => Object.keys(r.Properties.Environment?.Variables ?? {}));
    assert.ok(!variables.some((name) => name.startsWith('FILES_')));
    assert.ok(!Object.keys(t.toJSON().Outputs).some((name) => name.startsWith('Files')));
  });
});
