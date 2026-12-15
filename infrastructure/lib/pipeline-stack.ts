// The release pipeline, in the control account: each main commit is built once, deployed to staging and tested there,
// and after a window in which the owner can stop it, promoted to prod by the backend's canary, tested, and published.
// No one approves it. docs/releasing.md describes it. The steps themselves are scripts/pipeline.sh, run by CodeBuild;
// deploy rights stay in AWS.

import { join } from 'node:path';
import { CfnCapabilities, CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { type BuildEnvironmentVariable, BuildEnvironmentVariableType, BuildSpec, ComputeType, LinuxBuildImage, PipelineProject, Project } from 'aws-cdk-lib/aws-codebuild';
import { Artifact, GlobalVariables, Pipeline, PipelineType, Variable } from 'aws-cdk-lib/aws-codepipeline';
import {
  CloudFormationCreateReplaceChangeSetAction, CloudFormationExecuteChangeSetAction, CodeBuildAction, CodeStarConnectionsSourceAction, StateMachineInput,
  StepFunctionInvokeAction,
} from 'aws-cdk-lib/aws-codepipeline-actions';
import { CfnConnection } from 'aws-cdk-lib/aws-codestarconnections';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, RuleTargetInput, EventField } from 'aws-cdk-lib/aws-events';
import { SnsTopic } from 'aws-cdk-lib/aws-events-targets';
import { OidcProviderNative, Policy, PolicyStatement, Role, ServicePrincipal, WebIdentityPrincipal } from 'aws-cdk-lib/aws-iam';
import { Key } from 'aws-cdk-lib/aws-kms';
import { Architecture, Code, Function as LambdaFunction, FunctionUrlAuthType, Runtime } from 'aws-cdk-lib/aws-lambda';
import { FilterPattern, LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Schedule, ScheduleExpression } from 'aws-cdk-lib/aws-scheduler';
import { CodeBuildStartBuild } from 'aws-cdk-lib/aws-scheduler-targets';
import { Topic } from 'aws-cdk-lib/aws-sns';
import {
  Choice, Condition, DefinitionBody, Errors, IntegrationPattern, QueryLanguage, StateMachine, Succeed, TaskInput, Timeout,
} from 'aws-cdk-lib/aws-stepfunctions';
import { SnsPublish } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { DEFAULT_MAC_WAIT, DEFAULT_PROMOTE_AFTER, promoteAfterSeconds } from './config.ts';
import type { Config, ControlConfig, EnvName, PipelineConfig } from './config.ts';

/** The pipeline's CodeBuild role. Each environment's release role trusts it by this name. */
export const PIPELINE_ROLE_NAME = 'multiscale-pipeline';
/** The deploy steps' role: the only one that may use CDK's bootstrap roles in staging and prod. */
export const DEPLOYER_ROLE_NAME = 'multiscale-pipeline-deployer';
/** The synthesis step's role, which runs none of the web app's packages: it may only read the config folder's files. */
export const SYNTH_ROLE_NAME = 'multiscale-pipeline-synth';
/** The signing step's role: the only one that may read the release keys. */
export const SIGNER_ROLE_NAME = 'multiscale-pipeline-signer';
/** The KMS key the release keys' SecureStrings are encrypted with. scripts/pipeline.sh config uploads them with it. */
export const SIGNING_KEY_ALIAS = 'alias/multiscale-release-signing';
/** In each environment's account: what the pipeline's builds and suites sign in as, which writes nothing (MultiscaleStack). */
export const RELEASE_ROLE_NAME = 'multiscale-release';
/** The publishing step's role, which runs no npm package: the only one that may assume the publish role. */
export const PUBLISHER_ROLE_NAME = 'multiscale-pipeline-publisher';
/** In each environment's account: what the publishing step signs in as, the only role that may write the release bucket. */
export const PUBLISH_ROLE_NAME = 'multiscale-publish';
export const PIPELINE_NAME = 'Multiscale';
/** SSM parameters in the control account, under this path, that scripts/pipeline.sh reads and writes. */
export const PIPELINE_PARAMETERS = '/multiscale/pipeline';
/** What GitHub Actions' Mac release signs in as to upload to the inbox, and nothing else (.github/workflows/mac-release.yml). */
export const MAC_INBOX_ROLE_NAME = 'multiscale-mac-inbox';
/** The GitHub environment the workflow's signing job runs in, which alone may assume that role. */
export const MAC_RELEASE_ENVIRONMENT = 'release';
/**
 * The table scripts/staging-lease.sh takes its lease in, so the runs that sign in as staging's shared test users take
 * turns: the release's staging step, the nightly builds, and the iPhone against staging (ios-staging.yml).
 */
