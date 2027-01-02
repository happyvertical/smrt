import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import type { NativeRequest } from './media.js';
import { invalidReply, mobileApi, record, UUID } from './mobile-api.js';

export type { MobileRequestInit as PairedRequestInit } from './mobile-api.js';

/** Opaque reference to a native device credential and its desktop identity. */
export interface DesktopPairing {
  readonly pairingId: string;
  readonly pin: string;
}

function handle({ pairingId, pin }: DesktopPairing): DesktopPairing {
  if (
    typeof pairingId !== 'string' ||
    !UUID.test(pairingId) ||
    typeof pin !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(pin)
  ) {
    throw new TypeError('Invalid desktop pairing');
  }
  return { pairingId, pin };
}

/** Call approved API routes from an installed client. Pairing only admits the device. */
export function createPairedApi(bridge?: NativeRequest) {
  const { exchange, ...api } = mobileApi('paired', handle, bridge);
  return {
    ...api,
    async pair(
      text: string,
      name: string,
      signal?: AbortSignal,
    ): Promise<DesktopPairing> {
      const deviceName = name.trim();
      if (
        !deviceName ||
        deviceName.length > 128 ||
        /\p{Cc}/u.test(deviceName)
      ) {
        throw new TypeError('Invalid device name');
      }
      const ticket = text.replace(/\s+/gu, '');
      const claims = readTicketUnverified(ticket);
      if (!claims.scope.includes('smrt.lan.pair')) {
        throw new TypeError('Ticket cannot pair a phone');
      }
      const endpoints = ticketEndpoints(claims).filter((endpoint) => {
        const url = new URL(endpoint);
        return (
          (url.protocol === 'https:' || url.protocol === 'wss:') &&
          url.pathname === '/' &&
          !endpoint.includes('?')
        );
      });
      if (!endpoints.length) throw new TypeError('No direct desktop address');
      const pin = claims.pin;
      return exchange(
        'pair',
        { ticket, deviceName, endpoints, pin },
        signal,
        (value) => {
          const { pairingId } = record(value);
          if (typeof pairingId !== 'string' || !UUID.test(pairingId))
            invalidReply();
          return { pairingId, pin };
        },
        api.forget,
      );
    },
  };
}
