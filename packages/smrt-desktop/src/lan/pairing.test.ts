import {
  generateTicketIssuerKey,
  type IssueTicketInput,
  issueTicket,
  readTicketUnverified,
  relayEndpoint,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createPairingDesk,
  LAN_PAIRING_SCOPE,
  lanDesktopId,
  MAX_PAIRING_LIFETIME_SECONDS,
} from './pairing.js';

type Key = Awaited<ReturnType<typeof generateTicketIssuerKey>>;

type Changes = Pick<
  IssueTicketInput,
  'audience' | 'issuer' | 'scopes' | 'lifetimeSeconds'
>;

const pin = 'A'.repeat(43);
const endpoints = ['https://192.168.1.20:47110/', 'https://10.0.0.4:47110/'];
let key: Key;
beforeAll(async () => {
  key = await generateTicketIssuerKey();
});

describe('createPairingDesk', () => {
  it('issues a short-lived ticket naming every endpoint in order, the pin and the pairing scope only', async () => {
    const now = Date.UTC(2026, 0, 1);
    const desk = await createPairingDesk({ pin, now: () => now });
    const issued = await desk.issue({ endpoints });
    const claims = readTicketUnverified(issued.ticket, { now });
    expect(claims).toMatchObject({
      iss: lanDesktopId(pin),
      aud: lanDesktopId(pin),
      v: 2,
      pin,
      scope: [LAN_PAIRING_SCOPE],
    });
    expect(ticketEndpoints(claims)).toEqual(endpoints);
    expect(claims.exp - claims.iat).toBe(300);
    expect(issued.expiresAt).toBe(new Date(claims.exp * 1000).toISOString());
    expect(issued.endpoints).toEqual(endpoints);
    for (const lifetimeSeconds of [0, 1.5, MAX_PAIRING_LIFETIME_SECONDS + 1]) {
      await expect(desk.issue({ endpoints, lifetimeSeconds })).rejects.toThrow(
        TypeError,
      );
    }
    await expect(desk.issue({ endpoints: [] })).rejects.toThrow(TypeError);
  });

  it('keeps the tailnet and relay endpoints when there are too many addresses', async () => {
    const desk = await createPairingDesk({ pin });
    const lan = Array.from({ length: 9 }, (_, i) => `https://10.0.0.${i}:1/`);
    const others = [
      'https://100.101.102.103:1/',
      'https://my-mac.example.ts.net:1/',
      relayEndpoint({ relayUrl: 'wss://relay.example/', desktopId: pin }),
    ];
    const issued = await desk.issue({ endpoints: [...lan, ...others] });
    expect(issued.endpoints).toEqual([...lan.slice(0, 5), ...others]);
    expect(ticketEndpoints(readTicketUnverified(issued.ticket))).toEqual(
      issued.endpoints,
    );
  });

  it('accepts a ticket once, also when two phones present it together', async () => {
    const desk = await createPairingDesk({ pin });
    const { ticket } = await desk.issue({ endpoints });
    const pair = vi.fn(async () => 'paired');
    const results = await Promise.allSettled([
      desk.redeem(ticket, pair),
      desk.redeem(ticket, pair),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    await expect(desk.redeem(ticket, pair)).rejects.toMatchObject({
      code: 'pairing_ticket_used',
    });
    expect(pair).toHaveBeenCalledTimes(1);
  });

  it('lets a ticket be used again when pairing itself failed', async () => {
    const desk = await createPairingDesk({ pin });
    const { ticket } = await desk.issue({ endpoints });
    await expect(
      desk.redeem(ticket, () => Promise.reject(new Error('disk full'))),
    ).rejects.toThrow('disk full');
    expect(await desk.redeem(ticket, async () => 'paired')).toBe('paired');
  });

  it('refuses an expired ticket', async () => {
    let now = Date.UTC(2026, 0, 1);
    const desk = await createPairingDesk({ pin, now: () => now });
    const { ticket } = await desk.issue({ endpoints, lifetimeSeconds: 60 });
    now += 66_000;
    await expect(desk.redeem(ticket, async () => 1)).rejects.toMatchObject({
      code: 'pairing_ticket_expired',
    });
  });

  it.each<[string, Partial<Changes>, string]>([
    ['for another desktop', { audience: 'smrt-desktop:x' }, 'wrong_audience'],
    ['from another issuer', { issuer: 'https://cloud.test' }, 'wrong_issuer'],
    ['without the pairing scope', { scopes: ['read'] }, 'missing_scope'],
    ['that lives too long', { lifetimeSeconds: 3600 }, 'lifetime_too_long'],
  ])('refuses a ticket %s, even with a good signature', async (_, change, cause) => {
    const desk = await createPairingDesk({ pin, key });
    const ticket = await issueTicket(
      {
        issuer: lanDesktopId(pin),
        subject: 'phone',
        audience: lanDesktopId(pin),
        endpoint: endpoints[0] as string,
        pin,
        scopes: [LAN_PAIRING_SCOPE],
        lifetimeSeconds: 60,
        ...change,
      },
      key,
    );
    const pair = vi.fn(async () => 1);
    await expect(desk.redeem(ticket, pair)).rejects.toMatchObject({
      code: 'pairing_ticket_invalid',
      cause: { code: cause },
    });
    expect(pair).not.toHaveBeenCalled();
  });

  it('refuses a well-signed ticket it did not issue itself', async () => {
    const issuing = await createPairingDesk({ pin, key });
    const other = await createPairingDesk({ pin, key });
    const { ticket } = await issuing.issue({ endpoints });
    await expect(other.redeem(ticket, async () => 1)).rejects.toMatchObject({
      code: 'pairing_ticket_invalid',
    });
  });

  it('refuses a ticket from before a restart, because the key is gone', async () => {
    const { ticket } = await (await createPairingDesk({ pin })).issue({
      endpoints,
    });
    const restarted = await createPairingDesk({ pin });
    await expect(restarted.redeem(ticket, async () => 1)).rejects.toMatchObject(
      { code: 'pairing_ticket_invalid', cause: { code: 'unknown_key' } },
    );
  });

  it('retires the oldest open tickets of a screen that keeps refreshing', async () => {
    const desk = await createPairingDesk({ pin });
    const first = await desk.issue({ endpoints });
    let last = first;
    for (let i = 0; i < 32; i++) last = await desk.issue({ endpoints });
    await expect(
      desk.redeem(first.ticket, async () => 1),
    ).rejects.toMatchObject({ code: 'pairing_ticket_invalid' });
    expect(await desk.redeem(last.ticket, async () => 1)).toBe(1);
  });
});
