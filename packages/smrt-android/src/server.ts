import type { NativeRequest } from './media.js';
import { invalidReply, mobileApi, record, UUID } from './mobile-api.js';

export type { MobileRequestInit as ServerRequestInit } from './mobile-api.js';

interface ServerPin {
  readonly origin: string;
  readonly installation: string;
}

/** The Android handle identifies a confirmed installation, never a user. */
export interface ConfirmedServer extends ServerPin {
  /** Opaque local reference. The public descriptor's serverId is installation. */
  readonly serverId: string;
}

function pin({ origin, installation }: ServerPin): ServerPin {
  if (
    typeof origin !== 'string' ||
    origin.length > 512 ||
    !origin.startsWith('https://') ||
    new URL(origin).origin !== origin ||
    typeof installation !== 'string' ||
    !/^[\x21-\x7e]{1,256}$/.test(installation)
  ) {
    throw new TypeError('Invalid HTTPS server pin');
  }
  return { origin, installation };
}

function handle({
  origin,
  installation,
  serverId,
}: ConfirmedServer): ConfirmedServer {
  if (typeof serverId !== 'string' || !UUID.test(serverId)) {
    throw new TypeError('Invalid server handle');
  }
  return { ...pin({ origin, installation }), serverId };
}

/** Use from the trusted packaged client with createShellServerDiscovery. */
export function createServerApi(bridge?: NativeRequest) {
  const { exchange, ...api } = mobileApi('server', handle, bridge);

  // The discovery adapter accepts only the public metadata request. No
  // arbitrary paths, credentials or caller-supplied headers reach Android.
  const discoveryFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? new URL(input) : undefined;
    if (
      url?.protocol !== 'https:' ||
      url.origin.length > 512 ||
      input !== `${url.origin}/api/mobile/connection` ||
      init?.method !== 'GET' ||
      init.redirect !== 'error' ||
      init.credentials !== 'omit' ||
      init.body != null ||
      init.headers != null
    ) {
      throw new TypeError('Invalid server discovery request');
    }
    return exchange(
      'discover',
      { origin: url.origin },
      init.signal,
      (value) =>
        new Response(JSON.stringify(record(value)), {
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  };

  return {
    ...api,
    discoveryFetch,
    /** Ask Android to verify and confirm this pin before enabling API calls. */
    async confirm(
      candidate: ServerPin,
      signal?: AbortSignal,
    ): Promise<ConfirmedServer> {
      const identity = pin(candidate);
      return exchange(
        'confirm',
        identity,
        signal,
        (value) => {
          const { serverId } = record(value);
          if (typeof serverId !== 'string' || !UUID.test(serverId))
            invalidReply();
          return Object.freeze({ ...identity, serverId });
        },
        api.forget,
      );
    },
  };
}
