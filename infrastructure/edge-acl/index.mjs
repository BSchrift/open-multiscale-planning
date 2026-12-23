// The API's web ACL (lib/edge.ts). AWS WAF in front of CloudFront lives only in us-east-1 and the stack doesn't, so this
// custom resource makes it there, as CDK's DnsValidatedCertificate makes CloudFront's certificates, and the pipeline
// deploys one stack in one region as before. The stack passes the ACL's settings as JSON, and this makes, updates or
// deletes it, with the lock token WAF wants for each change. Plain JavaScript, as Lambda's Node.js runs it, with the
// runtime's own AWS SDK.

const Scope = 'CLOUDFRONT';

/** What `call` returns, or undefined when AWS answers with the error named `missing`. */
async function unless(missing, call) {
  try {
    return await call();
  } catch (error) {
    if (error.name === missing) return undefined;
    throw error;
  }
}

/** The name and id in an ACL's ARN, arn:aws:wafv2:us-east-1:<account>:global/webacl/<name>/<id>, or undefined. */
function parse(physicalId) {
  const [kind, type, Name, Id] = (physicalId ?? '').split(':').at(-1).split('/');
  return physicalId?.startsWith('arn:') && kind === 'global' && type === 'webacl' && Name && Id ? { Name, Id } : undefined;
}

export const edgeAcl = (waf) => async (event) => {
  const { Name } = event.ResourceProperties;
  const settings = { Name, Scope, ...JSON.parse(event.ResourceProperties.Acl) };
  const update = async (Id) => {
    const { LockToken } = await waf.getWebACL({ Name, Scope, Id });
    await waf.updateWebACL({ ...settings, Id, LockToken });
  };
  const done = (Arn) => ({ PhysicalResourceId: Arn, Data: { Arn } });

  if (event.RequestType === 'Delete') {
    // A create that failed reports the provider's own id, and made nothing.
    const made = parse(event.PhysicalResourceId);
    if (made) {
      await unless('WAFNonexistentItemException', async () => {
        const { LockToken } = await waf.getWebACL({ ...made, Scope });
        await waf.deleteWebACL({ ...made, Scope, LockToken });
      });
    }
    return { PhysicalResourceId: event.PhysicalResourceId };
  }
  // The same name keeps the same ACL. A new name makes another, and CloudFormation deletes the old one once the
  // distribution has moved to the new.
  const current = event.RequestType === 'Update' ? parse(event.PhysicalResourceId) : undefined;
  if (current?.Name === Name) {
    await update(current.Id);
    return done(event.PhysicalResourceId);
  }
  const created = await unless('WAFDuplicateItemException', () => waf.createWebACL(settings));
  if (created) return done(created.Summary.ARN);
  // A deploy that stopped after making it: take it over with these settings. Few enough ACLs that one page holds them.
  const { WebACLs } = await waf.listWebACLs({ Scope, Limit: 100 });
  const found = WebACLs.find((acl) => acl.Name === Name);
  await update(found.Id);
  return done(found.ARN);
};

let client;
export const handler = async (event) => {
  // Loaded on first use, so the tests, which pass their own client, need no SDK.
  client ??= new (await import('@aws-sdk/client-wafv2')).WAFV2({ region: 'us-east-1' });
  return edgeAcl(client)(event);
};
