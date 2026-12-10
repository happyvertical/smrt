import { describe, expect, it } from 'vitest';
import { logSignInFailure } from './cloud-auth.ts';

describe('logSignInFailure (#6117)', () => {
  it('logs the class, code and message, with addresses redacted', () => {
    const lines: string[] = [];
    const error = Object.assign(
      new Error('OIDC email will@example.test is not verified.'),
      { name: 'OidcProvisioningError', code: 'rejected' },
    );
    logSignInFailure(error, (l) => lines.push(l));
    expect(JSON.parse(lines[0])).toEqual({
      level: 'warn',
      event: 'oidc_sign_in_failed',
      error: 'OidcProvisioningError',
      code: 'rejected',
      message: 'OIDC email <email> is not verified.',
    });
  });

  it('logs no message for a thrown non-Error', () => {
    const lines: string[] = [];
    logSignInFailure('raw', (l) => lines.push(l));
    expect(JSON.parse(lines[0])).toEqual({
      level: 'warn',
      event: 'oidc_sign_in_failed',
      error: 'string',
    });
  });
});
