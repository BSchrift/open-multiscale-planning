// What a first sign-in agrees to, beside its button: the terms, and being old enough for them. Absent in a build with no
// site to hold them.

import { useApp } from '../app/store';

export function SignInTerms() {
  const { siteUrl } = useApp();
  if (!siteUrl) return null;
  return (
    <p className="small quiet">
      By signing in, you agree to the{' '}
      <a href={`${siteUrl}/terms.html`} target="_blank" rel="noreferrer">
        terms
      </a>{' '}
      and confirm you're 13 or older.{' '}
      <a href={`${siteUrl}/privacy.html`} target="_blank" rel="noreferrer">
        Privacy policy
      </a>
    </p>
  );
}
