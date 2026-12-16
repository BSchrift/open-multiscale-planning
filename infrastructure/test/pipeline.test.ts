import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { LEASE_TABLE_NAME, MAC_INBOX_ROLE_NAME, MAC_RELEASE_ENVIRONMENT, PipelineStack, PLAYWRIGHT_IMAGE } from '../lib/pipeline-stack.ts';
import type { Config, ControlConfig, PipelineConfig } from '../lib/config.ts';

const env = (account: string, name: string): Config => ({
  aws: { account, region: 'us-east-2', profile: `ms-${name}` },
  alarmEmail: 'alarms@example.net',
  auth: { cognitoDomainPrefix: `multiscale-${name}`, signInCallbackUrls: ['multiscale://auth/callback'] },
});
const control: ControlConfig & { pipeline: PipelineConfig } = {
  aws: { account: '333333333333', region: 'us-east-2', profile: 'ms-control' },
  pipeline: { repository: 'someone/open-multiscale-planning', branch: 'main', email: 'releases@example.net' },
};
const environments = { staging: env('111111111111', 'staging'), prod: env('222222222222', 'prod') };

const t = Template.fromStack(new PipelineStack(new App(), 'Multiscale-pipeline', { control, environments }));
const all = t.toJSON().Resources as Record<string, { Type: string; Properties: any }>;
const ofType = (type: string) => Object.entries(all).filter(([, r]) => r.Type === type);
const [[, pipeline]] = ofType('AWS::CodePipeline::Pipeline');
const stages = pipeline.Properties.Stages as { Name: string; Actions: any[] }[];
const actions = (stage: string) => stages.find((s) => s.Name === stage)!.Actions.sort((a, b) => a.RunOrder - b.RunOrder);
const roleArn = (account: string, name: string) => ({ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, `:iam::${account}:role/${name}`]] });
const bootstrapRole = (account: string, kind: string) => roleArn(account, `cdk-hnb659fds-${kind}-role-${account}-us-east-2`);
const envOf = (action: any) => JSON.parse(action.Configuration.EnvironmentVariables) as { name: string; value: string; type: string }[];
const step = (action: any) => envOf(action).find((v) => v.name === 'STEP')?.value ?? action.Name;
const projectOf = (action: any) => all[action.Configuration.ProjectName.Ref]!;
const policiesOf = (roleId: string) => ofType('AWS::IAM::Policy')
  .filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === roleId))
  .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as any[]);
const roleNamed = (name: string) => ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === name)![0];