export const LEASE_TABLE_NAME = 'multiscale-pipeline-leases';
/**
 * Playwright's own image, at the version of @playwright/test the frontend installs, pinned by digest: the one CI's browser
 * jobs run in (docs/testing.md, "Playwright's image", which says how to bump it). It holds the browsers and their system
 * libraries, so the steps that drive browsers install nothing from Ubuntu's package mirrors.
 */
export const PLAYWRIGHT_IMAGE = 'mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const GITHUB_OIDC = 'token.actions.githubusercontent.com';

export interface PipelineStackProps {
  control: ControlConfig & { pipeline: PipelineConfig };
  environments: Record<EnvName, Config>;
}

export class PipelineStack extends Stack {
  constructor(scope: Construct, id: string, { control, environments }: PipelineStackProps) {
    super(scope, id, { env: { account: control.aws.account, region: control.aws.region } });
    const { repository, branch, email, mac } = control.pipeline;
    const [owner, repo] = repository.split('/') as [string, string];
    for (const [name, env] of Object.entries(environments)) {
      // One region keeps the pipeline free of cross-region replication buckets.
      if (env.aws.region !== control.aws.region) throw new Error(`The pipeline needs ${name} in ${control.aws.region}, control.yaml's region`);
    }

    // Pending until someone authorises it once in the console: docs/releasing.md.
    const connection = new CfnConnection(this, 'GitHub', { connectionName: 'multiscale-github', providerType: 'GitHub' });

    // Each release's notice before prod, failed runs and failed nightly runs.
    const topic = new Topic(this, 'ReleaseTopic');
    topic.addSubscription(new EmailSubscription(email));

    // What each step signs in as. The build, the suites and the Mac check read and test as each environment's release
    // role, which writes nothing. They install and run the app's npm dependencies, so they never hold CDK's bootstrap
    // roles, through which CloudFormation may do anything in an account, nor the publish role, which writes what the hosts
    // serve: a dependency that read this role's credentials would have them.
    const role = new Role(this, 'BuildRole', { roleName: PIPELINE_ROLE_NAME, assumedBy: new ServicePrincipal('codebuild.amazonaws.com') });
    role.addToPolicy(new PolicyStatement({
      actions: ['sts:AssumeRole'],
      resources: Object.values(environments).map(({ aws }) => `arn:${this.partition}:iam::${aws.account}:role/${RELEASE_ROLE_NAME}`),
    }));
    // Only the two deploy steps use CDK's bootstrap roles in staging and prod, which trust this account once they are
    // bootstrapped with --trust. They run the CDK command line on the Synth step's assemblies, and nothing of the app's.
    // Deploying an assembly and publishing its assets take the deploy and file-publishing roles. Not the lookup role,
    // which may read the whole account: the CDK command line reads with the deploy role when it can't take it.
    const deployerRole = new Role(this, 'DeployerRole', { roleName: DEPLOYER_ROLE_NAME, assumedBy: new ServicePrincipal('codebuild.amazonaws.com') });
    deployerRole.addToPolicy(new PolicyStatement({
      actions: ['sts:AssumeRole'],
      resources: Object.values(environments).flatMap(({ aws }) =>
        ['deploy', 'file-publishing'].map((kind) => `arn:${this.partition}:iam::${aws.account}:role/cdk-hnb659fds-${kind}-role-${aws.account}-${aws.region}`)),
    }));
    const parameter = (name: string) => this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `${PIPELINE_PARAMETERS.slice(1)}/${name}` });
    // Synthesis: the Lambdas' binaries and both stacks' templates, in a container of its own, beside the web build, with
    // the infrastructure's packages and Go's modules only. It signs in nowhere and reads only the config folder's files.
    const synthRole = new Role(this, 'SynthRole', { roleName: SYNTH_ROLE_NAME, assumedBy: new ServicePrincipal('codebuild.amazonaws.com') });
    synthRole.addToPolicy(new PolicyStatement({ actions: ['ssm:GetParameter'], resources: [parameter('config/*')] }));
    // The config folder's files with the keys' public halves, the pause switch, and the commits each nightly build had.
    // Never the keys themselves, under signing/.
    const commits = [parameter('nightly'), parameter('nightly-retention')];
    role.addToPolicy(new PolicyStatement({ actions: ['ssm:GetParameter'], resources: [parameter('config/*'), parameter('paused'), ...commits] }));
    role.addToPolicy(new PolicyStatement({ actions: ['ssm:PutParameter'], resources: commits }));
    // One item, the lease on staging's test users, which lapses by itself: nothing in it outlives a run.
    const leases = new Table(this, 'Leases', {
      tableName: LEASE_TABLE_NAME,
      partitionKey: { name: 'name', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expires',
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const leaseActions = ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'];
    role.addToPolicy(new PolicyStatement({ actions: leaseActions, resources: [leases.tableArn] }));
    // Publishing: the only step that writes what the hosts serve, as each environment's publish role. It installs nothing
    // and runs nothing from the repo but scripts/pipeline.sh, from this commit's checkout, on the image's own Node and AWS
    // CLI, over artifacts it checks against the hashes the steps that made them recorded (below). It records the commit
    // prod released, and reads the nightly builds' commit to skip the round trip when main hasn't moved.
    const publisherRole = new Role(this, 'PublisherRole', { roleName: PUBLISHER_ROLE_NAME, assumedBy: new ServicePrincipal('codebuild.amazonaws.com') });
    publisherRole.addToPolicy(new PolicyStatement({
      actions: ['sts:AssumeRole'],
      resources: Object.values(environments).map(({ aws }) => `arn:${this.partition}:iam::${aws.account}:role/${PUBLISH_ROLE_NAME}`),
    }));
    publisherRole.addToPolicy(new PolicyStatement({ actions: ['ssm:GetParameter'], resources: [parameter('nightly')] }));
    publisherRole.addToPolicy(new PolicyStatement({ actions: ['ssm:PutParameter'], resources: [parameter('released')] }));
    // A run that the pause switch holds back stops itself.
    role.addToPolicy(new PolicyStatement({
      actions: ['codepipeline:StopPipelineExecution'],
      resources: [this.formatArn({ service: 'codepipeline', resource: PIPELINE_NAME })],
    }));

    const logGroup = new LogGroup(this, 'Logs', { retention: RetentionDays.ONE_MONTH });
    const source = new Artifact('Source');
    const assemblies = new Artifact('Assemblies');
    const built = new Artifact('Built');
    const signedStaging = new Artifact('SignedStaging');
    const signedProd = new Artifact('SignedProd');
    const environment = { buildImage: LinuxBuildImage.STANDARD_7_0, computeType: ComputeType.MEDIUM };
    // CodeBuild names an image by its tag or its digest, not both, so by the digest. scripts/pipeline.sh install adds Go
    // and the AWS CLI, which the image lacks.
    const browserEnvironment = { ...environment, buildImage: LinuxBuildImage.fromDockerRegistry(PLAYWRIGHT_IMAGE.replace(/:[^:@/]+@/, '@')) };
    const install = ['scripts/pipeline.sh install'];

    // What GitHub Actions hands the pipeline, and all GitHub may do in AWS: Mac apps it built, signed and notarized, which
    // the MacApp step checks (below), and the TestFlight review's record of the newest iPhone app testers can install,
    // which the releases read. Created with the Mac release.
    const inbox = mac ? new Bucket(this, 'MacInbox', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Each build is checked within hours of its upload. Prod's run reads it up to 6 days later, at most. The TestFlight
      // review writes its record again every hour.
      lifecycleRules: [{ expiration: Duration.days(30) }],
    }) : undefined;

    // Each step's work is scripts/pipeline.sh $STEP, so the steps are read and reviewed in one file. A step hands values
    // to later ones as CodePipeline variables: it writes them to exported.env, which the build reads back for CodeBuild.
    const exportsRead = '[ ! -f exported.env ] || . ./exported.env';
    const project = (projectId: string, artifacts?: object, environmentVariables?: Record<string, BuildEnvironmentVariable>, projectRole = role, projectEnvironment = environment, exported: string[] = []) => new PipelineProject(this, projectId, {
      role: projectRole,
      environment: projectEnvironment,
      environmentVariables,
      timeout: Duration.hours(2),
      logging: { cloudWatch: { logGroup } },
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        env: { shell: 'bash', variables: { GOTOOLCHAIN: 'auto' }, ...(exported.length > 0 ? { 'exported-variables': exported } : {}) },
        phases: { install: { commands: install }, build: { commands: ['scripts/pipeline.sh "$STEP"', ...(exported.length > 0 ? [exportsRead] : [])] } },
        ...(artifacts ? { artifacts } : {}),
      }),
    });
    // The assemblies hold copies of the Lambdas' binaries, so staging and prod deploy the same files. The step records
    // their hash, which the deploy steps check their copy against: every step with the build role may write the
    // pipeline's artifacts, and CodePipeline keeps a step's variables where no later step can change them.
    const synthesizer = project('Synth', { files: ['infrastructure/cdk.out/**/*'] }, undefined, synthRole, environment, ['CDK_OUT_SHA256']);
    // web/ holds each environment's web build, and mac/ each environment's main process, to check a Mac app GitHub
    // Actions built against. It records each web build's hash, which publishing checks its copy against.
    const builder = project('Build', { files: ['web/**/*', 'mac/**/*'] }, undefined, role, environment, ['STAGING_WEB_SHA256', 'PROD_WEB_SHA256']);
    // The releases switch the iPhone feed to a build with new native code once the TestFlight review's record in the
    // inbox says testers can install an iPhone app with it (scripts/pipeline.sh, publish). They run the suites, browsers
    // and all, so in Playwright's image.
    const releaser = project('Release', undefined, inbox && { MAC_INBOX_BUCKET: { value: inbox.bucketName } }, role, browserEnvironment);
    // The suites against what a release just published. They pass or fail, and the step itself succeeds either way, with
    // PASSED, so that the step after it, which may publish, switches back what failed: even when their install failed.
    const checker = new PipelineProject(this, 'Check', {
      role,
      environment: browserEnvironment,
      timeout: Duration.hours(2),
      logging: { cloudWatch: { logGroup } },
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        env: { shell: 'bash', variables: { GOTOOLCHAIN: 'auto' }, 'exported-variables': ['PASSED'] },
        phases: {
          install: { 'on-failure': 'CONTINUE', commands: install },
          build: { commands: ['if scripts/pipeline.sh "$STEP"; then export PASSED=yes; else export PASSED=no; fi'] },
        },
      }),
    });
    // Each environment's account, region and profile, which publishing can't read from the config folder's YAML without
    // the infrastructure's packages.
    const targets = Object.entries(environments).map(([name, { aws }]) => `${name}:${aws.account}:${aws.region}:${aws.profile}`).join(' ');
    const publishEnvironment = {
      RELEASE_ROLE: { value: PUBLISH_ROLE_NAME },
      TARGETS: { value: targets },
      ...(inbox ? { MAC_INBOX_BUCKET: { value: inbox.bucketName } } : {}),
    };
    // Mostly copies inside a bucket, so the smallest, on the image's own Node and AWS CLI, with no install phase.
    const publisher = new PipelineProject(this, 'Publish', {
      role: publisherRole,
      environment: { ...environment, computeType: ComputeType.SMALL },
      environmentVariables: publishEnvironment,
      timeout: Duration.hours(1),
      logging: { cloudWatch: { logGroup } },
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        env: { shell: 'bash', 'exported-variables': ['VERSION', 'SURFACES'] },
        phases: { build: { commands: ['scripts/pipeline.sh "$STEP"', exportsRead] } },
      }),
    });
    // Staging's deploy and prod's assets. With no output, it may only read the pipeline's artifacts.
    const deployer = project('Deploy', undefined, undefined, deployerRole);

    // Signing. Only this step reads a release key: its own project and role, which may read the keys and nothing else
    // but its artifacts. It installs nothing and runs nothing from the repo but the signing script, on the image's own
    // Node 26, as CI has it, over the web build in the tested Build output. The script comes from this commit's
    // checkout, not from the Build output, which the build's npm dependencies could rewrite. CodeBuild hands it the key
    // from SSM in RELEASE_KEY. CloudTrail records each read. Where the pipeline checks Mac apps, it signs the MacApp
    // step's record of the app that runs the build into the manifest too, so the Mac can trust the app it names. It
    // records its output's hash, which publishing checks its copy against, with scripts/pipeline.sh from the checkout too.
    const signingKey = new Key(this, 'SigningKey', {
      alias: SIGNING_KEY_ALIAS,
      description: "Encrypts the release keys' SecureStrings, which only the pipeline's signing step may read",
      enableKeyRotation: true,
    });
    const signerRole = new Role(this, 'SignerRole', { roleName: SIGNER_ROLE_NAME, assumedBy: new ServicePrincipal('codebuild.amazonaws.com') });
    const keyParameter = (envName: EnvName) => `${PIPELINE_PARAMETERS}/signing/${envName}.release-key.pem`;
    signerRole.addToPolicy(new PolicyStatement({
      actions: ['ssm:GetParameter', 'ssm:GetParameters'],
      resources: (['staging', 'prod'] as const).map((envName) => parameter(`signing/${envName}.release-key.pem`)),
    }));
    signingKey.grantDecrypt(signerRole);
    const signer = new PipelineProject(this, 'Sign', {
      role: signerRole,
      environment: { buildImage: LinuxBuildImage.STANDARD_7_0, computeType: ComputeType.SMALL },
      timeout: Duration.minutes(15),
      logging: { cloudWatch: { logGroup } },
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        env: { 'exported-variables': ['SIGNED_SHA256'] },
        phases: {
          install: { 'runtime-versions': { nodejs: 26 } },
          build: {
            commands: [
              'node frontend/scripts/sign-release.mjs "$CODEBUILD_SRC_DIR_Built/web/$ENV_NAME" signed "$CODEBUILD_SRC_DIR_MacApps/app-record/$ENV_NAME.json"',
              'export SIGNED_SHA256="$(scripts/pipeline.sh tree-hash signed)"',
            ],
          },
        },
        artifacts: { 'base-directory': 'signed', files: ['**/*'] },
      }),
    });
    const sign = (envName: EnvName, signed: Artifact, runOrder: number) => new CodeBuildAction({
      actionName: 'Sign',
      variablesNamespace: envName === 'staging' ? 'SignStaging' : 'SignProd',
      project: signer,
      input: source,
      extraInputs: [built, ...macApps],
      outputs: [signed],
      runOrder,
      environmentVariables: {
        ENV_NAME: { value: envName },
        RELEASE_KEY: { type: BuildEnvironmentVariableType.PARAMETER_STORE, value: keyParameter(envName) },
      },
    });

    // A run started by hand sets these: scripts/pipeline.sh run.
    const canary = new Variable({ variableName: 'CANARY', defaultValue: 'on', description: "skip sends prod's new backend all traffic at once" });
    const alarms = new Variable({ variableName: 'ALARMS', defaultValue: 'on', description: 'off ships a release while a release alarm fires, with the alarms off for it' });
    const run = new Variable({ variableName: 'RUN', defaultValue: 'auto', description: 'hand when started by hand, which the pause switch lets through' });

    const sourceAction = new CodeStarConnectionsSourceAction({
      actionName: 'GitHub',
      owner,
      repo,
      branch,
      connectionArn: connection.attrConnectionArn,
      output: source,
      // A clone rather than a zip: builds read the commit from git, and the cross-version suite builds an older one.
      codeBuildCloneOutput: true,
      // Not 'Source': CodePipeline refuses a namespace named like an artifact.
      variablesNamespace: 'GitHub',
    });
    const step = (actionName: string, name: string, runOrder = 1, outputs: Artifact[] = [], more: Artifact[] = [], stepProject?: Project, variables: Record<string, string> = {}, variablesNamespace?: string, inputs = [built, ...more]) => new CodeBuildAction({
      actionName,
      project: stepProject ?? (outputs.length > 0 ? builder : releaser),
      input: source,
      extraInputs: inputs,
      outputs,
      runOrder,
      variablesNamespace,
      environmentVariables: {
        STEP: { value: name },
        CANARY: { value: canary.reference() },
        ALARMS: { value: alarms.reference() },
        RUN: { value: run.reference() },
        EXECUTION_ID: { value: GlobalVariables.executionId },
        COMMIT: { value: sourceAction.variables.commitId },
        ...Object.fromEntries(Object.entries(variables).map(([key, value]) => [key, { value }])),
      },
    });
    const synth = step('Synth', 'synth', 1, [assemblies], [], synthesizer, {}, 'SynthStep', []);
    // The deploy steps read only the Synth step's assemblies, which they check against its record first.
    const deploy = (actionName: string, name: string) => step(actionName, name, 1, [], [], deployer, { CDK_OUT_SHA256: synth.variable('CDK_OUT_SHA256') }, undefined, [assemblies]);

    // "Promote now", the email's link: a page whose button sends the run's task token back, which ends its window at
    // once. Anyone with the link may open it; the token is what promotes, and only its own run.
    const promoteNowLogs = new LogGroup(this, 'PromoteNowLogs', { retention: RetentionDays.ONE_MONTH });
    const promoteNowRole = new Role(this, 'PromoteNowRole', { assumedBy: new ServicePrincipal('lambda.amazonaws.com') });
    promoteNowLogs.grantWrite(promoteNowRole);
    const promoteNow = new LambdaFunction(this, 'PromoteNow', {
      runtime: Runtime.NODEJS_26_X,
      architecture: Architecture.ARM_64,
      code: Code.fromAsset(join(import.meta.dirname, '../promote-now')),
      handler: 'index.handler',
      role: promoteNowRole,
      logGroup: promoteNowLogs,
      timeout: Duration.seconds(10),
    });
    const promoteNowUrl = promoteNow.addFunctionUrl({ authType: FunctionUrlAuthType.NONE });

    // The window before prod, on Step Functions, whose wait costs nothing: a standard workflow pays per state, and a run
    // passes three at most. It emails the time the run goes to prod, counted from its own start, with the link, and
    // waits for the link's token until then. A timeout of 0 isn't allowed, so no window only emails.
    const notice = (link: string) => TaskInput.fromText(`{% $states.input.commit & ' passed staging. It goes to prod at ' & $fromMillis($toMillis($states.context.Execution.StartTime) + $states.input.seconds * 1000, '[Y0001]-[M01]-[D01] [H01]:[m01] UTC') & ' unless you stop it: make pipeline-stop, or Stop execution on the run in CodePipeline. Canary: ' & $states.input.canary & '. Release alarms: ' & $states.input.alarms & '.'${link} %}`);
    const subject = 'A release is on its way to prod';
    const notifyAndWait = SnsPublish.jsonata(this, 'NotifyAndWait', {
      topic,
      subject,
      message: notice(` & ' To send it to prod now: ${promoteNowUrl.url}?token=' & $encodeUrlComponent($states.context.Task.Token)`),
      integrationPattern: IntegrationPattern.WAIT_FOR_TASK_TOKEN,
      taskTimeout: Timeout.jsonata('{% $states.input.seconds %}'),
      outputs: '{% $states.input %}',
    }).addCatch(Succeed.jsonata(this, 'WindowEnded'), { errors: [Errors.TIMEOUT], outputs: '{% $states.input %}' });
    const notify = SnsPublish.jsonata(this, 'Notify', { topic, subject, message: notice(''), outputs: '{% $states.input %}' });
    const promotion = new StateMachine(this, 'Promotion', {
      definitionBody: DefinitionBody.fromChainable(Choice.jsonata(this, 'HasWindow')
        .when(Condition.jsonata('{% $states.input.seconds > 0 %}'), notifyAndWait)
        .otherwise(notify)),
      queryLanguage: QueryLanguage.JSONATA,
      timeout: Duration.days(7),
    });
    // The link's function may answer only this state machine, and only to promote. A policy of its own, not the role's
    // default one, which the function waits on: the state machine already waits on the function, for its address.
    new Policy(this, 'PromoteNowPolicy', {
      roles: [promoteNowRole],
      statements: [new PolicyStatement({ actions: ['states:SendTaskSuccess'], resources: [promotion.stateMachineArn] })],
    });

    // Mac apps from GitHub Actions. For a commit that needs a new Mac app, the workflow builds, signs and notarizes it,
    // and uploads it to the inbox. The MacApp step checks it on Linux (scripts/pipeline.sh mac) and hands what passed to
    // the releases, which publish the disk image before the feed.
    const macApps: Artifact[] = [];
    let macProject: Project | undefined;
    if (mac && inbox) {
      // An account has at most one provider for GitHub's tokens. control.yaml says when it has one already.
      const providerArn = mac.githubOidcProvider === 'existing'
        ? this.formatArn({ service: 'iam', region: '', resource: 'oidc-provider', resourceName: GITHUB_OIDC })
        : new OidcProviderNative(this, 'GitHubOidc', { url: `https://${GITHUB_OIDC}`, clientIds: ['sts.amazonaws.com'] }).oidcProviderArn;
      // Only a job in this repository's release environment, which runs only from main.
      const inboxRole = new Role(this, 'MacInboxRole', {
        roleName: MAC_INBOX_ROLE_NAME,
        description: "GitHub Actions' release environment: upload to the release pipeline's inbox, and take the lease on staging's test users",
        maxSessionDuration: Duration.hours(1),
        assumedBy: new WebIdentityPrincipal(providerArn, {
          StringEquals: { [`${GITHUB_OIDC}:aud`]: 'sts.amazonaws.com', [`${GITHUB_OIDC}:sub`]: mac.githubSubject ?? `repo:${repository}:environment:${MAC_RELEASE_ENVIRONMENT}` },
        }),
      });
      inboxRole.addToPolicy(new PolicyStatement({ actions: ['s3:PutObject'], resources: [inbox.arnForObjects('inbox/*')] }));
      // The iPhone against staging signs in as staging's test user, in turn with the pipeline's runs.
      inboxRole.addToPolicy(new PolicyStatement({ actions: leaseActions, resources: [leases.tableArn] }));
      // The pipeline only reads the inbox: the MacApp step its apps, and publishing the TestFlight review's record and
      // the staging update check's passes.
      for (const reader of [role, publisherRole]) {
        reader.addToPolicy(new PolicyStatement({ actions: ['s3:GetObject'], resources: [inbox.arnForObjects('inbox/*')] }));
        reader.addToPolicy(new PolicyStatement({ actions: ['s3:ListBucket'], resources: [inbox.bucketArn], conditions: { StringLike: { 's3:prefix': 'inbox/*' } } }));
      }
      const wait = promoteAfterSeconds(mac.waitFor ?? DEFAULT_MAC_WAIT)!;
      macProject = new PipelineProject(this, 'MacApp', {
        role,
        // Mostly waiting, so the smallest.
        environment: { ...environment, computeType: ComputeType.SMALL },
        timeout: Duration.seconds(Math.min(wait + 3600, 8 * 3600)),
        logging: { cloudWatch: { logGroup } },
        environmentVariables: {
          MAC_INBOX_BUCKET: { value: inbox.bucketName },
          MAC_TEAM_ID: { value: mac.teamId },
          MAC_WAIT_SECONDS: { value: String(wait) },
        },
        // It records its output's hash, which publishing checks its copy against.
        buildSpec: BuildSpec.fromObject({
          version: '0.2',
          env: { shell: 'bash', 'exported-variables': ['MAC_SHA256'] },
          phases: { install: { commands: install }, build: { commands: ['scripts/pipeline.sh "$STEP"', exportsRead] } },
          artifacts: { 'base-directory': 'mac-checked', files: ['**/*'] },
        }),
      });
      macApps.push(new Artifact('MacApps'));
      new CfnOutput(this, 'MacInboxBucket', { value: inbox.bucketName, description: 'AWS_INBOX_BUCKET for the release environment' });
      new CfnOutput(this, 'MacInboxRoleArn', { value: inboxRole.roleArn, description: 'AWS_INBOX_ROLE_ARN for the release environment' });
    }

    const prod = environments.prod.aws;
    const prodRole = (kind: string) => Role.fromRoleArn(this, `Prod${kind}Role`, `arn:${this.partition}:iam::${prod.account}:role/cdk-hnb659fds-${kind}-role-${prod.account}-${prod.region}`, { mutable: false });
    const deployRole = prodRole('deploy');
    const changeSet = { stackName: 'Multiscale-prod', changeSetName: 'release' };

    const build = step('Build', 'build', 1, [built], [], undefined, {}, 'BuildStep', []);
    const macApp = macProject ? step('MacApp', 'mac', 1, macApps, [], macProject, {}, 'MacAppStep') : undefined;
    const signStaging = sign('staging', signedStaging, 2);
    const signProd = sign('prod', signedProd, 5);
    // A release in three steps: publishing, which runs no npm package, uploads the version and switches each surface that
    // can take it; the suites check what it published; and publishing again either keeps it or switches back what it
    // switched, when they failed. Publishing first checks each artifact against the hash the step that made it recorded,
    // since every step with the build role may write the pipeline's artifacts.
    const release = (envName: EnvName, signed: Artifact, signAction: CodeBuildAction, runOrder: number) => {
      const named = envName === 'staging' ? 'Staging' : 'Prod';
      const publish = step('Publish', `publish-${envName}`, runOrder, [], [signed, ...macApps], publisher, {
        WEB_SHA256: build.variable(`${envName.toUpperCase()}_WEB_SHA256`),
        SIGNED_SHA256: signAction.variable('SIGNED_SHA256'),
        ...(macApp ? { MAC_SHA256: macApp.variable('MAC_SHA256') } : {}),
      }, `Publish${named}`);
      const published = { VERSION: publish.variable('VERSION'), SURFACES: publish.variable('SURFACES') };
      const check = step('Check', `check-${envName}`, runOrder + 1, [], [], checker, published, `Check${named}`);
      return [publish, check, step('Confirm', `confirm-${envName}`, runOrder + 2, [], [], publisher, { ...published, PASSED: check.variable('PASSED') })];
    };

    new Pipeline(this, 'Pipeline', {
      pipelineName: PIPELINE_NAME,
      pipelineType: PipelineType.V2,
      // Prod's CloudFormation actions run in prod's account and read the template from here.
      crossAccountKeys: true,
      variables: [canary, alarms, run],
      stages: [
        { stageName: 'Source', actions: [sourceAction] },
        // Side by side: the templates and the Lambdas apart from the web app's packages, which only the web build installs.
        { stageName: 'Build', actions: [synth, build] },
        {
          stageName: 'Staging',
          actions: [
            deploy('Deploy', 'deploy-staging'),
            // Beside staging's deploy, since it may wait a while for GitHub Actions' build. A failed check stops the run.
            ...(macApp ? [macApp] : []),
            signStaging,
            // Beside signing: this commit's web app suite against the web app staging still serves, as prod's Test step
            // does. Then staging's release, and its suites against it.
            step('Test', 'test-staging', 2),
            ...release('staging', signedStaging, signStaging, 3),
          ],
        },
        {
          // No approval: staging's pass is emailed, and the run goes to prod when the window ends, or sooner from the
          // email's link, unless the owner stops it (make pipeline-stop). Prod's canary and its alarms still guard it.
          stageName: 'Promote',
          actions: [new StepFunctionInvokeAction({
            actionName: 'Wait',
            stateMachine: promotion,
            stateMachineInput: StateMachineInput.literal({
              commit: sourceAction.variables.commitId,
              seconds: promoteAfterSeconds(control.pipeline.promoteAfter ?? DEFAULT_PROMOTE_AFTER),
              canary: canary.reference(),
              alarms: alarms.reference(),
            }),
          })],
        },
        {
          stageName: 'Prod',
          actions: [
            deploy('PublishAssets', 'prod-assets'),
            new CloudFormationCreateReplaceChangeSetAction({
              actionName: 'Prepare',
              ...changeSet,
              templatePath: assemblies.atPath('infrastructure/cdk.out/prod/Multiscale-prod.template.json'),
              adminPermissions: false,
              // Prod's stack names IAM roles, such as multiscale-release.
              cfnCapabilities: [CfnCapabilities.NAMED_IAM],
              role: deployRole,
              deploymentRole: prodRole('cfn-exec'),
              runOrder: 2,
            }),
            // CloudFormation waits out the canary here, prod's stack.canaryMinutes.
            new CloudFormationExecuteChangeSetAction({ actionName: 'Deploy', ...changeSet, role: deployRole, runOrder: 3 }),
            step('Test', 'test-prod', 4),
            // Only once prod's suites pass.
            signProd,
            // Publishes the web app and its signed feed, then checks them.
            ...release('prod', signedProd, signProd, 6),
          ],
        },
      ],
    });

    // Every night, staging's slow suites, which never hold up a release: the full deployed suite with the history-scale
    // test, and an hour later the retention suite in a build of its own. Retention alone takes about 35 minutes, and
    // the control account allows a build only 45, so run after the rest in one build it was cut off every night and
    // took the rest's result with it. An hour before them, each of staging's surfaces back one version and forward
    // again, in a build of its own as publishing, which installs nothing. Each is skipped when main hasn't moved since
    // the suites last passed.
    const nightlyBuild = (id: string, step: string, hour: string, description: string, image = environment, publishing = false) => {
      const project = new Project(this, id, {
        role: publishing ? publisherRole : role,
        // Half the price of a release's builds: nothing waits on it.
        environment: { ...image, computeType: ComputeType.SMALL },
        timeout: Duration.hours(3),
        logging: { cloudWatch: { logGroup } },
        environmentVariables: { STEP: { value: step }, REPOSITORY: { value: repository }, BRANCH: { value: branch }, ...(publishing ? publishEnvironment : {}) },
        buildSpec: BuildSpec.fromObject({
          version: '0.2',
          env: { shell: 'bash', variables: { GOTOOLCHAIN: 'auto' } },
          phases: {
            // The repo is public, so it clones without a credential. One shell runs every phase, so the build starts in
            // the clone install moved to.
            install: { commands: ['git clone --branch "$BRANCH" "https://github.com/$REPOSITORY.git" repo', publishing ? 'cd repo' : 'cd repo && scripts/pipeline.sh install'] },
            build: { commands: [`scripts/pipeline.sh ${step}`] },
          },
        }),
      });
      new Schedule(this, `${id}Schedule`, {
        schedule: ScheduleExpression.cron({ minute: '0', hour }),
        description: `${description}, at ${hour}:00 UTC`,
        target: new CodeBuildStartBuild(project),
      });
      return project;
    };
    const roundTrip = nightlyBuild('NightlyRoundTrip', 'nightly-round-trip', '9', "Staging's surfaces back one version and forward again", environment, true);
    const nightly = nightlyBuild('Nightly', 'nightly', '10', "Staging's slow suites", browserEnvironment);
    // An hour later, once the suites above are done with staging's test user; if they aren't, it waits for their lease
    // (scripts/staging-lease.sh). It drives no browser.
    const retention = nightlyBuild('NightlyRetention', 'nightly-retention', '11', "Staging's retention suite");

    // Each automatic retry of an outside call logs a line starting "Retrying:" (scripts/retry.sh), counted here, so a
    // call that keeps needing them shows and gets fixed rather than hidden.
    logGroup.addMetricFilter('Retries', { filterPattern: FilterPattern.literal('"Retrying:"'), metricNamespace: 'Multiscale/Pipeline', metricName: 'Retries', metricValue: '1' });

    new Rule(this, 'PipelineFailed', {
      eventPattern: { source: ['aws.codepipeline'], detailType: ['CodePipeline Pipeline Execution State Change'], detail: { pipeline: [PIPELINE_NAME], state: ['FAILED'] } },
      targets: [new SnsTopic(topic, { message: RuleTargetInput.fromText(`The release pipeline failed, run ${EventField.fromPath('$.detail.execution-id')}. See CodePipeline in the control account.`) })],
    });
    new Rule(this, 'NightlyFailed', {
      eventPattern: { source: ['aws.codebuild'], detailType: ['CodeBuild Build State Change'], detail: { 'project-name': [roundTrip.projectName, nightly.projectName, retention.projectName], 'build-status': ['FAILED'] } },
      targets: [new SnsTopic(topic, { message: RuleTargetInput.fromText(`Staging's nightly suites failed, build ${EventField.fromPath('$.detail.build-id')}. Its log is in CodeBuild in the control account.`) })],
    });
  }
}
