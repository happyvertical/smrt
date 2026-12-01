import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GUEST_SUPPORT_TOKEN_PREFIX,
  mintGuestSupportSession,
  verifyGuestSupportToken,
} from './guest.js';

const SECRET = 'fake-secret-value';
const NOW = Date.UTC(2026, 0, 1);

describe('guest support tokens', () => {
  it('round-trips and carries a guest id and display name', () => {
    const session = mintGuestSupportSession(SECRET, NOW, ' Ada\u0007 ');
    expect(session.guestToken.startsWith(GUEST_SUPPORT_TOKEN_PREFIX)).toBe(
      true,
    );
    const caller = verifyGuestSupportToken(session.guestToken, SECRET, NOW);
    expect(caller).toMatchObject({
      externalUserId: session.externalUserId,
      displayName: 'Ada',
      isAnonymous: true,
    });
    expect(session.externalUserId.startsWith('guest:')).toBe(true);
  });

  it('defaults the display name without any product wording', () => {
    const session = mintGuestSupportSession(SECRET, NOW);
    expect(
      verifyGuestSupportToken(session.guestToken, SECRET, NOW),
    ).toMatchObject({ displayName: 'Guest' });
  });

  it('rejects a tampered payload, a tampered signature and another secret', () => {
    const { guestToken } = mintGuestSupportSession(SECRET, NOW);
    const [payload, sig] = guestToken
      .slice(GUEST_SUPPORT_TOKEN_PREFIX.length)
      .split('.') as [string, string];
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
        sub: 'guest:someone-else',
      }),
    ).toString('base64url');
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`;
    for (const token of [
      `${GUEST_SUPPORT_TOKEN_PREFIX}${forged}.${sig}`,
      `${GUEST_SUPPORT_TOKEN_PREFIX}${payload}.${flipped}`,
      `${GUEST_SUPPORT_TOKEN_PREFIX}${payload}.nothex`,
      `${GUEST_SUPPORT_TOKEN_PREFIX}${payload}`,
      'sg1.',
      'other.token',
    ]) {
      expect(() => verifyGuestSupportToken(token, SECRET, NOW)).toThrow();
    }
    expect(() =>
      verifyGuestSupportToken(guestToken, 'another-fake-secret', NOW),
    ).toThrow();
  });

  it('expires', () => {
    const { guestToken } = mintGuestSupportSession(
      SECRET,
      NOW,
      undefined,
      3600,
    );
    expect(() =>
      verifyGuestSupportToken(guestToken, SECRET, NOW + 3600 * 1000 + 2000),
    ).toThrow(/expired/);
  });

  it('is not signed with the raw Work secret', () => {
    const { guestToken } = mintGuestSupportSession(SECRET, NOW);
    const [payload, sig] = guestToken
      .slice(GUEST_SUPPORT_TOKEN_PREFIX.length)
      .split('.') as [string, string];
    const direct = createHmac('sha256', SECRET)
      .update(`support-guest-v1:${payload}`)
      .digest('hex');
    expect(sig).not.toBe(direct);
  });
});
