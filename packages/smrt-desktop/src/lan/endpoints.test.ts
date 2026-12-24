import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  boundEndpoints,
  capEndpoints,
  isTailnetAddress,
  lanEndpoints,
  parseTailnetHost,
  tailnetEndpoints,
} from './endpoints.js';

function info(
  address: string,
  family: 'IPv4' | 'IPv6',
  internal = false,
): NetworkInterfaceInfo {
  return {
    address,
    family,
    internal,
    netmask: '',
    mac: '00:00:00:00:00:00',
    cidr: null,
    ...(family === 'IPv6' ? { scopeid: 0 } : {}),
  } as NetworkInterfaceInfo;
}

describe('lanEndpoints', () => {
  it('lists external IPv4 and global IPv6 addresses as ticket endpoints', () => {
    const endpoints = lanEndpoints(8443, {
      lo: [info('127.0.0.1', 'IPv4', true), info('::1', 'IPv6', true)],
      eth0: [
        info('192.168.1.20', 'IPv4'),
        info('fe80::1c2b:3cff:fe4d:5e6f', 'IPv6'),
        info('fd12:3456:789a:1::0020', 'IPv6'),
      ],
      wlan0: [info('192.168.1.20', 'IPv4'), info('10.0.0.7', 'IPv4')],
    });
    expect(endpoints).toEqual([
      'https://192.168.1.20:8443/',
      'https://[fd12:3456:789a:1::20]:8443/',
      'https://10.0.0.7:8443/',
    ]);
    for (const endpoint of endpoints) {
      expect(new URL(endpoint).href).toBe(endpoint);
    }
  });

  it('needs a real port', () => {
    expect(() => lanEndpoints(0, {})).toThrow(TypeError);
    expect(() => lanEndpoints(70000, {})).toThrow(TypeError);
  });
});

const interfaces = {
  utun4: [
    info('100.101.102.103', 'IPv4'),
    info('fe80::1', 'IPv6'),
    info('fd7a:115c:a1e0::1234:5678', 'IPv6'),
  ],
  en0: [info('192.168.1.20', 'IPv4'), info('fd12:3456:789a:1::20', 'IPv6')],
};
const lan = [
  'https://192.168.1.20:8443/',
  'https://[fd12:3456:789a:1::20]:8443/',
];
const tailnet = [
  'https://100.101.102.103:8443/',
  'https://[fd7a:115c:a1e0::1234:5678]:8443/',
];

describe('a tailnet interface', () => {
  it('is known by its address', () => {
    for (const address of [
      '100.64.0.0',
      '100.127.255.255',
      'fd7a:115c:a1e0::1',
      'FD7A:115C:A1E0:ab12::1',
    ])
      expect(isTailnetAddress(address), address).toBe(true);
    for (const address of [
      '100.63.255.255',
      '100.128.0.0',
      '10.0.0.1',
      'fd7a:115c:a1e1::1',
      'my-mac.example.ts.net',
      '',
    ])
      expect(isTailnetAddress(address), address).toBe(false);
  });

  it('is listed after the local network, whatever the order of interfaces', () => {
    expect(lanEndpoints(8443, interfaces)).toEqual([...lan, ...tailnet]);
    expect(tailnetEndpoints(8443, interfaces)).toEqual(tailnet);
  });
});

describe('parseTailnetHost', () => {
  it.each([
    ['my-mac', 'my-mac'],
    [' My-Mac.Example.ts.net. ', 'my-mac.example.ts.net'],
    ['100.101.102.103', '100.101.102.103'],
    ['[FD7A:115C:A1E0:0::1]', 'fd7a:115c:a1e0::1'],
    // Another server's own range.
    ['10.20.0.4', '10.20.0.4'],
  ])('reads %j', (typed, host) => {
    expect(parseTailnetHost(typed)).toBe(host);
  });

  it.each([
    '',
    'https://my-mac/',
    'my-mac:8443',
    'my-mac/path',
    'user@my-mac',
    'my mac',
    'my_mac',
    '-mac',
    'mac..net',
    'a'.repeat(64),
    'máquina',
    '127.0.0.1',
    '127.1',
    '0x7f.1',
    '::1',
    '::ffff:127.0.0.1',
    '0.0.0.0',
    'localhost',
    'app.localhost',
    'fe80::1',
    'fe80::1%en0',
  ])('refuses %j', (typed) => {
    expect(parseTailnetHost(typed)).toBeUndefined();
  });
});

describe('boundEndpoints', () => {
  const at = (host: string | undefined, name: string | null = null) =>
    boundEndpoints(8443, host, name, interfaces);

  it('covers every interface and the entered name by default', () => {
    for (const host of [undefined, '::'])
      expect(at(host, 'my-mac')).toEqual({
        lan,
        tailnet: ['https://my-mac:8443/', ...tailnet],
      });
    // An address both entered and detected is listed once.
    expect(at(undefined, '100.101.102.103').tailnet).toEqual(tailnet);
    expect(at(undefined, '192.168.1.20')).toEqual({
      lan: lan.slice(1),
      tailnet: ['https://192.168.1.20:8443/', ...tailnet],
    });
  });

  it('names only what a listener with an address can be reached at', () => {
    expect(at('0.0.0.0', 'my-mac')).toEqual({
      lan: lan.slice(0, 1),
      tailnet: ['https://my-mac:8443/', tailnet[0]],
    });
    expect(at('192.168.1.20', 'my-mac')).toEqual({
      lan: lan.slice(0, 1),
      tailnet: [],
    });
    expect(at('100.101.102.103', 'my-mac')).toEqual({
      lan: [],
      tailnet: ['https://my-mac:8443/', tailnet[0]],
    });
    expect(at('127.0.0.1', 'my-mac')).toEqual({ lan: [], tailnet: [] });
  });
});

describe('capEndpoints', () => {
  const relay = `relay+wss://relay.example/v1/desktops/${'A'.repeat(43)}`;
  const many = (prefix: string) =>
    Array.from({ length: 9 }, (_, i) => `https://${prefix}.${i}:1/`);

  it('drops the last LAN addresses, then tailnet ones, and the relay never', () => {
    const [home, tail] = [many('10.0.0'), many('100.64.0')];
    expect(capEndpoints([...home, relay])).toEqual([
      ...home.slice(0, 7),
      relay,
    ]);
    expect(capEndpoints([...home, ...tail, relay])).toEqual([
      ...home.slice(0, 1),
      ...tail.slice(0, 6),
      relay,
    ]);
    expect(capEndpoints([relay, relay])).toEqual([relay]);
  });
});
