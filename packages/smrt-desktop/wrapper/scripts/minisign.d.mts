import type { KeyObject } from 'node:crypto';

export function parsePublicKey(pubkey: string): {
  keyId: Uint8Array;
  publicKey: KeyObject;
};
