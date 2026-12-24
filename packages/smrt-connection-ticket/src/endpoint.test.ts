import { describe, expect, it } from 'vitest';
import { parseRelayEndpoint, relayEndpoint } from './endpoint.js';
import { generateTicketIssuerKey } from './keys.js';
import {
  issueTicket,
  MAX_TICKET_ENDPOINTS,
  readTicketUnverified,
  ticketEndpoints,
  verifyTicket,
} from './ticket.js';

const DESKTOP = 'A'.repeat(43);
const RELAY = `relay+wss://relay.example/v1/desktops/${DESKTOP}`;
const LAN = 'https://192.168.1.20:8443/';

const base = {
  issuer: 'desktop:1',
  subject: 'phone',
  audience: 'desktop:1',
  pin: DESKTOP,
  scopes: ['pair'],
  lifetimeSeconds: 300,
};

describe('relay endpoints', () => {
  it('round-trips the relay URL and the desktop id', () => {
    for (const relayUrl of [
      'wss://relay.example/',
      'wss://relay.example:8443/',
      'wss://relay.example/remote/',
    ]) {
      const endpoint = relayEndpoint({ relayUrl, desktopId: DESKTOP });
      expect(parseRelayEndpoint(endpoint)).toEqual({
        relayUrl,
        desktopId: DESKTOP,
      });
    }
    expect(
      relayEndpoint({ relayUrl: 'wss://relay.example/', desktopId: DESKTOP }),
    ).toBe(RELAY);
  });

  it('refuses a relay URL that has a second spelling or is not wss', () => {
    for (const relayUrl of [
      'ws://relay.example/',
      'https://relay.example/',
      'wss://relay.example',
      'wss://RELAY.example/',
      'wss://relay.example:443/',
      'wss://relay.example/a/../',
      'wss://relay.example/remote',
      'wss://relay.example/?/',
      'wss://me@relay.example/',
      'wss://relay.example/#/',
    ])
      expect(
        () => relayEndpoint({ relayUrl, desktopId: DESKTOP }),
        relayUrl,
      ).toThrow(TypeError);
    for (const desktopId of ['', 'A'.repeat(42), `${'A'.repeat(42)}B`])
      expect(() =>
        relayEndpoint({ relayUrl: 'wss://relay.example/', desktopId }),
      ).toThrow(TypeError);
  });
});

describe('version 2 tickets', () => {
  it('carry ordered endpoints under one pin', async () => {
    const key = await generateTicketIssuerKey();
    const endpoints = [LAN, 'https://100.64.0.7:8443/', RELAY];
    const ticket = await issueTicket({ ...base, endpoints }, key);
    const { claims } = await verifyTicket(ticket, {
      issuer: base.issuer,
      audience: base.audience,
      keys: [key.publicKey],
    });
    expect(claims.v).toBe(2);
    expect(ticketEndpoints(claims)).toEqual(endpoints);
    expect(ticketEndpoints(readTicketUnverified(ticket))).toEqual(endpoints);
  });

  it('are not needed for one endpoint: version 1 is still issued and read', async () => {
    const key = await generateTicketIssuerKey();
    const ticket = await issueTicket({ ...base, endpoint: LAN }, key);
    const claims = readTicketUnverified(ticket);
    expect(claims.v).toBe(1);
    expect(ticketEndpoints(claims)).toEqual([LAN]);
  });

  it('refuse to be issued with a bad endpoint list', async () => {
    const key = await generateTicketIssuerKey();
    const many = Array.from(
      { length: MAX_TICKET_ENDPOINTS + 1 },
      (_, i) => `https://10.0.0.${i}/`,
    );
    for (const endpoints of [
      [],
      [LAN, LAN],
      many,
      ['relay+wss://relay.example/'],
      [`relay+https://relay.example/v1/desktops/${DESKTOP}`],
    ])
      await expect(
        issueTicket({ ...base, endpoints }, key),
        JSON.stringify(endpoints),
      ).rejects.toThrow(TypeError);
    // Each is allowed alone; together they exceed the ticket length.
    const long = many
      .slice(0, 5)
      .map((endpoint) => `${endpoint}${'a'.repeat(2000)}`);
    await expect(
      issueTicket({ ...base, endpoints: long }, key),
    ).rejects.toThrow(/longer than/);
    await expect(
      issueTicket({ ...base, endpoint: LAN, endpoints: [LAN] } as never, key),
    ).rejects.toThrow(TypeError);
  });
});
