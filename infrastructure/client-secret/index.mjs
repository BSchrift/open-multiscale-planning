// The server's own sign-in client (lib/stack.ts) has a secret, which Cognito makes. This custom resource copies it to an
// SSM SecureString, where the environment's other secrets are, so nobody copies it by hand and it's never in the
// template: nothing logs it, and nothing returns it.
// Plain JavaScript, as Lambda's Node.js runs it, with the runtime's own AWS SDK.

/** The handler for CDK's custom resource provider, given the Cognito and SSM clients it works with. Safe to run again. */
export const storeSecret = ({ cognito, ssm }) => async (event) => {
  const { UserPoolId, ClientId, Parameter } = event.ResourceProperties;
  // Kept: a client that's gone took its secret's use with it, and one replaced has already written its own here.
  if (event.RequestType === 'Delete') return { PhysicalResourceId: event.PhysicalResourceId };
  const secret = (await cognito.describeUserPoolClient({ UserPoolId, ClientId })).UserPoolClient?.ClientSecret;
  if (!secret) throw new Error(`Sign-in client ${ClientId} has no secret`);
  await ssm.putParameter({ Name: Parameter, Value: secret, Type: 'SecureString', Overwrite: true });
  return { PhysicalResourceId: Parameter };
};

let clients;
export const handler = async (event) => {
  // Loaded on first use, so the tests, which pass their own clients, need no SDK.
  clients ??= {
    cognito: new (await import('@aws-sdk/client-cognito-identity-provider')).CognitoIdentityProvider(),
    ssm: new (await import('@aws-sdk/client-ssm')).SSM(),
  };
  return storeSecret(clients)(event);
};
