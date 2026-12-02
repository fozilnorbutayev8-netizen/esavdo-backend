import { validateLoginRateLimitSecret } from './login-rate-limit.module.js';

describe('validateLoginRateLimitSecret', () => {
  it('rejects a missing secret', () => {
    expect(() => validateLoginRateLimitSecret(undefined, 'a'.repeat(32))).toThrow(
      'LOGIN_RATE_LIMIT_SECRET must be distinct from JWT_SECRET and contain at least 32 UTF-8 bytes',
    );
  });

  it('rejects a secret shorter than 32 UTF-8 bytes', () => {
    expect(() =>
      validateLoginRateLimitSecret('x'.repeat(31), 'j'.repeat(32)),
    ).toThrow(
      'LOGIN_RATE_LIMIT_SECRET must be distinct from JWT_SECRET and contain at least 32 UTF-8 bytes',
    );
  });

  it('rejects reuse of the JWT secret', () => {
    const sameSecret = 'x'.repeat(32);

    expect(() =>
      validateLoginRateLimitSecret(sameSecret, sameSecret),
    ).toThrow(
      'LOGIN_RATE_LIMIT_SECRET must be distinct from JWT_SECRET and contain at least 32 UTF-8 bytes',
    );
  });

  it('accepts a distinct secret at the 32-byte UTF-8 minimum', () => {
    expect(() =>
      validateLoginRateLimitSecret('é'.repeat(16), 'j'.repeat(32)),
    ).not.toThrow();
  });
});
