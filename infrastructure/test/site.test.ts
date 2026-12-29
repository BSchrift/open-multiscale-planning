import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { sitePages, SiteStack } from '../lib/site-stack.ts';
import type { ControlConfig } from '../lib/config.ts';

const control: ControlConfig = {
  aws: { account: '333333333333', region: 'us-west-2', profile: 'control' },
  dns: { domain: 'example.net', hostedZoneId: 'Z0PARENTZONE' },
  site: { name: 'Alex Rivera', contact: 'hello@example.net', law: 'Oregon, in the United States' },
};
const stack = new SiteStack(new App(), 'Multiscale-site', { control, siteDir: join(import.meta.dirname, '../../site'), requireSite: true });
const t = Template.fromStack(stack);

describe('site', () => {
  it("lives in the control account in us-east-1, where CloudFront takes its certificate", () => {
    assert.equal(stack.account, '333333333333');
    assert.equal(stack.region, 'us-east-1');
  });

  it('has a certificate for www, validated in the domain zone', () => {
    t.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'www.example.net',
      ValidationMethod: 'DNS',
      DomainValidationOptions: [{ DomainName: 'www.example.net', HostedZoneId: 'Z0PARENTZONE' }],
    });
  });

  it('serves www over HTTPS only, from a bucket nobody else can read', () => {
    t.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: ['www.example.net'],
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
      }),
    });
    t.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    });
    t.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  });

  it('tells browsers to use HTTPS, not sniff types and send only the origin to other sites', () => {
    const [distribution] = Object.values(t.findResources('AWS::CloudFront::Distribution'));
    const policy = t.findResources('AWS::CloudFront::ResponseHeadersPolicy')[distribution.Properties.DistributionConfig.DefaultCacheBehavior.ResponseHeadersPolicyId?.Ref];
    assert.ok(policy, 'www sends no response headers');
    assert.deepEqual(policy.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig, {
      StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, IncludeSubdomains: false, Preload: false, Override: true },
      ContentTypeOptions: { Override: true },
      ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true },
    });
  });

  it('points www at it, over IPv4 and IPv6', () => {
    for (const Type of ['A', 'AAAA']) {
      t.hasResourceProperties('AWS::Route53::RecordSet', { Name: 'www.example.net.', Type, HostedZoneId: 'Z0PARENTZONE', AliasTarget: Match.anyValue() });
    }
  });

  // The repo is public, so who runs the site, and where to write to them, come from the config folder.
  it("fills the pages in from control.yaml's site section, and isn't deployed while a page has a gap", () => {
    const siteDir = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(siteDir, 'terms.html'), '<p>{{name}} & co: <a href="mailto:{{contact}}">{{contact}}</a></p>');
    const pages = (site: ControlConfig['site'], required = true) => sitePages(siteDir, site, required);
    assert.deepEqual(pages({ ...control.site!, name: 'Alex <Rivera>' }), { 'terms.html': '<p>Alex &lt;Rivera&gt; & co: <a href="mailto:hello@example.net">hello@example.net</a></p>' });
    assert.throws(() => pages(undefined), /terms\.html needs site\.name in control\.yaml/);
    // Synth without a config folder's values leaves the gaps.
    assert.match(pages(undefined, false)['terms.html']!, /\{\{name\}\}/);
    assert.throws(() => new SiteStack(new App(), 'Gap', { control: { ...control, site: undefined }, siteDir, requireSite: true }), /needs site\.name/);
    for (const [name, page] of Object.entries(sitePages(join(import.meta.dirname, '../../site'), control.site, true))) assert.doesNotMatch(page, /\{\{|\}\}/, name);
  });

  it('uploads the site folder and keeps the upload logs 30 days, like every other log group', () => {
    t.resourceCountIs('Custom::CDKBucketDeployment', 1);
    for (const group of Object.values(t.findResources('AWS::Logs::LogGroup'))) assert.equal(group.Properties.RetentionInDays, 30);
  });
});
