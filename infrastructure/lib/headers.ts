// The headers every CloudFront host sends: browsers use only HTTPS for a year, never guess a type a file wasn't given,
// and send other sites only the origin. Each host sends its own, so HSTS leaves out subdomains and preload, which are
// hard to take back.

import { Duration } from 'aws-cdk-lib';
import { HeadersReferrerPolicy, type ResponseSecurityHeadersBehavior } from 'aws-cdk-lib/aws-cloudfront';

export const securityHeaders: ResponseSecurityHeadersBehavior = {
  strictTransportSecurity: { accessControlMaxAge: Duration.days(365), includeSubdomains: false, preload: false, override: true },
  contentTypeOptions: { override: true },
  referrerPolicy: { referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
};
