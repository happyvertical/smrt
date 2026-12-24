/**
 * Pairing tickets: what the desktop shows as a QR code and a phone trades,
 * once, for its durable credential.
 *
 * The signing key and the list of open tickets live in memory only, for as
 * long as phone access is on. A ticket is accepted only from the desk that
 * issued it, so after a restart an old one fails on its signature and no
 * record of used tickets has to survive on disk.
 */
import {
  encodeBase64url,
  generateTicketIssuerKey,
  issueTicket,
  TicketError,
  type TicketIssuerKey,
  verifyTicket,
} from '@happyvertical/smrt-connection-ticket';
import type { PairedBy } from './devices.js';
import { capEndpoints } from './endpoints.js';

/** The scope a pairing ticket carries. It grants pairing and nothing else. */
export const LAN_PAIRING_SCOPE = 'smrt.lan.pair';
/** How long a pairing ticket lives unless told otherwise. */
export const DEFAULT_PAIRING_LIFETIME_SECONDS = 5 * 60;
export const MAX_PAIRING_LIFETIME_SECONDS = 15 * 60;

/** Issuer and verifier share a clock; this only covers it being stepped. */
const CLOCK_STEP_SECONDS = 5;
const MAX_OPEN_TICKETS = 32;

/** A pairing ticket to show as a QR code (encode `ticket` as is). */
export interface PairingTicket {
  readonly ticket: string;
  /** Where the phone connects, best first: exactly what the ticket carries. */
  readonly endpoints: readonly string[];
  /** ISO time after which the ticket is refused. */
  readonly expiresAt: string;
}

export type PairingErrorCode =
  | 'pairing_ticket_invalid'
  | 'pairing_ticket_expired'
  | 'pairing_ticket_used';

export class PairingError extends Error {
  readonly code: PairingErrorCode;

  constructor(code: PairingErrorCode, options?: { cause?: unknown }) {
    super(
      code === 'pairing_ticket_expired'
        ? 'This pairing code has expired. Show a new one on the computer.'
        : code === 'pairing_ticket_used'
          ? 'This pairing code was already used. Show a new one on the computer.'
          : 'This pairing code is not valid for this computer.',
      options,
    );
    this.name = 'PairingError';
    this.code = code;
  }
}

/** The id pairing tickets name as issuer and audience: this desktop's key. */
export function lanDesktopId(pin: string): string {
  return `smrt-desktop:${pin}`;
}

/**
 * Build the signed ticket for a list of endpoints. The ONLY place a pairing
 * ticket is constructed. It carries every endpoint, in order.
 */
async function signPairingTicket(
  endpoints: readonly string[],
  claims: {
    readonly pin: string;
    readonly id: string;
    readonly lifetimeSeconds: number;
    readonly now: number;
  },
  key: TicketIssuerKey,
): Promise<string> {
  if (endpoints.length === 0) {
    throw new TypeError('a pairing ticket needs at least one endpoint');
  }
  return issueTicket(
    {
      issuer: lanDesktopId(claims.pin),
      subject: 'phone',
      audience: lanDesktopId(claims.pin),
      endpoints: [...endpoints],
      pin: claims.pin,
      scopes: [LAN_PAIRING_SCOPE],
      lifetimeSeconds: claims.lifetimeSeconds,
      now: claims.now,
      ticketId: claims.id,
    },
    key,
  );
}

export interface PairingDesk {
  /** Too many endpoints for a ticket are cut by `capEndpoints`. */
  issue(options: {
    readonly endpoints: readonly string[];
    readonly lifetimeSeconds?: number;
    /** Kept here, never in the ticket; `redeem` hands it to `pair`. */
    readonly pairedBy?: PairedBy | null;
  }): Promise<PairingTicket>;
  /**
   * Verify a ticket, spend it, and run `pair`. A ticket is spent before
   * `pair` starts, so of two simultaneous uses one is refused; if `pair`
   * fails the ticket becomes usable again. Throws {@link PairingError}.
   */
  redeem<T>(
    ticket: string,
    pair: (pairedBy: PairedBy | null) => Promise<T>,
  ): Promise<T>;
}

export async function createPairingDesk(options: {
  /** The LAN identity's pin. */
  readonly pin: string;
  readonly now?: () => number;
  /** Defaults to a new key that never leaves this process. */
  readonly key?: TicketIssuerKey;
}): Promise<PairingDesk> {
  const now = options.now ?? Date.now;
  const key = options.key ?? (await generateTicketIssuerKey());
  const id = lanDesktopId(options.pin);
  /** Ticket id to its expiry (ms), whether it was spent, and whose it is. */
  const open = new Map<
    string,
    { until: number; used: boolean; pairedBy: PairedBy | null }
  >();

  return {
    async issue({
      endpoints,
      lifetimeSeconds = DEFAULT_PAIRING_LIFETIME_SECONDS,
      pairedBy = null,
    }) {
      if (
        !Number.isInteger(lifetimeSeconds) ||
        lifetimeSeconds < 1 ||
        lifetimeSeconds > MAX_PAIRING_LIFETIME_SECONDS
      ) {
        throw new TypeError(
          `a pairing ticket lives from 1 to ${MAX_PAIRING_LIFETIME_SECONDS} seconds`,
        );
      }
      const issuedAt = now();
      const ticketId = encodeBase64url(
        globalThis.crypto.getRandomValues(new Uint8Array(16)),
      );
      const carried = capEndpoints(endpoints);
      const ticket = await signPairingTicket(
        carried,
        { pin: options.pin, id: ticketId, lifetimeSeconds, now: issuedAt },
        key,
      );
      const expiresAt = (Math.floor(issuedAt / 1000) + lifetimeSeconds) * 1000;
      for (const [known, entry] of open) {
        if (entry.until + CLOCK_STEP_SECONDS * 1000 <= issuedAt) {
          open.delete(known);
        }
      }
      // Oldest first: a screen that keeps refreshing its code retires them.
      for (const known of open.keys()) {
        if (open.size < MAX_OPEN_TICKETS) break;
        open.delete(known);
      }
      open.set(ticketId, { until: expiresAt, used: false, pairedBy });
      return Object.freeze({
        ticket,
        endpoints: Object.freeze(carried),
        expiresAt: new Date(expiresAt).toISOString(),
      });
    },

    async redeem(ticket, pair) {
      let ticketId: string;
      try {
        const { claims } = await verifyTicket(ticket, {
          issuer: id,
          audience: id,
          keys: [key.publicKey],
          requiredScopes: [LAN_PAIRING_SCOPE],
          maxLifetimeSeconds: MAX_PAIRING_LIFETIME_SECONDS,
          clockSkewSeconds: CLOCK_STEP_SECONDS,
          now: now(),
        });
        ticketId = claims.jti;
      } catch (error) {
        if (!(error instanceof TicketError)) throw error;
        throw new PairingError(
          error.code === 'expired'
            ? 'pairing_ticket_expired'
            : 'pairing_ticket_invalid',
          { cause: error },
        );
      }
      const entry = open.get(ticketId);
      if (!entry) throw new PairingError('pairing_ticket_invalid');
      if (entry.used) throw new PairingError('pairing_ticket_used');
      entry.used = true;
      try {
        return await pair(entry.pairedBy);
      } catch (error) {
        entry.used = false;
        throw error;
      }
    },
  };
}
