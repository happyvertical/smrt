import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPhoneAccess, loadLanIdentity } from '../lan/index.js';
import { relayRegistrationKey, remoteDesktopId } from './key.js';

const LABEL = 'smrt-service-account-desktop-claim-v1';
const ORIGIN = 'https://account.example';
const encode = (...lines: string[]) =>
  new TextEncoder().encode(lines.join('\n'));
const folder = () => mkdtemp(join(tmpdir(), 'smrt-relay-key-'));

/** The public key as a service rebuilds it. */
function serviceKey(publicKey: string) {
  const der = Buffer.concat([
    Buffer.from('302a300506032b6570032100', 'hex'),
    Buffer.from(publicKey, 'base64url'),
  ]);
  return {
    id: createHash('sha256').update(der).digest('base64url'),
    key: createPublicKey({ key: der, format: 'der', type: 'spki' }),
  };
}

describe('relayRegistrationKey', () => {
  it('signs the claim a service checks, for the id at the relay', async () => {
    const identity = await loadLanIdentity({ directory: await folder() });
    const relay = await relayRegistrationKey(identity);
    const { id, key } = serviceKey(relay.publicKey);
    expect(relay.desktopId).toBe(id);
    expect(relay.desktopId).toBe(await remoteDesktopId(identity));
    const claim = encode(LABEL, ORIGIN, 'account-1', id);
    const signature = relay.sign(claim);
    expect(signature).toHaveLength(64);
    expect(verify(null, claim, key, signature)).toBe(true);
  });

  it('signs nothing else', async () => {
    const identity = await loadLanIdentity({ directory: await folder() });
    const { desktopId, sign } = await relayRegistrationKey(identity);
    const claim = encode(LABEL, ORIGIN, 'account-1', desktopId);
    const nonce = Buffer.alloc(32, 1).toString('base64url');
    const refused: Record<string, Uint8Array | string> = {
      'a relay challenge': encode(
        'smrt-access-relay-v1',
        'desktop-control',
        'wss://relay.example/',
        desktopId,
        nonce,
      ),
      nothing: encode(''),
      'text instead of bytes': Buffer.from(claim).toString(),
      'another label': encode('other-v1', ORIGIN, 'account-1', desktopId),
      'another desktop': encode(LABEL, ORIGIN, 'account-1', nonce),
      'an address with a path': encode(
        LABEL,
        `${ORIGIN}/x`,
        'account-1',
        desktopId,
      ),
      'a relay as origin': encode(
        LABEL,
        'wss://relay.example',
        'account-1',
        desktopId,
      ),
      'plain http': encode(
        LABEL,
        'http://account.example',
        'account-1',
        desktopId,
      ),
      'no account': encode(LABEL, ORIGIN, '', desktopId),
      'a hidden character': encode(LABEL, ORIGIN, 'a\r', desktopId),
      'a line more': encode(LABEL, ORIGIN, 'account-1', desktopId, ''),
      'a byte before': Buffer.concat([Buffer.from([0]), claim]),
      'too much': encode(LABEL, ORIGIN, 'a'.repeat(5_000), desktopId),
    };
    for (const [name, message] of Object.entries(refused))
      expect(() => sign(message as Uint8Array), name).toThrow(TypeError);
  });

  it('comes from phone access while it is off, without the private key', async () => {
    const options = {
      directory: await folder(),
      port: 0,
      handler: () => {},
      relay: { url: 'wss://relay.example/' },
    };
    const access = await createPhoneAccess(options);
    const relay = await access.relayRegistrationKey();
    expect(relay?.desktopId).toBe(await access.relayDesktopId());
    expect(Object.keys(relay ?? {}).sort()).toEqual([
      'desktopId',
      'publicKey',
      'sign',
    ]);
    const none = await createPhoneAccess({ ...options, relay: undefined });
    expect(await none.relayRegistrationKey()).toBeNull();
  });
});
