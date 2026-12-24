/**
 * Snapshot format 1 (HVSF v1) as releases before #4811 wrote it. Production
 * code only reads it, so the writer lives here.
 */

import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sealVaultSnapshot } from '@happyvertical/encryption/vault-snapshot';
import {
  VAULT_SYNC_FILE,
  vaultManifestDigest,
} from '@happyvertical/smrt-app-runtime';
import type { SnapshotChain, SnapshotSealingKey } from '../snapshot-framing.js';

/**
 * A data root (`note.txt`, `assets/a.bin`) sealed by the unchanged writer of
 * the last release with format 1, for `account-1` / `device-1`, sequence 7,
 * with the key of `backup-test-support.ts`.
 */
export const RELEASED_V1_SNAPSHOT = Buffer.from(
  [
    'SFZTRgEBAAgAAAAAAAAAAQAAAAAAAAAHq6urq6urq6urq6urq6urq0Utk86DlAAs/D2Jbzz5CH',
    '0AABAAAAAAAQAAAAAAAABRZGV2aWNlLTEAAAEnSFZTRQEBAKurq6urq6urq6urq6urq6tedAKq',
    'u2rJpyrvCU1IzdKvDJqQKPC41JBZ3fTDOtLpKhlmPpMBIzE9zk0Rq52QzlrQY2GfxY13z1FWzA',
    'tVa30qLParP4EiHxytueVQWjlAxRNqUcLD0B0INmQXvBB74UpBqgNmG2gFALklb430Gcw/klE6',
    'TRnAoA8CsAVMxW8UKWv18kHfs0bqgnRROHraOGzOEdD853yb4MXXOH3hYfiLOijXVI2dMDH7va',
    'tfdc8fBIVm2S/J+NYcQsopZVZ2XMaRqr/DpIQsYFynxZKJRYgo9FHTlRV1j0ZjJ+NcVrKkjn7k',
    'WjWY/+3GpPPZLWWIzycqov4/PibHYrlQ11Khhf+egLQ8+TUnLeNIox07xDrk2gAAAP5IVlNFAQ',
    'EAq6urq6urq6urq6urq6urq2hUxlEaa9RW8i6fq3vWtLqsrcpzGnNYs7o57fYEgRvdNSOfx+/x',
    'MnQqtGxie0uxz8i6qn6FODZd54QeexG3hj2OI9vCxLYYwUXGl+TuW7XrtJmDgfbHAw3CeT9ydk',
    'gApYCDkTIICRJ+TnV6T3Gf9lwA8m8GxO9+C7gifaxPhxD9QbtbSZc9kA4nW2ANs5LldNcka7mr',
    'qk3PSMLt48xaE1l4Hy5VrqoTTnhdZbUvvM09FAEx31IA79WcqKrMptnKYLgps2RO+ZDS2R/RDi',
    'DH/TA/Qe6JgpZ6r7ixXbXpv/XUqMVnr5WxQg==',
  ].join(''),
  'base64',
);

/** Seal `plaintext` as a format 1 `data-root` snapshot of one chunk. */
export function writeV1Snapshot(options: {
  destination: string;
  plaintext: Buffer;
  sealing: SnapshotSealingKey;
}): { chain: SnapshotChain } {
  const { plaintext, sealing } = options;
  const chunkSize = 4 * 1024 * 1024;
  if (plaintext.length < 1 || plaintext.length > chunkSize) {
    throw new Error('the test writer seals exactly one chunk');
  }
  const device = Buffer.from(sealing.deviceId, 'utf8');
  const header = Buffer.alloc(72);
  header.write('HVSF', 0, 'ascii');
  header[4] = 1;
  header[5] = 1;
  header.writeUInt16BE(device.length, 6);
  header.writeBigUInt64BE(sealing.generation, 8);
  header.writeBigUInt64BE(sealing.sequence, 16);
  Buffer.from(sealing.keyId, 'hex').copy(header, 24);
  randomBytes(16).copy(header, 40);
  header.writeUInt32BE(chunkSize, 56);
  header.writeUInt32BE(1, 60);
  header.writeBigUInt64BE(BigInt(plaintext.length), 64);
  const key = new Uint8Array(
    hkdfSync('sha256', sealing.key, Buffer.alloc(0), 'smrt-hvsf-v1', 32),
  );
  const record = (payload: Buffer) => {
    const envelope = sealVaultSnapshot(payload, {
      key,
      keyId: sealing.keyId,
      context: {
        accountId: sealing.accountId,
        deviceId: sealing.deviceId,
        sequence: sealing.sequence,
      },
    });
    const length = Buffer.alloc(4);
    length.writeUInt32BE(envelope.length, 0);
    return Buffer.concat([length, envelope]);
  };
  const totalLength = Buffer.alloc(8);
  totalLength.writeBigUInt64BE(BigInt(plaintext.length), 0);
  const manifest = Buffer.concat([
    header,
    Buffer.from([2, 0, 0, 0, 1]),
    totalLength,
    createHash('sha256').update(plaintext).digest(),
  ]);
  writeFileSync(
    options.destination,
    Buffer.concat([
      header,
      device,
      record(Buffer.concat([header, Buffer.from([1, 0, 0, 0, 0]), plaintext])),
      record(manifest),
    ]),
    { mode: 0o600, flag: 'wx' },
  );
  return {
    chain: {
      manifestDigest: vaultManifestDigest(
        sealing.accountId,
        sealing.deviceId,
        manifest,
      ),
      lineage: null,
      legacy: true,
    },
  };
}

/** Overwrite the position with the record the earlier release wrote. */
export function writeV1SyncFile(
  stateRoot: string,
  accountId: string,
  sequence: number,
  localWritesPending = false,
): void {
  writeFileSync(
    join(stateRoot, VAULT_SYNC_FILE),
    `{"schemaVersion":1,"accountId":"${accountId}","baseSequence":${sequence},"highestSeenSequence":${sequence},"localWritesPending":${localWritesPending}}\n`,
    { mode: 0o600 },
  );
}
