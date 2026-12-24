import { BlockList, isIP } from 'node:net';
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os';
import {
  MAX_TICKET_ENDPOINTS,
  parseRelayEndpoint,
} from '@happyvertical/smrt-connection-ticket';

type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** Tailscale's ranges: CGNAT (RFC 6598) for IPv4, its own ULA for IPv6. */
const TAILNET = new BlockList();
TAILNET.addSubnet('100.64.0.0', 10, 'ipv4');
TAILNET.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');

/** Addresses that mean "this machine", "any" or need a zone. */
const UNREACHABLE = new BlockList();
UNREACHABLE.addSubnet('0.0.0.0', 8, 'ipv4');
UNREACHABLE.addSubnet('127.0.0.0', 8, 'ipv4');
UNREACHABLE.addAddress('::', 'ipv6');
UNREACHABLE.addAddress('::1', 'ipv6');
UNREACHABLE.addSubnet('fe80::', 10, 'ipv6');

function listed(list: BlockList, address: string): boolean {
  const family = isIP(address);
  return family !== 0 && list.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * True for an address Tailscale (or a compatible server) gives a device:
 * `100.64.0.0/10` or `fd7a:115c:a1e0::/48`. An internet provider can use the
 * IPv4 range too; such an address is then listed as a tailnet one, which
 * changes its place in a ticket and nothing else.
 */
export function isTailnetAddress(address: string): boolean {
  return listed(TAILNET, address);
}

/** The listener's endpoint at a host name or IP address, as a ticket has it. */
export function endpointAt(host: string, port: number): string {
  return new URL(`https://${isIP(host) === 6 ? `[${host}]` : host}:${port}/`)
    .href;
}

function interfaceEndpoints(port: number, interfaces: Interfaces) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('the LAN port must be an integer from 1 to 65535');
  }
  const lan = new Set<string>();
  const tailnet = new Set<string>();
  for (const { address, internal } of Object.values(interfaces).flatMap(
    (addresses) => addresses ?? [],
  )) {
    if (internal || address.includes('%') || listed(UNREACHABLE, address)) {
      continue;
    }
    (isTailnetAddress(address) ? tailnet : lan).add(endpointAt(address, port));
  }
  return { lan: [...lan], tailnet: [...tailnet] };
}

/**
 * The `https://` endpoint of the LAN listener on each of this machine's
 * external interface addresses, in the exact form a connection ticket
 * takes, tailnet addresses last. Loopback, link-local IPv6 (it needs a zone
 * the URL cannot carry) and internal addresses are left out.
 */
export function lanEndpoints(
  port: number,
  interfaces: Interfaces = networkInterfaces(),
): string[] {
  const { lan, tailnet } = interfaceEndpoints(port, interfaces);
  return [...lan, ...tailnet];
}

/** The part of {@link lanEndpoints} on a tailnet interface. */
export function tailnetEndpoints(
  port: number,
  interfaces: Interfaces = networkInterfaces(),
): string[] {
  return interfaceEndpoints(port, interfaces).tailnet;
}

/**
 * The host a person typed as this computer's tailnet name or address, in one
 * spelling; undefined when it is neither. Names are plain ASCII, with or
 * without dots (`my-mac`, `my-mac.example.ts.net`); no scheme, port or path.
 */
export function parseTailnetHost(input: string): string | undefined {
  const text = input.trim().replace(/^\[(.*)\]$/, '$1');
  if (isIP(text)) {
    if (text.includes('%') || listed(UNREACHABLE, text)) return undefined;
    // One spelling, so it equals the address an interface reports.
    return new URL(endpointAt(text, 1)).hostname.replace(/^\[(.*)\]$/, '$1');
  }
  const name = text.replace(/\.$/, '').toLowerCase();
  if (
    name.length > 253 ||
    !name
      .split('.')
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    /(?:^|\.)localhost$/.test(name)
  ) {
    return undefined;
  }
  // `127.1` and `0x7f.1` look like names and are addresses.
  return URL.parse(`https://${name}/`)?.hostname === name ? name : undefined;
}

/** What the listener bound to `host` can be reached at, best first. */
export function boundEndpoints(
  port: number,
  host: string | undefined,
  tailnetHost: string | null,
  interfaces: Interfaces = networkInterfaces(),
): { lan: string[]; tailnet: string[] } {
  const { lan, tailnet } = interfaceEndpoints(port, interfaces);
  let covers = (_endpoint: string) => true;
  let named = tailnetHost === null ? [] : [endpointAt(tailnetHost, port)];
  if (host === '0.0.0.0') {
    covers = (endpoint) => !endpoint.startsWith('https://[');
    named = named.filter(covers);
  } else if (host !== undefined && host !== '::') {
    const bound = endpointAt(host, port);
    covers = (endpoint) => endpoint === bound;
    // A name cannot be compared, but it can only mean a tailnet address.
    named = named.filter(
      (endpoint) =>
        covers(endpoint) ||
        (isTailnetAddress(host) && isIP(tailnetHost ?? '') === 0),
    );
  }
  return {
    lan: lan.filter(
      (endpoint) => covers(endpoint) && !named.includes(endpoint),
    ),
    tailnet: [...new Set([...named, ...tailnet.filter(covers)])],
  };
}

/** An IP address outside the tailnet ranges. */
function isLanEndpoint(endpoint: string): boolean {
  if (parseRelayEndpoint(endpoint)) return false;
  const host = URL.parse(endpoint)?.hostname.replace(/^\[(.*)\]$/, '$1') ?? '';
  return isIP(host) !== 0 && !isTailnetAddress(host);
}

/**
 * At most as many endpoints as a ticket carries, in the order given. When
 * there are too many, the last LAN addresses go first, down to one, then the
 * last of the other direct ones. A relay goes only if there is nothing else.
 */
export function capEndpoints(
  endpoints: readonly string[],
  isLan: (endpoint: string) => boolean = isLanEndpoint,
): string[] {
  const kept = [...new Set(endpoints)];
  const dropLast = (
    droppable: (endpoint: string) => boolean,
    least: number,
  ) => {
    while (
      kept.length > MAX_TICKET_ENDPOINTS &&
      kept.filter(droppable).length > least
    ) {
      kept.splice(kept.findLastIndex(droppable), 1);
    }
  };
  dropLast(isLan, 1);
  dropLast((endpoint) => !isLan(endpoint) && !parseRelayEndpoint(endpoint), 0);
  dropLast(() => true, 0);
  return kept;
}
