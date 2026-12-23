import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_RELAY_LIMITS, resolveLimits } from './limits.js';
import {
  type AccessRelay,
  type AccessRelayOptions,
  createAccessRelay,
} from './relay.js';

const SPARE_CONNECTIONS = 256;

export interface StartAccessRelayOptions extends AccessRelayOptions {
  /** The port to listen on; 0 picks a free one. */
  readonly port: number;
  /** The address to bind; by default every interface. */
  readonly host?: string;
}

export interface RunningAccessRelay {
  readonly relay: AccessRelay;
  readonly server: Server;
  readonly port: number;
  close(): Promise<void>;
}

/**
 * Run the relay on a plain HTTP listener. TLS for the relay's own name ends
 * in front of it (a load balancer or reverse proxy); `GET /healthz` answers
 * 200 for it.
 */
export async function startAccessRelay(
  options: StartAccessRelayOptions,
): Promise<RunningAccessRelay> {
  const relay = createAccessRelay(options);
  const server = createServer({
    headersTimeout: 10_000,
    requestTimeout: 10_000,
    keepAliveTimeout: 5_000,
    maxHeaderSize: 8_192,
    // How often the timeouts above are enforced.
    connectionsCheckingInterval: 5_000,
  });
  // The relay counts upgraded sockets. This also bounds those that never ask
  // for anything, with some room for health checks and refusals.
  server.maxConnections =
    resolveLimits(DEFAULT_RELAY_LIMITS, options.limits).maxSockets +
    SPARE_CONNECTIONS;
  relay.attach(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: options.port, host: options.host }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return {
    relay,
    server,
    port: (server.address() as AddressInfo).port,
    close: async () => {
      const closed = new Promise<void>((resolve) =>
        server.close(() => resolve()),
      );
      relay.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
