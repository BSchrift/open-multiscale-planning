// Throwaway accounts for the checks of the real sign-in service (backend/integration/authenticator_test.go). The release
// role, which runs the suites, may only invoke this function, and this function touches only accounts with its own kind
// of name, so nothing the suites install can reach anyone else's sign-in.
// Plain JavaScript, as Lambda's Node.js runs it, with the runtime's own AWS SDK.

import { randomBytes, randomUUID } from 'node:crypto';

const PREFIX = 'throwaway-';
/** Longer than any run, so an account still in use is never swept. */
const LEFT_BEHIND_MS = 6 * 3600 * 1000;
/** As many as ListUsers gives at once. A run makes about a dozen. */
const MOST = 60;

/** Takes { action: 'make' }, answered with a new account's username and password, or 'turnOffCode' or 'delete' with its username. */
export const throwaway = ({ cognito, UserPoolId, domain, now = Date.now }) => async ({ action, username }) => {
  const ours = (name) => typeof name === 'string' && name.startsWith(PREFIX) && name.endsWith(`@${domain}`) && /^[0-9a-f-]{36}$/.test(name.slice(PREFIX.length, -domain.length - 1));
  if (action === 'make') {
    // Whatever a run that stopped part way left. One page is the most there may be at once, several runs' worth.
    const { Users = [] } = await cognito.listUsers({ UserPoolId, Filter: `email ^= "${PREFIX}"`, Limit: MOST });
    let left = Users.length;
    for (const user of Users) {
      const email = user.Attributes?.find((a) => a.Name === 'email')?.Value;
      if (!ours(email) || now() - new Date(user.UserCreateDate).getTime() <= LEFT_BEHIND_MS) continue;
      await cognito.adminDeleteUser({ UserPoolId, Username: user.Username });
      left--;
    }
    if (left >= MOST) throw new Error(`There are already ${MOST} throwaway accounts`);
    const made = `${PREFIX}${randomUUID()}@${domain}`;
    // Cognito's default password policy wants a lowercase letter, an uppercase one, a digit and a symbol.
    const password = `${randomBytes(16).toString('hex')}Aa1-`;
    await cognito.adminCreateUser({
      UserPoolId, Username: made, MessageAction: 'SUPPRESS',
      UserAttributes: [{ Name: 'email', Value: made }, { Name: 'email_verified', Value: 'true' }],
    });
    await cognito.adminSetUserPassword({ UserPoolId, Username: made, Password: password, Permanent: true });
    return { username: made, password };
  }
  if (!ours(username)) throw new Error('Not a throwaway account');
  if (action === 'turnOffCode') {
    await cognito.adminSetUserMFAPreference({ UserPoolId, Username: username, SoftwareTokenMfaSettings: { Enabled: false, PreferredMfa: false } });
    return {};
  }
  if (action === 'delete') {
    await cognito.adminDeleteUser({ UserPoolId, Username: username });
    return {};
  }
  throw new Error('action must be make, turnOffCode or delete');
};

let run;
export const handler = async (event) => {
  // Loaded on first use, so the tests, which pass their own client, need no SDK.
  run ??= throwaway({
    cognito: new (await import('@aws-sdk/client-cognito-identity-provider')).CognitoIdentityProvider(),
    UserPoolId: process.env.USER_POOL_ID,
    domain: process.env.MAIL_DOMAIN,
  });
  return run(event);
};
