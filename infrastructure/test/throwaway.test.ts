import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { storeSecret } from '../client-secret/index.mjs';
import { throwaway } from '../throwaway/index.mjs';

const UserPoolId = 'us-west-2_pool';

describe("the server's sign-in client's secret", () => {
  const Parameter = '/multiscale/staging/sign-in/server-client-secret';
  const event = (RequestType: string) => ({ RequestType, PhysicalResourceId: Parameter, ResourceProperties: { UserPoolId, ClientId: 'server', Parameter } });
  const clients = (secret?: string) => {
    const calls: [string, any][] = [];
    const call = (name: string, answer: unknown) => async (input: any) => { calls.push([name, input]); return answer; };
    return { calls, aws: { cognito: { describeUserPoolClient: call('describe', { UserPoolClient: { ClientSecret: secret } }) }, ssm: { putParameter: call('put', {}) } } };
  };

  it('is stored encrypted, on a deploy and again when the client changes, and neither returned nor logged', async (t) => {
    const log = t.mock.method(console, 'log');
    for (const type of ['Create', 'Update']) {
      const { calls, aws } = clients('from-cognito');
      assert.deepEqual(await storeSecret(aws)(event(type)), { PhysicalResourceId: Parameter });
      assert.deepEqual(calls, [['describe', { UserPoolId, ClientId: 'server' }], ['put', { Name: Parameter, Value: 'from-cognito', Type: 'SecureString', Overwrite: true }]]);
    }
    assert.equal(log.mock.callCount(), 0);
  });

  it('fails the deploy for a client without one, and does nothing when the resource goes', async () => {
    await assert.rejects(storeSecret(clients().aws)(event('Create')), /has no secret/);
    const { calls, aws } = clients('from-cognito');
    await storeSecret(aws)(event('Delete'));
    assert.deepEqual(calls, []);
  });
});

describe('throwaway accounts', () => {
  const domain = 'check-mail.staging.example.net';
  const now = Date.parse('2026-12-29T12:00:00Z');
  const pool = (users: { name: string; email: string; hoursOld: number }[] = []) => {
    const calls: [string, any][] = [];
    const call = (name: string, answer: unknown = {}) => async (input: any) => { calls.push([name, input]); return answer; };
    const Users = users.map((u) => ({ Username: u.name, UserCreateDate: new Date(now - u.hoursOld * 3600_000), Attributes: [{ Name: 'email', Value: u.email }] }));
    const cognito = {
      listUsers: call('list', { Users }), adminCreateUser: call('create'), adminSetUserPassword: call('password'),
      adminSetUserMFAPreference: call('preference'), adminDeleteUser: call('delete'),
    };
    return { calls, run: throwaway({ cognito, UserPoolId, domain, now: () => now }) as (event: { action: string; username?: string }) => Promise<any> };
  };
  const id = '0b8f7c1e-1111-4222-8333-444455556666';
  const mine = `throwaway-${id}@${domain}`;

  it('are made new each time, verified and sent nothing', async () => {
    const { calls, run } = pool();
    const one = await run({ action: 'make' });
    const two = await run({ action: 'make' });
    assert.match(one.username, /^throwaway-[0-9a-f-]{36}@check-mail\.staging\.example\.net$/);
    assert.notEqual(one.username, two.username);
    assert.notEqual(one.password, two.password);
    const [, create, password] = calls;
    assert.equal(create![1].MessageAction, 'SUPPRESS');
    assert.deepEqual(create![1].UserAttributes, [{ Name: 'email', Value: one.username }, { Name: 'email_verified', Value: 'true' }]);
    assert.deepEqual(password![1], { UserPoolId, Username: one.username, Password: one.password, Permanent: true });
  });

  it('left behind by an earlier run are deleted by the next, and nobody else is', async () => {
    const { calls, run } = pool([
      { name: 'old', email: mine, hoursOld: 24 },
      { name: 'in-use', email: mine, hoursOld: 1 },
      { name: 'a-person', email: 'throwaway-me@example.net', hoursOld: 900 },
      { name: 'elsewhere', email: `throwaway-${id}@example.net`, hoursOld: 900 },
    ]);
    await run({ action: 'make' });
    assert.deepEqual(calls.filter(([name]) => name === 'delete'), [['delete', { UserPoolId, Username: 'old' }]]);
  });

  it('are never more than 60 at once', async () => {
    const recent = Array.from({ length: 60 }, (_, i) => ({ name: `r${i}`, email: mine, hoursOld: 1 }));
    const { calls, run } = pool(recent);
    await assert.rejects(run({ action: 'make' }), /already 60 throwaway accounts/);
    assert.deepEqual(calls.map(([name]) => name), ['list']);
    await pool([...recent.slice(1), { name: 'old', email: mine, hoursOld: 24 }]).run({ action: 'make' });
  });

  it('are the only ones whose code is turned off or that are deleted', async () => {
    for (const action of ['turnOffCode', 'delete']) {
      const { calls, run } = pool();
      for (const username of [undefined, '', 'a-person', 'someone@example.net', `throwaway-${id}@example.net`, `x${mine}`, `throwaway-*@${domain}`]) {
        await assert.rejects(run({ action, username }), /Not a throwaway account/);
      }
      assert.equal(calls.length, 0);
      await run({ action, username: mine });
      assert.equal(calls.length, 1);
      assert.equal(calls[0]![1].Username, mine);
    }
    await assert.rejects(pool().run({ action: 'other', username: mine }), /action must be/);
  });
});
