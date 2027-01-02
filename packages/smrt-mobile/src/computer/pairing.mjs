/**
 * The pairing with one computer: trading a scanned or pasted ticket for the
 * credential, and the owner-only file that keeps it.
 */
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import { ComputerAgent, createDialer } from './dial.mjs';
import { exchange } from './exchange.mjs';

const FILE = 'pairing.json';
const PAIRING_SCOPE = 'smrt.lan.pair';
const CREDENTIAL = /^[\x21-\x7e]{16,512}$/;
const ANSWER_TIMEOUT_MS = 20_000;

/**
 * Why pairing failed, as a code the app translates:
 * `code_unreadable`, `code_expired`, `code_used`, `code_invalid`,
 * `computer_offline` or `pairing_failed`.
 */
export class PairingError extends Error {
  constructor(code, options) {
    super(code, options);
    this.code = code;
  }
}

function valid(value) {
  return (
    value?.v === 1 &&
    Array.isArray(value.endpoints) &&
    value.endpoints.length > 0 &&
    value.endpoints.every((endpoint) => typeof endpoint === 'string') &&
    typeof value.pin === 'string' &&
    typeof value.credential === 'string' &&
    CREDENTIAL.test(value.credential)
  );
}

export function createPairingStore(directory) {
  const path = join(directory, FILE);
  return {
    /** Null when there is none, or when the file cannot be used. */
    read() {
      try {
        const value = JSON.parse(readFileSync(path, 'utf8'));
        return valid(value) ? value : null;
      } catch {
        return null;
      }
    },
    /** Whole or not at all, and readable by this app only. */
    write(pairing) {
      const partial = `${path}.${randomBytes(6).toString('hex')}.partial`;
      try {
        const file = openSync(
          partial,
          constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
          0o600,
        );
        try {
          writeSync(file, JSON.stringify(pairing));
          fsyncSync(file);
        } finally {
          closeSync(file);
        }
        renameSync(partial, path);
      } catch (error) {
        rmSync(partial, { force: true });
        throw error;
      }
    },
    clear() {
      rmSync(path, { force: true });
    },
  };
}

function readCode(text) {
  try {
    // A pasted code may be broken over lines.
    const claims = readTicketUnverified(String(text).replace(/\s+/g, ''));
    if (!claims.scope.includes(PAIRING_SCOPE)) throw new Error('other scope');
    return claims;
  } catch (cause) {
    throw new PairingError('code_unreadable', { cause });
  }
}

const REFUSALS = {
  pairing_ticket_expired: 'code_expired',
  pairing_ticket_used: 'code_used',
  pairing_ticket_invalid: 'code_invalid',
};

/**
 * Trade a ticket for this phone's credential. The ticket is sent only to a
 * computer that holds the key it names. Returns what the store keeps.
 */
export async function redeem({ text, deviceName, dialerOptions }) {
  const claims = readCode(text);
  const endpoints = ticketEndpoints(claims);
  const dialer = createDialer({ ...dialerOptions, endpoints, pin: claims.pin });
  const agent = new ComputerAgent(dialer);
  try {
    const body = JSON.stringify({
      ticket: String(text).replace(/\s+/g, ''),
      deviceName,
    });
    const response = await exchange({
      agent,
      method: 'POST',
      path: '/api/mobile/pair',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    const timer = setTimeout(() => response.destroy(), ANSWER_TIMEOUT_MS);
    const answer = await json(response).finally(() => clearTimeout(timer));
    if (response.statusCode !== 200)
      throw new PairingError(REFUSALS[answer?.code] ?? 'pairing_failed');
    const pairing = {
      v: 1,
      endpoints,
      pin: claims.pin,
      credential: answer.accessToken,
      pairedAt: answer.device?.pairedAt,
    };
    if (!valid(pairing)) throw new PairingError('pairing_failed');
    return pairing;
  } catch (error) {
    if (error instanceof PairingError) throw error;
    throw new PairingError(
      error?.code === 'computer_offline' ? 'computer_offline' : 'pairing_failed',
      { cause: error },
    );
  } finally {
    dialer.close();
    agent.destroy();
  }
}
