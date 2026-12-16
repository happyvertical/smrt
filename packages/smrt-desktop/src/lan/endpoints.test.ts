import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { lanEndpoints } from './endpoints.js';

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