describe('the release pipeline', () => {
  it('is a V2 pipeline named Multiscale, in the control account', () => {
    assert.equal(pipeline.Properties.PipelineType, 'V2');
    assert.equal(pipeline.Properties.Name, 'Multiscale');
    assert.deepEqual(stages.map((s) => s.Name), ['Source', 'Build', 'Staging', 'Promote', 'Prod']);
  });

  it("starts from the configured branch, through a GitHub connection, as a clone the builds can read git from", () => {
    const [source] = actions('Source');
    assert.equal(source.ActionTypeId.Provider, 'CodeStarSourceConnection');
    assert.equal(source.Configuration.FullRepositoryId, 'someone/open-multiscale-planning');
    assert.equal(source.Configuration.BranchName, 'main');
    assert.equal(source.Configuration.OutputArtifactFormat, 'CODEBUILD_CLONE_REF');
    t.hasResourceProperties('AWS::CodeStarConnections::Connection', { ProviderType: 'GitHub' });
  });

  it('names no variable namespace after an artifact, which CodePipeline refuses on create', () => {
    const all = stages.flatMap((s) => s.Actions);
    const artifacts = new Set(all.flatMap((a: any) => (a.OutputArtifacts ?? []).map((o: any) => o.Name)));
    const namespaces = all.map((a: any) => a.Namespace).filter(Boolean);
    assert.ok(namespaces.length > 0);
    for (const namespace of namespaces) assert.ok(!artifacts.has(namespace), `namespace ${namespace} is also an artifact`);
  });

  it('builds once, then deploys and tests staging, waits out the window, and promotes the same build to prod', () => {
    assert.deepEqual(actions('Build').map(step), ['synth', 'build']);
    assert.deepEqual(actions('Staging').map(step), ['deploy-staging', 'Sign', 'test-staging', 'publish-staging', 'check-staging', 'confirm-staging']);
    // No person needs to approve: a state machine emails and waits, and the owner may stop the run in that time.
    assert.ok(!stages.some((s) => s.Actions.some((a) => a.ActionTypeId.Category === 'Approval')));
    const [wait] = actions('Promote');
    assert.equal(wait.ActionTypeId.Provider, 'StepFunctions');
    const prod = actions('Prod');
    assert.deepEqual(prod.map((a) => a.Name), ['PublishAssets', 'Prepare', 'Deploy', 'Test', 'Sign', 'Publish', 'Check', 'Confirm']);
    assert.deepEqual([prod[0], prod[3], prod[5], prod[6], prod[7]].map(step), ['prod-assets', 'test-prod', 'publish-prod', 'check-prod', 'confirm-prod']);
    // The deploy steps read only the Synth step's assemblies, every other step after the build its output, and each
    // release's publishing what its signing step signed.
    const [deployStaging, , testStaging, publishStaging] = actions('Staging');
    for (const action of [deployStaging, prod[0]]) assert.deepEqual(action.InputArtifacts.map((a: any) => a.Name), ['Source', 'Assemblies']);
    for (const action of [testStaging, prod[3]]) assert.deepEqual(action.InputArtifacts.map((a: any) => a.Name), ['Source', 'Built']);
    assert.deepEqual(publishStaging.InputArtifacts.map((a: any) => a.Name), ['Source', 'Built', 'SignedStaging']);
    assert.deepEqual(prod[5].InputArtifacts.map((a: any) => a.Name), ['Source', 'Built', 'SignedProd']);
    // The web app suite against what staging still serves runs beside signing; each release's three steps one by one.
    assert.deepEqual(actions('Staging').map((a) => a.RunOrder), [1, 2, 2, 3, 4, 5]);
    assert.deepEqual(prod.map((a) => a.RunOrder), [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("deploys prod with CloudFormation in prod's account, which waits out the day's canary without a build running", () => {
    const [, prepare, deploy] = actions('Prod');
    assert.equal(prepare.Configuration.ActionMode, 'CHANGE_SET_REPLACE');
    assert.equal(prepare.Configuration.StackName, 'Multiscale-prod');
    assert.equal(prepare.Configuration.TemplatePath, 'Assemblies::infrastructure/cdk.out/prod/Multiscale-prod.template.json');
    // Prod's stack names its IAM roles (multiscale-release), which CloudFormation refuses to change without this.
    assert.equal(prepare.Configuration.Capabilities, 'CAPABILITY_NAMED_IAM');
    assert.deepEqual(prepare.RoleArn, bootstrapRole('222222222222', 'deploy'));
    assert.deepEqual(prepare.Configuration.RoleArn, bootstrapRole('222222222222', 'cfn-exec'));
    assert.equal(deploy.Configuration.ActionMode, 'CHANGE_SET_EXECUTE');
    assert.equal(deploy.Configuration.ChangeSetName, prepare.Configuration.ChangeSetName);
    assert.deepEqual(deploy.RoleArn, bootstrapRole('222222222222', 'deploy'));
    // The template and assets cross accounts, so the artifacts are encrypted with a key prod's deploy role may use.
    const artifactKey = ofType('AWS::KMS::Key').find(([id]) => id.startsWith('PipelineArtifacts'))!;
    assert.ok(JSON.stringify(artifactKey[1].Properties.KeyPolicy).includes('cdk-hnb659fds-deploy-role-222222222222'));
  });

  it('lets a run started by hand skip the pause switch and prod\'s canary', () => {
    assert.deepEqual(pipeline.Properties.Variables.map((v: any) => [v.Name, v.DefaultValue]), [['CANARY', 'on'], ['ALARMS', 'on'], ['RUN', 'auto']]);
    const vars = JSON.parse(actions('Build')[0].Configuration.EnvironmentVariables);
    assert.deepEqual(vars.find((v: any) => v.name === 'CANARY').value, '#{variables.CANARY}');
    assert.deepEqual(vars.find((v: any) => v.name === 'RUN').value, '#{variables.RUN}');
    assert.deepEqual(vars.find((v: any) => v.name === 'ALARMS').value, '#{variables.ALARMS}');
    // The email before prod says whether the run skips the canary or turns the release alarms off.
    const input = JSON.parse(actions('Promote')[0].Configuration.Input);
    assert.equal(input.canary, '#{variables.CANARY}');
    assert.equal(input.alarms, '#{variables.ALARMS}');
  });

  it('builds may assume only the release role in staging and prod', () => {
    const statements = policiesOf(roleNamed('multiscale-pipeline'));
    const assume = statements.filter((s) => s.Action === 'sts:AssumeRole').flatMap((s) => s.Resource);
    assert.deepEqual(assume, ['111111111111', '222222222222'].map((account) => roleArn(account, 'multiscale-release')));
    for (const s of statements) {
      assert.ok(![s.Action].flat().some((a: string) => a === '*' || a.endsWith(':*')), JSON.stringify(s.Action));
    }
    // Its own parameters only, never the release keys under signing/, and it writes only the three commits it records.
    const ssm = statements.filter((s) => [s.Action].flat().some((a: string) => a.startsWith('ssm:')));
    assert.ok(ssm.every((s) => JSON.stringify(s.Resource).includes(':parameter/multiscale/pipeline/')), JSON.stringify(ssm));
    const read = ssm.filter((s) => s.Action === 'ssm:GetParameter').flatMap((s) => s.Resource).map((r: any) => JSON.stringify(r).match(/pipeline\/([\w/*.-]+)"/)![1]);
    assert.deepEqual(read, ['config/*', 'paused', 'nightly', 'nightly-retention']);
    const writes = ssm.filter((s) => s.Action === 'ssm:PutParameter').flatMap((s) => s.Resource).map((r: any) => JSON.stringify(r));
    assert.ok(writes.length === 2 && writes.every((r) => /pipeline\/(nightly|nightly-retention)"/.test(r)), writes.join());
  });

  // The steps above install and run npm packages. Only publishing, which runs none, writes what the hosts serve.
  it('publishes as the publish role in staging and prod, from a role no other step has', () => {
    const publisher = roleNamed('multiscale-pipeline-publisher');
    const statements = policiesOf(publisher);
    const assume = statements.filter((s) => s.Action === 'sts:AssumeRole').flatMap((s) => s.Resource);
    assert.deepEqual(assume, ['111111111111', '222222222222'].map((account) => roleArn(account, 'multiscale-publish')));
    // No other role may assume it.
    for (const [roleId, r] of ofType('AWS::IAM::Role').filter(([id]) => id !== publisher)) {
      assert.ok(!JSON.stringify(policiesOf(roleId)).includes('multiscale-publish'), `${r.Properties.RoleName ?? roleId} may assume the publish role`);
    }
    // It reads the nightly builds' commit, records the commit prod released, and reads its artifacts.
    const actionsOf = statements.flatMap((s) => [s.Action].flat() as string[]);
    assert.ok(!actionsOf.some((a) => a === '*' || a.endsWith(':*') || /^s3:(Put|Delete|Abort)/.test(a)), actionsOf.join());
    const ssm = statements.filter((s) => [s.Action].flat().some((a: string) => a.startsWith('ssm:'))).map((s) => [s.Action, JSON.stringify(s.Resource).match(/pipeline\/([\w/*.-]+)"/)![1]]);
    assert.deepEqual(ssm, [['ssm:GetParameter', 'nightly'], ['ssm:PutParameter', 'released']]);
  });

  it("publishes in a project that installs nothing and runs only the checkout's pipeline.sh, which knows each environment from the stack", () => {
    const publishing = stages.flatMap((s) => s.Actions).filter((a) => ['Publish', 'Confirm'].includes(a.Name));
    assert.deepEqual(publishing.map(step), ['publish-staging', 'confirm-staging', 'publish-prod', 'confirm-prod']);
    const refs = new Set(publishing.map((a) => a.Configuration.ProjectName.Ref));
    assert.equal(refs.size, 1);
    const project = all[[...refs][0]]!;
    assert.deepEqual(project.Properties.ServiceRole, { 'Fn::GetAtt': [roleNamed('multiscale-pipeline-publisher'), 'Arn'] });
    assert.equal(project.Properties.Environment.Image, 'aws/codebuild/standard:7.0');
    const spec = JSON.parse(project.Properties.Source.BuildSpec);
    assert.deepEqual(Object.keys(spec.phases), ['build']);
    assert.deepEqual(spec.phases.build.commands, ['scripts/pipeline.sh "$STEP"', '[ ! -f exported.env ] || . ./exported.env']);
    assert.deepEqual(spec.env['exported-variables'], ['VERSION', 'SURFACES']);
    const vars = Object.fromEntries(project.Properties.Environment.EnvironmentVariables.map((v: any) => [v.Name, v.Value]));
    assert.deepEqual(vars, { RELEASE_ROLE: 'multiscale-publish', TARGETS: 'staging:111111111111:us-east-2:ms-staging prod:222222222222:us-east-2:ms-prod' });
  });

  it('publishes only the artifacts the steps that made them recorded, and keeps or switches back what the suites checked', () => {
    for (const [stage, env, signNamespace, named] of [['Staging', 'staging', 'SignStaging', 'Staging'], ['Prod', 'prod', 'SignProd', 'Prod']] as const) {
      const list = actions(stage);
      const vars = (name: string) => Object.fromEntries(envOf(list.find((a) => a.Name === name)).map((v) => [v.name, v.value]));
      const sign = list.find((a) => a.Name === 'Sign');
      assert.equal(sign.Namespace, signNamespace);
      assert.equal(actions('Build').find((a) => a.Name === 'Build').Namespace, 'BuildStep');
      assert.equal(vars('Publish').WEB_SHA256, `#{BuildStep.${env.toUpperCase()}_WEB_SHA256}`);
      assert.equal(vars('Publish').SIGNED_SHA256, `#{${signNamespace}.SIGNED_SHA256}`);
      assert.equal(vars('Publish').MAC_SHA256, undefined);
      assert.equal(list.find((a) => a.Name === 'Publish').Namespace, `Publish${named}`);
      for (const name of ['Check', 'Confirm']) {
        assert.equal(vars(name).VERSION, `#{Publish${named}.VERSION}`);
        assert.equal(vars(name).SURFACES, `#{Publish${named}.SURFACES}`);
      }
      assert.equal(vars('Confirm').PASSED, `#{Check${named}.PASSED}`);
    }
    // The Build step records each web build's hash.
    const build = JSON.parse(projectOf(actions('Build').find((a) => a.Name === 'Build')).Properties.Source.BuildSpec);
    assert.deepEqual(build.env['exported-variables'], ['STAGING_WEB_SHA256', 'PROD_WEB_SHA256']);
    assert.deepEqual(build.phases.build.commands, ['scripts/pipeline.sh "$STEP"', '[ ! -f exported.env ] || . ./exported.env']);
  });

  it('records whether the suites passed against a release, even when their install fails, without failing the step', () => {
    const checks = stages.flatMap((s) => s.Actions).filter((a) => a.Name === 'Check');
    assert.deepEqual(checks.map(step), ['check-staging', 'check-prod']);
    const project = projectOf(checks[0]);
    assert.equal(projectOf(checks[1]), project);
    assert.deepEqual(project.Properties.ServiceRole, { 'Fn::GetAtt': [roleNamed('multiscale-pipeline'), 'Arn'] });
    const spec = JSON.parse(project.Properties.Source.BuildSpec);
    assert.equal(spec.phases.install['on-failure'], 'CONTINUE');
    assert.deepEqual(spec.phases.build.commands, ['if scripts/pipeline.sh "$STEP"; then export PASSED=yes; else export PASSED=no; fi']);
    assert.deepEqual(spec.env['exported-variables'], ['PASSED']);
    // In one bash, as CodeBuild runs a build's commands: a failing step records no, a passing one yes, and neither fails.
    for (const [exit, passed] of [[1, 'no'], [0, 'yes']] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'check-'));
      mkdirSync(join(dir, 'scripts'));
      writeFileSync(join(dir, 'scripts/pipeline.sh'), `#!/bin/bash\nexit ${exit}\n`, { mode: 0o755 });
      const run = spawnSync('bash', ['-c', `${spec.phases.build.commands.join('\n')}\necho "$PASSED"`], { cwd: dir, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), passed);
    }
  });

  // The web build installs and runs the web app's npm packages. The templates CloudFormation deploys are made apart from
  // them, and deployed only as the step that made them recorded.
  it('synthesizes the stacks in a step of its own, beside the web build, as a role that signs in nowhere', () => {
    const [synth, build] = actions('Build');
    assert.deepEqual([synth.Name, build.Name], ['Synth', 'Build']);
    assert.deepEqual([synth.RunOrder, build.RunOrder], [1, 1]);
    assert.deepEqual(synth.InputArtifacts.map((a: any) => a.Name), ['Source']);
    assert.deepEqual(synth.OutputArtifacts.map((a: any) => a.Name), ['Assemblies']);
    assert.deepEqual(build.OutputArtifacts.map((a: any) => a.Name), ['Built']);
    const synthProject = projectOf(synth);
    assert.notEqual(synthProject, projectOf(build));
    assert.deepEqual(synthProject.Properties.ServiceRole, { 'Fn::GetAtt': [roleNamed('multiscale-pipeline-synth'), 'Arn'] });
    const spec = JSON.parse(synthProject.Properties.Source.BuildSpec);
    assert.deepEqual(spec.artifacts.files, ['infrastructure/cdk.out/**/*']);
    assert.deepEqual(spec.env['exported-variables'], ['CDK_OUT_SHA256']);
    assert.deepEqual(spec.phases.build.commands, ['scripts/pipeline.sh "$STEP"', '[ ! -f exported.env ] || . ./exported.env']);
    // The web build's output holds no template.
    assert.deepEqual(JSON.parse(projectOf(build).Properties.Source.BuildSpec).artifacts.files, ['web/**/*', 'mac/**/*']);
    // It reads the config folder's files, and writes its artifact: no role in any account, and no other parameter.
    const statements = policiesOf(roleNamed('multiscale-pipeline-synth'));
    const acts = statements.flatMap((s) => [s.Action].flat() as string[]);
    assert.ok(!acts.some((a) => a.startsWith('sts:') || a === '*' || a.endsWith(':*') || a === 'ssm:PutParameter'), acts.join());
    const ssm = statements.filter((s) => [s.Action].flat().some((a: string) => a.startsWith('ssm:'))).map((s) => JSON.stringify(s.Resource).match(/pipeline\/([\w/*.-]+)"/)![1]);
    assert.deepEqual(ssm, ['config/*']);
    // The deploy steps check the assemblies against its record, which CodePipeline keeps where no later step can change it.
    assert.equal(synth.Namespace, 'SynthStep');
    for (const action of [actions('Staging')[0], actions('Prod')[0]]) {
      assert.equal(envOf(action).find((v) => v.name === 'CDK_OUT_SHA256')!.value, '#{SynthStep.CDK_OUT_SHA256}');
    }
  });

  it("deploys with CDK's bootstrap roles only from the two deploy steps, which run none of the app's packages", () => {
    const deployer = roleNamed('multiscale-pipeline-deployer');
    const statements = policiesOf(deployer);
    const assume = statements.filter((s) => s.Action === 'sts:AssumeRole').flatMap((s) => s.Resource);
    // Not the lookup role, which may read the whole account and which deploying an assembly doesn't need.
    assert.deepEqual(assume, ['111111111111', '222222222222'].flatMap((account) => ['deploy', 'file-publishing'].map((kind) => bootstrapRole(account, kind))));
    // No parameters, and the pipeline's artifacts only to read: it writes no output.
    const actionsOf = statements.flatMap((s) => [s.Action].flat() as string[]);
    assert.ok(!actionsOf.some((a) => a.startsWith('ssm:') || /^s3:(Put|Delete|Abort|\*)/.test(a)), actionsOf.join());
    assert.ok(actionsOf.includes('s3:GetObject*'));
    // Only staging's deploy and prod's assets use its project, and no other role may assume a bootstrap role.
    const ofRole = stages.flatMap((s) => s.Actions).filter((a) => a.ActionTypeId.Provider === 'CodeBuild' && projectOf(a).Properties.ServiceRole['Fn::GetAtt'][0] === deployer);
    assert.deepEqual(ofRole.map(step).sort(), ['deploy-staging', 'prod-assets']);
    for (const [, deploy] of ofRole.map((a) => [a, projectOf(a)])) assert.deepEqual(deploy.Properties.Artifacts, { Type: 'CODEPIPELINE' });
    // CodePipeline's own role assumes prod's deploy role for the CloudFormation actions, and runs no code.
    const runsCode = (r: any) => !JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes('codepipeline.amazonaws.com');
    for (const [roleId, r] of ofType('AWS::IAM::Role').filter(([, r]) => runsCode(r))) {
      if (roleId === deployer) continue;
      assert.ok(!JSON.stringify(policiesOf(roleId)).includes('cdk-hnb659fds'), `${r.Properties.RoleName ?? roleId} may assume a bootstrap role`);
    }
  });

  it("signs each environment's feed in a step of its own, after prod's suites, with the checkout's script", () => {
    for (const [stage, env, output, after] of [['Staging', 'staging', 'SignedStaging', 'deploy-staging'], ['Prod', 'prod', 'SignedProd', 'test-prod']] as const) {
      const list = actions(stage);
      const at = list.findIndex((a) => a.Name === 'Sign');
      assert.equal(step(list[at - 1]), after);
      const signAction = list[at];
      // The signing script from the checkout, which the build's packages can't rewrite, over the tested web build.
      assert.deepEqual(signAction.InputArtifacts.map((a: any) => a.Name), ['Source', 'Built']);
      // Beside staging's web app suite, and before prod's publishing.
      assert.equal(list[at + 1].Name, stage === 'Staging' ? 'Test' : 'Publish');
      assert.deepEqual(signAction.OutputArtifacts.map((a: any) => a.Name), [output]);
      assert.deepEqual(envOf(signAction), [
        { name: 'ENV_NAME', type: 'PLAINTEXT', value: env },
        { name: 'RELEASE_KEY', type: 'PARAMETER_STORE', value: `/multiscale/pipeline/signing/${env}.release-key.pem` },
      ]);
      const project = projectOf(signAction);
      assert.deepEqual(project.Properties.ServiceRole, { 'Fn::GetAtt': [roleNamed('multiscale-pipeline-signer'), 'Arn'] });
      const spec = JSON.parse(project.Properties.Source.BuildSpec);
      // It installs nothing and runs nothing but the signing script, on the image's own Node 26, as CI has it, and records
      // its output's hash with the checkout's pipeline.sh.
      assert.deepEqual(Object.keys(spec.phases), ['install', 'build']);
      assert.deepEqual(spec.phases.install, { 'runtime-versions': { nodejs: 26 } });
      // With the MacApp step's record of the app that runs the build, where the pipeline checks Mac apps (below).
      assert.deepEqual(spec.phases.build.commands, [
        'node frontend/scripts/sign-release.mjs "$CODEBUILD_SRC_DIR_Built/web/$ENV_NAME" signed "$CODEBUILD_SRC_DIR_MacApps/app-record/$ENV_NAME.json"',
        'export SIGNED_SHA256="$(scripts/pipeline.sh tree-hash signed)"',
      ]);
      assert.deepEqual(spec.env['exported-variables'], ['SIGNED_SHA256']);
    }
  });

  it('lets no role but the signing step read a release key, nor decrypt with their KMS key', () => {
    const [[keyId, key]] = ofType('AWS::KMS::Key').filter(([, k]) => k.Properties.Description?.includes('release keys'));
    assert.equal(key.Properties.EnableKeyRotation, true);
    t.hasResourceProperties('AWS::KMS::Alias', { AliasName: 'alias/multiscale-release-signing' });
    const signer = roleNamed('multiscale-pipeline-signer');
    const reads = (statement: any) => {
      const acts = [statement.Action].flat() as string[];
      const resources = JSON.stringify(statement.Resource);
      const ssmRead = acts.some((a) => a === '*' || a === 'ssm:*' || /^ssm:Get/.test(a)) &&
        (resources === '"*"' || resources.includes('signing') || /pipeline\/\*"|multiscale\/\*"/.test(resources));
      const decrypt = acts.some((a) => a === '*' || a === 'kms:*' || a === 'kms:Decrypt') && (resources === '"*"' || resources.includes(keyId));
      return ssmRead || decrypt;
    };
    const readers = ofType('AWS::IAM::Role').filter(([id]) => policiesOf(id).some(reads)).map(([id]) => id);
    assert.deepEqual(readers, [signer]);
    // The key's own policy names no role at all: only the account, so that IAM decides, as above.
    for (const statement of key.Properties.KeyPolicy.Statement) {
      assert.deepEqual(statement.Principal, { AWS: { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:root']] } });
    }
    // And the signer may do nothing else but check out the commit, through the GitHub connection, for its script.
    const signerActions = new Set(policiesOf(signer).flatMap((st) => [st.Action].flat() as string[]));
    for (const action of signerActions) assert.match(action, /^(ssm:GetParameters?|kms:\w+\*?|s3:\w+\*?|logs:\w+|codebuild:\w+|codestar-connections:UseConnection)$/, action);
    assert.ok(![...signerActions].some((a) => a.startsWith('sts:') || a === 'ssm:PutParameter'));
  });

  const promotion = (resources = all) => {
    const [[id, machine]] = Object.entries(resources).filter(([, r]) => r.Type === 'AWS::StepFunctions::StateMachine');
    const body = machine.Properties.DefinitionString;
    // The definition is a Fn::Join of strings and references; the states are what matter here.
    const parts: unknown[] = typeof body === 'string' ? [body] : body['Fn::Join'][1];
    const text = parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join('');
    // With each reference as a placeholder string, <{'Ref':'Id'}>, it parses, so each state can be read.
    const ref = (part: unknown) => `<${JSON.stringify(part).replaceAll('"', "'")}>`;
    const { States: states } = JSON.parse(parts.map((part) => (typeof part === 'string' ? part : ref(part))).join(''));
    return { id, machine, text, states, ref };
  };

  it('emails when staging passes, saying when the run goes to prod and how to stop it, then waits that long', () => {
    const [wait] = actions('Promote');
    const { id, text, states } = promotion();
    assert.ok(JSON.stringify(wait.Configuration.StateMachineArn).includes(id));
    // The commit, from the source, and the window, from control.yaml: two hours unless it says otherwise.
    const input = JSON.parse(wait.Configuration.Input);
    assert.equal(input.commit, '#{GitHub.CommitId}');
    assert.equal(input.seconds, 7200);
    assert.match(text, /"QueryLanguage":"JSONata"/);
    // The email is the wait: it carries the run's task token, and the state waits for it to come back, or for the
    // window to end, which promotes the run as it always has.
    const notify = states.NotifyAndWait;
    assert.equal(notify.Resource, "arn:<{'Ref':'AWS::Partition'}>:states:::sns:publish.waitForTaskToken");
    assert.equal(notify.TimeoutSeconds, '{% $states.input.seconds %}');
    assert.deepEqual(notify.Catch, [{ ErrorEquals: ['States.Timeout'], Next: 'WindowEnded', Output: '{% $states.input %}' }]);
    assert.equal(states.WindowEnded.Type, 'Succeed');
    const [[topicId]] = ofType('AWS::SNS::Topic');
    assert.equal(notify.Arguments.TopicArn, `<{'Ref':'${topicId}'}>`);
    assert.match(notify.Arguments.Message, /passed staging/);
    assert.match(notify.Arguments.Message, /make pipeline-stop/);
    // The email counts from when the window starts, the state machine's start, and the wait from just after.
    assert.ok(notify.Arguments.Message.includes('$toMillis($states.context.Execution.StartTime) + $states.input.seconds * 1000'));
  });

  it("links the email to a page that promotes the run at once, with the run's task token", () => {
    const { states, ref } = promotion();
    const [[urlId, url]] = ofType('AWS::Lambda::Url');
    const link = `${ref({ 'Fn::GetAtt': [urlId, 'FunctionUrl'] })}?token=' & $encodeUrlComponent($states.context.Task.Token)`;
    assert.ok(states.NotifyAndWait.Arguments.Message.includes(link), states.NotifyAndWait.Arguments.Message);
    // Anyone with the link may open it: the token in it is what lets them promote, and only that run.
    assert.equal(url.Properties.AuthType, 'NONE');
    const [[functionId, fn]] = ofType('AWS::Lambda::Function');
    assert.deepEqual(url.Properties.TargetFunctionArn, { 'Fn::GetAtt': [functionId, 'Arn'] });
    assert.equal(fn.Properties.Runtime, 'nodejs26.x');
    assert.equal(fn.Properties.Handler, 'index.handler');
  });

  it("lets the link's function send the task token back to the state machine, write its logs, and do nothing else", () => {
    const { id } = promotion();
    const [[, fn]] = ofType('AWS::Lambda::Function');
    const roleId = fn.Properties.Role['Fn::GetAtt'][0];
    assert.equal(all[roleId]!.Properties.ManagedPolicyArns, undefined);
    const statements = policiesOf(roleId);
    assert.deepEqual(statements.flatMap((st) => [st.Action].flat()).sort(), ['logs:CreateLogStream', 'logs:PutLogEvents', 'states:SendTaskSuccess']);
    const send = statements.find((st) => st.Action === 'states:SendTaskSuccess')!;
    assert.deepEqual(send.Resource, { Ref: id });
    const [[logsId]] = ofType('AWS::Logs::LogGroup').filter(([lid]) => JSON.stringify(fn.Properties.LoggingConfig).includes(lid));
    for (const st of statements.filter((s) => s !== send)) assert.deepEqual(st.Resource, { 'Fn::GetAtt': [logsId, 'Arn'] });
    // No other role may answer the state machine's tasks.
    const answering = ofType('AWS::IAM::Role').filter(([rid]) => policiesOf(rid).some((st) => [st.Action].flat().some((a: string) => a.startsWith('states:SendTask'))));
    assert.deepEqual(answering.map(([rid]) => rid), [roleId]);
  });

  it('waits on Step Functions, so the window costs no build minutes, and only it may publish to the topic', () => {
    const { machine } = promotion();
    const roleId = machine.Properties.RoleArn['Fn::GetAtt'][0];
    const actionsOf = policiesOf(roleId).flatMap((st) => [st.Action].flat());
    assert.deepEqual([...new Set(actionsOf)].sort(), ['sns:Publish']);
    // Nothing of the manual approval is left: no action role that may publish.
    const publishers = ofType('AWS::IAM::Role').filter(([rid]) => policiesOf(rid).some((st) => [st.Action].flat().includes('sns:Publish'))).map(([rid]) => rid);
    assert.deepEqual(publishers, [roleId]);
  });

  it('takes the window from control.yaml, and none at all with PT0S', () => {
    const none = Template.fromStack(new PipelineStack(new App(), 'P', { control: { ...control, pipeline: { ...control.pipeline, promoteAfter: 'PT0S' } }, environments }));
    const [p] = Object.values(none.toJSON().Resources as Record<string, any>).filter((r) => r.Type === 'AWS::CodePipeline::Pipeline');
    const promote = p.Properties.Stages.find((st: any) => st.Name === 'Promote').Actions[0];
    assert.equal(JSON.parse(promote.Configuration.Input).seconds, 0);
    // Step Functions refuses a timeout of 0, so no window skips the wait: it only emails, with no link to wait for.
    const { states } = promotion(none.toJSON().Resources);
    assert.deepEqual(states.HasWindow.Choices, [{ Condition: '{% $states.input.seconds > 0 %}', Next: 'NotifyAndWait' }]);
    assert.equal(states.HasWindow.Default, 'Notify');
    assert.equal(states.Notify.Resource, "arn:<{'Ref':'AWS::Partition'}>:states:::sns:publish");
    assert.equal(states.Notify.TimeoutSeconds, undefined);
    assert.equal(states.Notify.End, true);
    assert.match(states.Notify.Arguments.Message, /passed staging/);
    assert.doesNotMatch(states.Notify.Arguments.Message, /Task\.Token/);
  });

  it('emails the notice before prod and failed runs to the configured address', () => {
    t.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'releases@example.net' });
    const rules = ofType('AWS::Events::Rule').map(([, r]) => r.Properties.EventPattern);
    assert.deepEqual(rules.map((p) => p.source).sort(), [['aws.codebuild'], ['aws.codepipeline']]);
    assert.ok(rules.some((p) => p.detail.state?.[0] === 'FAILED'));
  });

  // The nightly builds: the slow suites, then the retention suite in a build of its own an hour later. Retention alone
  // takes about 35 minutes, and with the rest it passes the 45 the control account allows a build while its limit is
  // raised: run last in one build it cut off the rest's result.
  const nightlies = () => ofType('AWS::CodeBuild::Project').filter(([, p]) => p.Properties.Source.Type === 'NO_SOURCE');
  const stepOf = ([, p]: [string, { Properties: any }]) => p.Properties.Environment.EnvironmentVariables.find((v: any) => v.Name === 'STEP').Value;

  it("runs staging's slow suites every night, never as part of a release, and the retention suite in a build of its own an hour later", () => {
    assert.deepEqual(nightlies().map(stepOf), ['nightly-round-trip', 'nightly', 'nightly-retention']);
    for (const [project, hour] of [[nightlies()[0]!, 9], [nightlies()[1]!, 10], [nightlies()[2]!, 11]] as const) {
      t.hasResourceProperties('AWS::Scheduler::Schedule', {
        ScheduleExpression: `cron(0 ${hour} * * ? *)`,
        Target: Match.objectLike({ Arn: { 'Fn::GetAtt': [project[0], 'Arn'] } }),
      });
      assert.match(project[1].Properties.Source.BuildSpec, new RegExp(`scripts/pipeline\\.sh ${stepOf(project)}"`));
    }
  });

  it('emails when either nightly build fails', () => {
    const rule = ofType('AWS::Events::Rule').map(([, r]) => r.Properties.EventPattern).find((p) => p.source[0] === 'aws.codebuild')!;
    assert.deepEqual(rule.detail['project-name'], nightlies().map(([id]) => ({ Ref: id })));
    assert.deepEqual(rule.detail['build-status'], ['FAILED']);
  });

  it('runs each nightly build in the clone its install made, as CodeBuild runs every phase in one shell', () => {
    for (const project of nightlies()) {
      const { phases } = JSON.parse(project[1].Properties.Source.BuildSpec) as { phases: Record<string, { commands: string[] }> };
      // A git that clones a repo whose pipeline.sh only names its step, and every phase's commands in order in one bash.
      const dir = mkdtempSync(join(tmpdir(), 'nightly-'));
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'bin/git'), '#!/bin/bash\nmkdir -p "${@: -1}/scripts" && printf \'#!/bin/bash\\necho "step $1"\\n\' >"${@: -1}/scripts/pipeline.sh" && chmod +x "${@: -1}/scripts/pipeline.sh"\n', { mode: 0o755 });
      const script = ['install', 'build'].flatMap((phase) => phases[phase]!.commands).join(' || exit 1\n');
      const run = spawnSync('bash', ['-c', script], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` } });
      assert.equal(run.status, 0, run.stderr);
      // The round trip, as publishing, installs nothing.
      assert.deepEqual(run.stdout.trim().split('\n'), [...(stepOf(project) === 'nightly-round-trip' ? [] : ['step install']), `step ${stepOf(project)}`]);
    }
  });

  it("switches staging's surfaces back and forward each night as publishing, and runs the suites with the build role", () => {
    const roleOf = (project: [string, { Properties: any }]) => project[1].Properties.ServiceRole['Fn::GetAtt'][0];
    assert.deepEqual(nightlies().map(roleOf), [roleNamed('multiscale-pipeline-publisher'), roleNamed('multiscale-pipeline'), roleNamed('multiscale-pipeline')]);
    const vars = Object.fromEntries(nightlies()[0]![1].Properties.Environment.EnvironmentVariables.map((v: any) => [v.Name, v.Value]));
    assert.equal(vars.RELEASE_ROLE, 'multiscale-publish');
  });

  // Its browsers come with their system libraries, so no step installs them from Ubuntu's package mirrors, which once
  // held staging's release in apt until CodeBuild's 45 minutes ran out.
  it("runs the steps that drive browsers in Playwright's image, pinned by digest, and the rest on CodeBuild's own", () => {
    const pinned = PLAYWRIGHT_IMAGE.replace(/:[^:@/]+@/, '@');
    assert.match(pinned, /^mcr\.microsoft\.com\/playwright@sha256:[0-9a-f]{64}$/);
    const imageOf = (name: string) => projectOf(stages.flatMap((s) => s.Actions).find((a) => a.Name === name && a.Configuration.ProjectName)).Properties.Environment.Image;
    for (const name of ['Test', 'Check']) assert.equal(imageOf(name), pinned, name);
    for (const name of ['Build', 'Deploy', 'PublishAssets', 'Publish', 'Confirm']) assert.equal(imageOf(name), 'aws/codebuild/standard:7.0', name);
    assert.deepEqual(nightlies().map(([, p]) => p.Properties.Environment.Image), ['aws/codebuild/standard:7.0', pinned, 'aws/codebuild/standard:7.0']);
  });

  it('names the image of the @playwright/test the frontend installs', () => {
    const lock = JSON.parse(readFileSync(join(import.meta.dirname, '../../frontend/package-lock.json'), 'utf8'));
    const version: string = lock.packages['node_modules/@playwright/test'].version;
    assert.equal(PLAYWRIGHT_IMAGE.split('@')[0]!.split(':').at(-1), `v${version}-noble`);
  });

  // scripts/retry.sh logs each retry on a line starting "Retrying:".
  it("counts the retries in the builds' logs, so a call that keeps needing them shows", () => {
    t.hasResourceProperties('AWS::Logs::MetricFilter', {
      FilterPattern: '"Retrying:"',
      MetricTransformations: [Match.objectLike({ MetricNamespace: 'Multiscale/Pipeline', MetricName: 'Retries', MetricValue: '1' })],
    });
  });

  it('needs every environment in the control account\'s region', () => {
    const elsewhere = { ...environments, prod: { ...environments.prod, aws: { ...environments.prod.aws, region: 'eu-west-1' } } };
    assert.throws(() => new PipelineStack(new App(), 'P', { control, environments: elsewhere }), /prod in us-east-2/);
  });
});

describe("the lease on staging's test users", () => {
  const [[leasesId, leases]] = ofType('AWS::DynamoDB::Table');

  it('is one table, named for scripts/staging-lease.sh, whose items lapse by themselves', () => {
    assert.equal(ofType('AWS::DynamoDB::Table').length, 1);
    assert.equal(leases.Properties.TableName, LEASE_TABLE_NAME);
    assert.deepEqual(leases.Properties.KeySchema, [{ AttributeName: 'name', KeyType: 'HASH' }]);
    assert.equal(leases.Properties.BillingMode, 'PAY_PER_REQUEST');
    assert.deepEqual(leases.Properties.TimeToLiveSpecification, { AttributeName: 'expires', Enabled: true });
    assert.match(readFileSync(join(import.meta.dirname, '../../scripts/staging-lease.sh'), 'utf8'), new RegExp(`STAGING_LEASE_TABLE:-${LEASE_TABLE_NAME}\\}`));
  });

  it("lets the pipeline's builds take it and give it back, and nothing more", () => {
    const pipelineRole = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === 'multiscale-pipeline')![0];
    const onTable = ofType('AWS::IAM::Policy')
      .filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === pipelineRole))
      .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as any[])
      .filter((statement) => JSON.stringify(statement.Resource).includes(leasesId));
    assert.deepEqual(onTable.map((statement) => statement.Action), [['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem']]);
  });
});

describe("the Mac release's inbox", () => {
  const withMac = (githubOidcProvider: 'create' | 'existing') => {
    const stack = new PipelineStack(new App(), 'Multiscale-pipeline', { control: { ...control, pipeline: { ...control.pipeline, mac: { teamId: 'ABCDE12345', waitFor: 'PT3H', githubOidcProvider } } }, environments });
    const template = Template.fromStack(stack);
    const resources = template.toJSON().Resources as Record<string, { Type: string; Properties: any }>;
    return { template, resources, ofType: (type: string) => Object.entries(resources).filter(([, r]) => r.Type === type) };
  };
  const m = withMac('create');
  const [bucketId, bucket] = m.ofType('AWS::S3::Bucket').find(([id]) => id.startsWith('MacInbox'))!;
  const [inboxRoleId, inboxRole] = m.ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === MAC_INBOX_ROLE_NAME)!;
  const inboxObjects = { 'Fn::Join': ['', [{ 'Fn::GetAtt': [bucketId, 'Arn'] }, '/inbox/*']] };
  const statementsOf = (roleId: string) => m.ofType('AWS::IAM::Policy')
    .filter(([, p]) => p.Properties.Roles.some((r: any) => r.Ref === roleId))
    .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as any[]);

  it('is absent unless control.yaml asks for Mac releases', () => {
    assert.ok(!Object.keys(all).some((id) => id.startsWith('MacInbox')));
    assert.equal(ofType('AWS::IAM::OIDCProvider').length, 0);
    assert.ok(!ofType('AWS::IAM::Role').some(([, r]) => r.Properties.RoleName === MAC_INBOX_ROLE_NAME));
  });

  it('is a private, encrypted bucket that forgets each upload after 30 days', () => {
    assert.deepEqual(bucket.Properties.PublicAccessBlockConfiguration, { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
    assert.deepEqual(bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration, [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }]);
    assert.deepEqual(bucket.Properties.LifecycleConfiguration.Rules, [{ ExpirationInDays: 30, Status: 'Enabled' }]);
    // Its policy only refuses requests without TLS: it grants nothing.
    const [, policy] = m.ofType('AWS::S3::BucketPolicy').find(([, p]) => p.Properties.Bucket.Ref === bucketId)!;
    assert.deepEqual(policy.Properties.PolicyDocument.Statement.map((s: any) => [s.Effect, s.Condition]), [['Deny', { Bool: { 'aws:SecureTransport': 'false' } }]]);
  });

  it("trusts only GitHub's tokens whose subject control.yaml names, when GitHub's subjects carry the owner's and repository's ids", () => {
    const own = new PipelineStack(new App(), 'Multiscale-pipeline', {
      control: { ...control, pipeline: { ...control.pipeline, mac: { teamId: 'ABCDE12345', githubSubject: 'repo:someone@1/open-multiscale-planning@2:environment:release' } } },
      environments,
    });
    const [, role] = Object.entries(Template.fromStack(own).toJSON().Resources as Record<string, any>).find(([, r]) => r.Properties?.RoleName === MAC_INBOX_ROLE_NAME)!;
    assert.equal(role.Properties.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals['token.actions.githubusercontent.com:sub'], 'repo:someone@1/open-multiscale-planning@2:environment:release');
  });

  it("trusts only GitHub's tokens for this repository's release environment", () => {
    m.template.hasResourceProperties('AWS::IAM::OIDCProvider', { Url: 'https://token.actions.githubusercontent.com', ClientIdList: ['sts.amazonaws.com'] });
    const [[providerId]] = m.ofType('AWS::IAM::OIDCProvider');
    assert.deepEqual(inboxRole.Properties.AssumeRolePolicyDocument.Statement, [{
      Action: 'sts:AssumeRoleWithWebIdentity',
      Effect: 'Allow',
      Principal: { Federated: { Ref: providerId } },
      Condition: {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': `repo:someone/open-multiscale-planning:environment:${MAC_RELEASE_ENVIRONMENT}`,
        },
      },
    }]);
    assert.equal(inboxRole.Properties.MaxSessionDuration, 3600);
  });

  it("lets GitHub put objects under inbox/ in that bucket, and take the lease on staging's test users, and do nothing else", () => {
    const [[leasesId]] = m.ofType('AWS::DynamoDB::Table');
    assert.deepEqual(statementsOf(inboxRoleId), [
      { Action: 's3:PutObject', Effect: 'Allow', Resource: inboxObjects },
      { Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'], Effect: 'Allow', Resource: { 'Fn::GetAtt': [leasesId, 'Arn'] } },
    ]);
    assert.equal(inboxRole.Properties.ManagedPolicyArns, undefined);
    assert.equal(inboxRole.Properties.Policies, undefined);
    assert.equal(inboxRole.Properties.PermissionsBoundary, undefined);
    // No other role may write there: the pipeline only reads what GitHub uploaded.
    for (const [roleId] of m.ofType('AWS::IAM::Role').filter(([id]) => id !== inboxRoleId)) {
      for (const statement of statementsOf(roleId)) {
        if (JSON.stringify(statement.Resource).includes(bucketId)) assert.ok(['s3:GetObject', 's3:ListBucket'].includes(statement.Action), `${roleId} may ${statement.Action}`);
      }
    }
    const pipelineRole = m.ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === 'multiscale-pipeline')![0];
    assert.ok(statementsOf(pipelineRole).some((s) => s.Action === 's3:ListBucket' && JSON.stringify(s.Condition) === JSON.stringify({ StringLike: { 's3:prefix': 'inbox/*' } })));
  });

  it('uses the OIDC provider the account has already when control.yaml says so', () => {
    const existing = withMac('existing');
    assert.equal(existing.ofType('AWS::IAM::OIDCProvider').length, 0);
    const [, role] = existing.ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === MAC_INBOX_ROLE_NAME)!;
    assert.deepEqual(role.Properties.AssumeRolePolicyDocument.Statement[0].Principal.Federated, {
      'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::333333333333:oidc-provider/token.actions.githubusercontent.com']],
    });
  });

  it("checks GitHub's Mac apps beside staging's deploy, and hands them to both releases", () => {
    const [[, pipe]] = m.ofType('AWS::CodePipeline::Pipeline');
    const stage = (name: string) => (pipe.Properties.Stages as { Name: string; Actions: any[] }[]).find((s) => s.Name === name)!.Actions;
    const macApp = stage('Staging').find((a) => a.Name === 'MacApp');
    assert.equal(macApp.RunOrder, 1);
    assert.deepEqual(macApp.InputArtifacts.map((a: any) => a.Name), ['Source', 'Built']);
    assert.deepEqual(macApp.OutputArtifacts.map((a: any) => a.Name), ['MacApps']);
    assert.equal(envOf(macApp).find((v) => v.name === 'STEP')!.value, 'mac');
    for (const name of ['Staging', 'Prod']) {
      const publish = stage(name).find((a) => a.Name === 'Publish');
      assert.ok(publish.InputArtifacts.some((a: any) => a.Name === 'MacApps'));
      // Checked against the MacApp step's record of what it handed on.
      assert.equal(envOf(publish).find((v) => v.name === 'MAC_SHA256')!.value, '#{MacAppStep.MAC_SHA256}');
    }
    assert.equal(macApp.Namespace, 'MacAppStep');
    const project = m.resources[macApp.Configuration.ProjectName.Ref]!;
    assert.equal(project.Properties.Environment.ComputeType, 'BUILD_GENERAL1_SMALL');
    // The wait, plus an hour to check both apps.
    assert.equal(project.Properties.TimeoutInMinutes, 240);
    const vars = Object.fromEntries(project.Properties.Environment.EnvironmentVariables.map((v: any) => [v.Name, v.Value]));
    assert.deepEqual(vars, { MAC_INBOX_BUCKET: { Ref: bucketId }, MAC_TEAM_ID: 'ABCDE12345', MAC_WAIT_SECONDS: '10800' });
    assert.match(project.Properties.Source.BuildSpec, /"base-directory": "mac-checked"/);
    assert.deepEqual(JSON.parse(project.Properties.Source.BuildSpec).env['exported-variables'], ['MAC_SHA256']);
  });

  it("signs each feed with the MacApp step's record of the app, and the signer may still only read the release keys", () => {
    const [[, pipe]] = m.ofType('AWS::CodePipeline::Pipeline');
    const stage = (name: string) => (pipe.Properties.Stages as { Name: string; Actions: any[] }[]).find((s) => s.Name === name)!.Actions;
    for (const name of ['Staging', 'Prod']) {
      const sign = stage(name).find((a) => a.Name === 'Sign');
      assert.deepEqual(sign.InputArtifacts.map((a: any) => a.Name), ['Source', 'Built', 'MacApps']);
    }
    const signer = m.ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === 'multiscale-pipeline-signer')![0];
    const acts = statementsOf(signer).flatMap((st) => [st.Action].flat() as string[]);
    // The other test of the signer, above, keeps the key's decryption to it alone.
    assert.deepEqual([...new Set(acts.filter((a) => a.startsWith('ssm:')))].sort(), ['ssm:GetParameter', 'ssm:GetParameters']);
    const keys = [...new Set(statementsOf(signer).filter((st) => [st.Action].flat().some((a: string) => a.startsWith('ssm:'))).flatMap((st) => [st.Resource].flat()).map((r: any) => JSON.stringify(r)))];
    assert.ok(keys.length === 2 && keys.every((r) => /signing\/(staging|prod)\.release-key\.pem/.test(r)), keys.join());
  });

  it("names the inbox to both releases' publishing, which reads the TestFlight review's record there, and to nothing without it", () => {
    const inboxOf = (resources: Record<string, any>, stages: { Name: string; Actions: any[] }[]) => {
      const refs = ['Staging', 'Prod'].map((stage) => stages.find((s) => s.Name === stage)!.Actions.find((a) => a.Name === 'Publish').Configuration.ProjectName.Ref);
      assert.equal(new Set(refs).size, 1);
      return (resources[refs[0]]!.Properties.Environment.EnvironmentVariables as { Name: string; Value: unknown }[]).find((v) => v.Name === 'MAC_INBOX_BUCKET');
    };
    const [[, pipe]] = m.ofType('AWS::CodePipeline::Pipeline');
    assert.deepEqual(inboxOf(m.resources, pipe.Properties.Stages), { Name: 'MAC_INBOX_BUCKET', Type: 'PLAINTEXT', Value: { Ref: bucketId } });
    const [[, plain]] = ofType('AWS::CodePipeline::Pipeline');
    assert.equal(inboxOf(all, plain.Properties.Stages), undefined);
    const publisher = m.ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === 'multiscale-pipeline-publisher')![0];
    assert.ok(statementsOf(publisher).some((s) => s.Action === 's3:GetObject' && JSON.stringify(s.Resource) === JSON.stringify(inboxObjects)));
  });

  it('gives the role ARN and bucket the release environment needs', () => {
    m.template.hasOutput('MacInboxBucket', { Value: { Ref: bucketId } });
    m.template.hasOutput('MacInboxRoleArn', { Value: { 'Fn::GetAtt': [inboxRoleId, 'Arn'] } });
  });

  it("is trusted by the environment the workflow's upload job runs in", () => {
    const workflow = parse(readFileSync(join(import.meta.dirname, '../../.github/workflows/mac-release.yml'), 'utf8')) as { jobs: Record<string, { environment?: string; permissions?: Record<string, string> }> };
    const uploading = Object.values(workflow.jobs).filter((job) => job.permissions?.['id-token']);
    assert.deepEqual(uploading.map((job) => [job.environment, job.permissions!['id-token']]), [[MAC_RELEASE_ENVIRONMENT, 'write']]);
  });

  it("is reached only by the workflow jobs in that environment: the iPhone against staging, the Mac release's signing, the staging update check and the TestFlight review", () => {
    const dir = join(import.meta.dirname, '../../.github/workflows');
    const oidc = readdirSync(dir).sort().flatMap((file) => {
      const workflow = parse(readFileSync(join(dir, file), 'utf8')) as { permissions?: unknown; jobs: Record<string, { environment?: string; permissions?: Record<string, string> }> };
      // A token for AWS only where a job asks for one, never for a whole workflow.
      assert.ok(!JSON.stringify(workflow.permissions ?? {}).includes('id-token'), file);
      return Object.entries(workflow.jobs).filter(([, job]) => job.permissions?.['id-token'] === 'write').map(([name, job]) => [file, name, job.environment]);
    });
    assert.deepEqual(oidc, [['ios-staging.yml', 'signed-in', MAC_RELEASE_ENVIRONMENT], ['mac-release.yml', 'mac', MAC_RELEASE_ENVIRONMENT], ['mac-update-check.yml', 'check', MAC_RELEASE_ENVIRONMENT], ['testflight-review.yml', 'review', MAC_RELEASE_ENVIRONMENT]]);
  });
});
