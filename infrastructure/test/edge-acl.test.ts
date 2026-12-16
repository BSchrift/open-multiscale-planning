import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { edgeAcl } from '../edge-acl/index.mjs';

const arn = (name: string, id: string) => `arn:aws:wafv2:us-east-1:111111111111:global/webacl/${name}/${id}`;
const acl = { DefaultAction: { Allow: {} }, Rules: [{ Name: 'PerSignInToken', Priority: 0 }], VisibilityConfig: { MetricName: 'api' } };
const event = (RequestType: string, Name: string, PhysicalResourceId?: string) =>
  ({ RequestType, PhysicalResourceId, ResourceProperties: { ServiceToken: 'arn', Name, Acl: JSON.stringify(acl) } });

/** WAF as it stands: the web ACLs by name, each with its id. Each call is recorded by name, in order. */
function waf(existing: Record<string, string> = {}) {
  const calls: [string, any][] = [];
  const named = (name: string) => Object.assign(new Error(name), { name });
  const call = (name: string, run: (input: any) => unknown) => async (input: any) => {
    calls.push([name, input]);
    return run(input);
  };
  const find = (input: any) => {
    if (existing[input.Name] !== input.Id) throw named('WAFNonexistentItemException');
    return { WebACL: {}, LockToken: `lock-${input.Id}` };
  };
  const client = {
    createWebACL: call('createWebACL', (input) => {
      if (existing[input.Name]) throw named('WAFDuplicateItemException');
      return { Summary: { ARN: arn(input.Name, 'new-id'), Id: 'new-id' } };
    }),
    listWebACLs: call('listWebACLs', () => ({ WebACLs: Object.entries(existing).map(([Name, Id]) => ({ Name, Id, ARN: arn(Name, Id) })) })),
    getWebACL: call('getWebACL', find),
    updateWebACL: call('updateWebACL', () => ({})),
    deleteWebACL: call('deleteWebACL', () => ({})),
  };
  return { calls, handle: edgeAcl(client) };
}

describe("the API's web ACL", () => {
  it('makes it in CloudFront scope with the rules it was given, and returns its ARN', async () => {
    const { calls, handle } = waf();
    const result = await handle(event('Create', 'Multiscale-staging-api'));
    assert.deepEqual(calls, [['createWebACL', { Name: 'Multiscale-staging-api', Scope: 'CLOUDFRONT', ...acl }]]);
    assert.deepEqual(result, { PhysicalResourceId: arn('Multiscale-staging-api', 'new-id'), Data: { Arn: arn('Multiscale-staging-api', 'new-id') } });
  });

  it('takes over one a stopped deploy made, and gives it these rules', async () => {
    const { calls, handle } = waf({ 'Multiscale-staging-api': 'old-id' });
    const result = await handle(event('Create', 'Multiscale-staging-api'));
    assert.deepEqual(calls.slice(2), [
      ['getWebACL', { Name: 'Multiscale-staging-api', Scope: 'CLOUDFRONT', Id: 'old-id' }],
      ['updateWebACL', { Name: 'Multiscale-staging-api', Scope: 'CLOUDFRONT', ...acl, Id: 'old-id', LockToken: 'lock-old-id' }],
    ]);
    assert.equal(result.PhysicalResourceId, arn('Multiscale-staging-api', 'old-id'));
  });

  it('updates it in place with the lock token WAF asks for', async () => {
    const { calls, handle } = waf({ 'Multiscale-staging-api': 'abc' });
    const result = await handle(event('Update', 'Multiscale-staging-api', arn('Multiscale-staging-api', 'abc')));
    assert.deepEqual(calls.map(([name]) => name), ['getWebACL', 'updateWebACL']);
    assert.equal(calls[1][1].LockToken, 'lock-abc');
    assert.deepEqual(result, { PhysicalResourceId: arn('Multiscale-staging-api', 'abc'), Data: { Arn: arn('Multiscale-staging-api', 'abc') } });
  });

  it('makes a new one for a new name, which CloudFormation then deletes the old one for', async () => {
    const { calls, handle } = waf({ 'Multiscale-staging-api': 'abc' });
    const result = await handle(event('Update', 'Multiscale-staging-edge', arn('Multiscale-staging-api', 'abc')));
    assert.deepEqual(calls.map(([name]) => name), ['createWebACL']);
    assert.equal(result.PhysicalResourceId, arn('Multiscale-staging-edge', 'new-id'));
  });

  it('deletes it with its lock token, and is done when it is already gone or was never made', async () => {
    const { calls, handle } = waf({ 'Multiscale-staging-api': 'abc' });
    await handle(event('Delete', 'Multiscale-staging-api', arn('Multiscale-staging-api', 'abc')));
    assert.deepEqual(calls[1], ['deleteWebACL', { Name: 'Multiscale-staging-api', Scope: 'CLOUDFRONT', Id: 'abc', LockToken: 'lock-abc' }]);
    const gone = waf();
    await gone.handle(event('Delete', 'Multiscale-staging-api', arn('Multiscale-staging-api', 'abc')));
    assert.deepEqual(gone.calls.map(([name]) => name), ['getWebACL']);
    // A create that failed has the provider's own id, not an ARN.
    const failed = waf();
    await failed.handle(event('Delete', 'Multiscale-staging-api', '2026/12/13/[$LATEST]0123'));
    assert.deepEqual(failed.calls, []);
  });
});
