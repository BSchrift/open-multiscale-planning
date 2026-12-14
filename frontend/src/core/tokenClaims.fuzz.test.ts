import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz } from '../test/fuzz';
import { claim, rawClaim, tokenSubject } from './tokenClaims';

const b64url = (text: string) => Buffer.from(text).toString('base64url');
const padded = (b64: string) => b64 + '='.repeat((4 - (b64.length % 4)) % 4);

// A payload written three ways a token might carry it: base64url without padding, with it, and plain base64.
const encodings = fc.constantFrom(
  (json: string) => b64url(json),
  (json: string) => padded(b64url(json)),
  (json: string) => Buffer.from(json).toString('base64'),
);

describe('token claims', () => {
  it('reads any text as a token without throwing', () => {
    const garbage = fc.array(fc.stringMatching(/^[A-Za-z0-9+/_=-]{0,12}$/), { maxLength: 4 }).map((parts) => parts.join('.'));
    fuzz(fc.oneof(anyText(), garbage), fc.constantFrom('sub', 'email', 'auth_time'), (token, name) => {
      rawClaim(token, name);
      const text = claim(token, name);
      expect(text === null || (typeof text === 'string' && text.length > 0)).toBe(true);
    });
  });

  it('reads text claims exactly as the token wrote them, in any script', () => {
    const value = fc.string({ unit: 'grapheme', maxLength: 30 });
    fuzz(value, value, encodings, (email, sub, encode) => {
      const token = `h.${encode(JSON.stringify({ email, sub }))}.s`;
      expect(claim(token, 'email')).toBe(email || null);
      expect(tokenSubject(token)).toBe(sub || null);
    });
  });

  it('reads an accented email and name as written', () => {
    const token = `h.${b64url(JSON.stringify({ email: 'josé@example.test', sub: 'Zoë' }))}.s`;
    expect(claim(token, 'email')).toBe('josé@example.test');
    expect(tokenSubject(token)).toBe('Zoë');
  });
});
