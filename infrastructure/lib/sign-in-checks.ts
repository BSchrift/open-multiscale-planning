import { join } from 'node:path';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { UserPool } from 'aws-cdk-lib/aws-cognito';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Architecture, Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { CfnRecordSet, MxRecord } from 'aws-cdk-lib/aws-route53';
import type { IHostedZone } from 'aws-cdk-lib/aws-route53';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { EmailIdentity, Identity, ReceiptRuleSet } from 'aws-cdk-lib/aws-ses';
import { S3 } from 'aws-cdk-lib/aws-ses-actions';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

export interface SignInChecksProps {
  userPool: UserPool;
  /** The environment's own zone, where the throwaway accounts' addresses are. */
  zone: IHostedZone;
  /** The zone's delegation, which SES's check of the domain over public DNS waits for. */
  delegation: Construct;
}

/**
 * What the checks of the real sign-in service need (docs/testing/sign-in-sync.md), on staging alone: throwaway accounts,
 * made and deleted by a function that touches no others, and a mailbox for the codes Cognito emails them.
 */
export class SignInChecks extends Construct {
  readonly throwaway: LambdaFunction;
  /** Each email the throwaway accounts were sent, as an object, for a day. */
  readonly mailbox: Bucket;

  constructor(scope: Construct, id: string, { userPool, zone, delegation }: SignInChecksProps) {
    super(scope, id);
    const { region } = Stack.of(this);
    const domain = `check-mail.${zone.zoneName}`;

    this.throwaway = new LambdaFunction(this, 'Throwaway', {
      runtime: Runtime.NODEJS_26_X,
      architecture: Architecture.ARM_64,
      code: Code.fromAsset(join(import.meta.dirname, '../throwaway')),
      handler: 'index.handler',
      logGroup: new LogGroup(this, 'ThrowawayLogs', { retention: RetentionDays.ONE_MONTH }),
      timeout: Duration.seconds(30),
      environment: { USER_POOL_ID: userPool.userPoolId, MAIL_DOMAIN: domain },
    });
    this.throwaway.addToRolePolicy(new PolicyStatement({
      actions: ['cognito-idp:ListUsers', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminSetUserMFAPreference', 'cognito-idp:AdminDeleteUser'],
      resources: [userPool.userPoolArn],
    }));

    this.mailbox = new Bucket(this, 'Mailbox', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(1) }],
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // SES takes mail only for a domain it has checked is ours, by these records.
    const identity = new EmailIdentity(this, 'MailDomain', { identity: Identity.domain(domain) });
    identity.node.addDependency(delegation);
    // Not CnameRecord: these names come from SES, already in full.
    identity.dkimRecords.forEach(({ name, value }, i) => new CfnRecordSet(this, `MailDomainKey${i + 1}`, {
      hostedZoneId: zone.hostedZoneId, name, type: 'CNAME', resourceRecords: [value], ttl: '1800',
    }));
    new MxRecord(this, 'MailRecord', { zone, recordName: domain, values: [{ hostName: `inbound-smtp.${region}.amazonaws.com`, priority: 10 }] });
    const rules = new ReceiptRuleSet(this, 'MailRules', { rules: [{ recipients: [domain], actions: [new S3({ bucket: this.mailbox })] }] });
    // An account has one active rule set in a Region, and CloudFormation can't say which.
    const setActive = (parameters: object) => ({ service: 'SES', action: 'setActiveReceiptRuleSet', parameters });
    new AwsCustomResource(this, 'MailRulesActive', {
      onUpdate: { ...setActive({ RuleSetName: rules.receiptRuleSetName }), physicalResourceId: PhysicalResourceId.of('active-mail-rules') },
      // None active: SES refuses to delete one that is.
      onDelete: setActive({}),
      policy: AwsCustomResourcePolicy.fromStatements([new PolicyStatement({ actions: ['ses:SetActiveReceiptRuleSet'], resources: ['*'] })]),
      logGroup: new LogGroup(this, 'MailRulesActiveLogs', { retention: RetentionDays.ONE_MONTH }),
      installLatestAwsSdk: false,
    });
  }
}
