import { describe, expect, it } from 'vitest';
import { TicketError } from './errors.js';
import {
  generateTicketIssuerKey,
  ticketIssuerKey,
  ticketPublicKey,
} from './keys.js';
import { pinsEqual } from './pin.js';
import { issueTicket, readTicketUnverified, verifyTicket } from './ticket.js';

const PIN = 'n4bQgYhMfWWaL-qgxVrQFaO_TxsrC4Is0V1sFbDwCgg';
const NOW = 1_800_000_000_000;

function input(overrides: Record<string, unknown> = {}) {
  return {
    issuer: 'cloud:main',
    subject: 'person:1',
    audience: 'endpoint:a',
    endpoint: 'wss://edge-3.example.net/live',
    pin: PIN,
    scopes: ['session.join'],
    lifetimeSeconds: 120,
    now: NOW,
    ...overrides,
  };
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof TicketError) return error.code;
    throw error;
  }
}

describe('issuing', () => {
  it('round-trips through the verifier', async () => {
    const key = await generateTicketIssuerKey();
    const ticket = await issueTicket(input(), key);
    const verified = await verifyTicket(ticket, {
      issuer: 'cloud:main',
      audience: 'endpoint:a',
      keys: [key.publicKey],
      requiredScopes: ['session.join'],
      now: NOW + 1000,
    });
    expect(verified.kid).toBe(key.kid);
    expect(verified.claims).toMatchObject({
      sub: 'person:1',
      ep: 'wss://edge-3.example.net/live',
      pin: PIN,
      scope: ['session.join'],
      exp: NOW / 1000 + 120,
    });
    expect(verified.claims.jti).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('refuses claims a verifier would refuse', async () => {
    const key = await generateTicketIssuerKey();
    for (const bad of [
      { issuer: '' },
      { subject: 'has space' },
      { audience: 'quote"d' },
      { endpoint: 'not a url' },
      { endpoint: 'https://user:pw@host/' },
      { endpoint: 'https://host/#frag' },
      { endpoint: 'https://host/#' },
      { endpoint: 'HTTPS://host' },
      { pin: 'short' },
      { scopes: ['a', 'a'] },
      { scopes: ['with space'] },
      { lifetimeSeconds: 0 },
      { lifetimeSeconds: 1.5 },
      { lifetimeSeconds: 31 * 24 * 3600 },
      { ticketId: 'back\\slash' },
    ])
      await expect(
        issueTicket(input(bad), key),
        JSON.stringify(bad),
      ).rejects.toThrow(TypeError);
  });

  it('refuses an issuer key whose public half does not match', async () => {
    const a = await generateTicketIssuerKey();
    const b = await generateTicketIssuerKey();
    await expect(
      ticketIssuerKey({ ...a.privateKey, x: b.publicKey.x }),
    ).rejects.toThrow(/matches its d/);
    expect((await ticketIssuerKey(a.privateKey)).kid).toBe(a.kid);
  });
});

describe('a verifier holds public keys only', () => {
  it('refuses a private key in its key set', async () => {
    const key = await generateTicketIssuerKey();
    const ticket = await issueTicket(input(), key);
    await expect(
      verifyTicket(ticket, {
        issuer: 'cloud:main',
        audience: 'endpoint:a',
        keys: [key.privateKey],
        now: NOW,
      }),
    ).rejects.toThrow(/public keys only/);
    expect(() => ticketPublicKey(key.privateKey)).toThrow(TypeError);
  });

  it('cannot sign with what it holds', async () => {
    const key = await generateTicketIssuerKey();
    await expect(
      issueTicket(input(), {
        publicKey: key.publicKey,
        kid: key.kid,
        // A verifier only has the public members.
        privateKey: key.publicKey as never,
      }),
    ).rejects.toThrow(TypeError);
  });

  it("refuses a ticket an attacker signed with their own key under the issuer's id", async () => {
    const issuer = await generateTicketIssuerKey();
    const attacker = await generateTicketIssuerKey();
    // The header names the issuer's key; the signature is the attacker's.
    const forged = await issueTicket(input(), {
      ...attacker,
      publicKey: issuer.publicKey,
    });
    expect(
      await code(
        verifyTicket(forged, {
          issuer: 'cloud:main',
          audience: 'endpoint:a',
          keys: [issuer.publicKey],
          now: NOW,
        }),
      ),
    ).toBe('bad_signature');
  });
});

describe('refusals', () => {
  it('names expiry, the wrong endpoint and a missing scope', async () => {
    const key = await generateTicketIssuerKey();
    const ticket = await issueTicket(input(), key);
    const options = {
      issuer: 'cloud:main',
      audience: 'endpoint:a',
      keys: [key.publicKey],
      now: NOW,
    };
    expect(
      await code(verifyTicket(ticket, { ...options, now: NOW + 180_000 })),
    ).toBe('expired');
    expect(
      await code(verifyTicket(ticket, { ...options, audience: 'endpoint:b' })),
    ).toBe('wrong_audience');
    expect(
      await code(
        verifyTicket(ticket, { ...options, requiredScopes: ['session.admin'] }),
      ),
    ).toBe('missing_scope');
    expect(await code(verifyTicket('x.y.z', options))).toBe('malformed');
    expect(await code(verifyTicket('a'.repeat(9000), options))).toBe(
      'malformed',
    );
  });

  it('checks its own options', async () => {
    const key = await generateTicketIssuerKey();
    const ticket = await issueTicket(input(), key);
    const options = {
      issuer: 'cloud:main',
      audience: 'endpoint:a',
      keys: [key.publicKey],
      now: NOW,
    };
    await expect(
      verifyTicket(ticket, { ...options, keys: [] }),
    ).rejects.toThrow(TypeError);
    await expect(
      verifyTicket(ticket, { ...options, clockSkewSeconds: 301 }),
    ).rejects.toThrow(TypeError);
    await expect(
      verifyTicket(ticket, { ...options, maxLifetimeSeconds: 0 }),
    ).rejects.toThrow(TypeError);
  });
});

describe('reading without verifying', () => {
  it('returns the claims of a ticket from a trusted channel and still checks time', async () => {
    const key = await generateTicketIssuerKey();
    const ticket = await issueTicket(input(), key);
    expect(readTicketUnverified(ticket, { now: NOW }).ep).toBe(
      'wss://edge-3.example.net/live',
    );
    expect(() => readTicketUnverified(ticket, { now: NOW + 600_000 })).toThrow(
      expect.objectContaining({ code: 'expired' }),
    );
  });
});

describe('pins', () => {
  it('compares exactly', () => {
    expect(pinsEqual(PIN, PIN)).toBe(true);
    expect(pinsEqual(PIN, `${PIN.slice(0, -1)}h`)).toBe(false);
    expect(pinsEqual(PIN, PIN.slice(1))).toBe(false);
  });
});
