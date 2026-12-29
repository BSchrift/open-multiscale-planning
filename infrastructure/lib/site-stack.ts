// The public page at www.<domain>, in the control account beside the domain's zone. CloudFront only takes a certificate
// from us-east-1, so this stack lives there whatever control.yaml's region is.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Stack } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import { Distribution, ResponseHeadersPolicy, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { AaaaRecord, ARecord, HostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import type { ControlConfig } from './config.ts';
import { securityHeaders } from './headers.ts';

export interface SiteStackProps {
  /** Needs dns: the page is served on www.<domain>, validated and routed in its zone. */
  control: ControlConfig;
  /** The site/ folder, whose pages say who runs the app from control.yaml's site section. */
  siteDir: string;
  /** Set to deploy: a page still missing something from control.yaml's site section stops it. */
  requireSite: boolean;
}

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The folder's pages by name, with each {{name}}, {{contact}} and {{law}} filled in from control.yaml's site section. This
 * repo is public, so the pages leave those as gaps. Without its value a gap stays, or throws when required.
 */
export function sitePages(siteDir: string, site: ControlConfig['site'], required: boolean): Record<string, string> {
  const names = readdirSync(siteDir).filter((name) => name.endsWith('.html'));
  return Object.fromEntries(
    names.map((name) => [
      name,
      readFileSync(join(siteDir, name), 'utf8').replace(/\{\{(\w+)\}\}/g, (gap, key: string) => {
        const value = (site as Record<string, string> | undefined)?.[key];
        if (value === undefined && required) throw new Error(`${name} needs site.${key} in control.yaml`);
        return value === undefined ? gap : escaped(value);
      }),
    ]),
  );
}

export class SiteStack extends Stack {
  constructor(scope: Construct, id: string, { control, siteDir, requireSite }: SiteStackProps) {
    super(scope, id, { env: { account: control.aws.account, region: 'us-east-1' } });
    const { domain, hostedZoneId } = control.dns!;
    const zone = HostedZone.fromHostedZoneAttributes(this, 'Zone', { hostedZoneId, zoneName: domain });
    const name = `www.${domain}`;

    const bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
    });
    const distribution = new Distribution(this, 'Distribution', {
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: new ResponseHeadersPolicy(this, 'Headers', { securityHeadersBehavior: securityHeaders }),
      },
      defaultRootObject: 'index.html',
      domainNames: [name],
      certificate: new Certificate(this, 'Certificate', { domainName: name, validation: CertificateValidation.fromDns(zone) }),
    });
    new BucketDeployment(this, 'Content', {
      sources: [Source.asset(siteDir, { exclude: ['*.html'] }), ...Object.entries(sitePages(siteDir, control.site, requireSite)).map(([name, page]) => Source.data(name, page))],
      destinationBucket: bucket,
      distribution,
      logGroup: new LogGroup(this, 'ContentLogs', { retention: RetentionDays.ONE_MONTH }),
    });

    const target = RecordTarget.fromAlias(new CloudFrontTarget(distribution));
    new ARecord(this, 'WwwA', { zone, recordName: name, target });
    new AaaaRecord(this, 'WwwAaaa', { zone, recordName: name, target });
  }
}
