import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os';

/**
 * The `https://` endpoint of the LAN listener on each of this machine's
 * external interface addresses, in the exact form a connection ticket's
 * `ep` takes. Loopback, link-local IPv6 (it needs a zone the URL cannot
 * carry) and internal addresses are left out.
 */
export function lanEndpoints(
  port: number,
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): string[] {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('the LAN port must be an integer from 1 to 65535');
  }
  const endpoints = new Set<string>();
  for (const addresses of Object.values(interfaces)) {
    for (const info of addresses ?? []) {
      if (info.internal) continue;
      const family = String(info.family);
      if (family === 'IPv4' || family === '4') {
        endpoints.add(new URL(`https://${info.address}:${port}/`).href);
      } else if (family === 'IPv6' || family === '6') {
        if (/^fe[89ab]/i.test(info.address) || info.address.includes('%')) {
          continue;
        }
        endpoints.add(new URL(`https://[${info.address}]:${port}/`).href);
      }
    }
  }
  return [...endpoints];
}
