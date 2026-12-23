/**
 * The snapshot hash chain (#4811) against a relay that lies: every history a
 * blind relay could present in place of the real one, through the real
 * `restore-latest` and `vault-adopt` commands and the live status check.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_VAULT_LINEAGE,
  readVaultSyncRecord,
  VAULT_SYNC_FILE,
  vaultHeadFingerprint,
  writeVaultSyncRecord,
} from '@happyvertical/smrt-app-runtime';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { describe, expect, it } from 'vitest';
import { runAppCommand } from '../cli.js';
import type { SnapshotKeyProvider } from '../snapshot-framing.js';
import { VAULT_EXIT_CODES } from '../vault-exit-codes.js';
import { checkVaultHead } from '../vault-head.js';
import {
  ACCOUNT,
  harness,
  installRestoreHooks,
  marker,
  type PublishOptions,
  setMarker,
  siblings,
} from './restore-test-support.js';

installRestoreHooks();

/**
 * A laptop that publishes and a desktop. `publish` seals the laptop's data
 * as `value`; `follow` restores it on the desktop.
 */
async function scenario() {
  const h = await harness();
  const laptop = join(h.root, 'laptop');
  const desktop = join(h.root, 'desktop');
  await h.boot(laptop, 'v0');
  const { state } = h.relay;
  const publish = async (value: string, options?: PublishOptions) => {
    setMarker(laptop, value);
    return h.relay.publish(laptop, 'device-laptop', h.keys, options);
  };
  const restore = (...argv: string[]) => h.run(desktop, 'device-desktop', argv);
  const follow = async () => {
    const result = await restore();
    expect(result.stderr).toBe('');
    return JSON.parse(result.stdout);
  };
  const position = () => readVaultSyncRecord(h.stateRootOf(desktop));
  const check = (keys: Pick<SnapshotKeyProvider, 'openingKey'> = h.keys) =>
    checkVaultHead({
      stateRoot: h.stateRootOf(desktop),
      vault: h.relay.provider('device-desktop'),
      keys,
    });
  /** The restore is refused and nothing on the desktop changes. */
  const refused = async (code: string, ...argv: string[]) => {
    const now = () => ({
      data: existsSync(desktop) ? marker(desktop) : null,
      lineage: position()?.lineage,
    });
    const before = now();
    const result = await restore(...argv);
    expect(result.code).toBe(VAULT_EXIT_CODES[code]);
    expect(now()).toEqual(before);
    expect(state.holder).toBeNull();
    return result.stderr;
  };
  return {
    ...h,
    laptop,
    desktop,
    state,
    publish,
    restore,
    follow,
    position,
    check,
    refused,
  };
}

const FORCE = ['--discard-local', '--accept-unverified-head'];

describe('vault snapshot chain (#4811)', () => {
  it('genesis: the first snapshot names no predecessor and starts the chain', async () => {
    const s = await scenario();
    await s.publish('v1');
    expect(s.state.snapshots.get(1)?.chain.lineage).toEqual([]);
    expect(await s.check()).toMatchObject({ state: 'unfollowed', local: null });
    const report = await s.follow();
    expect(s.position()?.lineage).toEqual(s.state.lineage);
    expect(report.headFingerprint).toBe(
      vaultHeadFingerprint(ACCOUNT, s.state.lineage[0] as never),
    );
    expect(await s.check()).toMatchObject({ state: 'in-sync' });
  });

  it('extends normally, also when retention pruned everything in between', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    for (const value of ['v2', 'v3', 'v4']) await s.publish(value);
    for (const pruned of [1, 2, 3]) s.state.snapshots.delete(pruned);
    expect(await s.check()).toMatchObject({
      state: 'restore-available',
      local: { sequence: 1 },
      relay: { sequence: 4 },
    });
    expect((await s.follow()).sequence).toBe(4);
    expect(s.position()?.lineage.map((entry) => entry.sequence)).toEqual([
      4, 3, 2, 1,
    ]);
  });

  it('extends across a key rotation without the old key, and the generation floor still holds (#4834)', async () => {
    const s = await scenario();
    await s.publish('v1', { generation: 1n });
    await s.follow();
    await s.publish('v2', { generation: 2n });
    s.state.trust = { minimumGeneration: 2n, revokedDeviceIds: [] };
    // Only the new generation's key is left on this device.
    const rotated: SnapshotKeyProvider = {
      ...s.keys,
      openingKey: async (reference) =>
        reference.generation === 2n ? s.keys.openingKey(reference) : undefined,
    };
    const result = await s.run(s.desktop, 'device-desktop', [], {
      keys: rotated,
    });
    expect(result.code).toBe(0);
    expect(marker(s.desktop)).toBe('v2');

    // A correctly chained head under the retired generation stays refused.
    await s.publish('v3', { generation: 1n });
    await s.refused('generation_too_old', ...FORCE);
    expect((await s.check()).state).toBe('untrusted');
  });

  it('rollback: an older authentic head is refused, whatever is accepted', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.publish('v2');
    await s.follow();
    s.state.latestOverride = 1;
    s.state.highWater = 1;
    await s.refused('downgrade_refused');
    await s.refused('downgrade_refused', ...FORCE);
    expect((await s.check()).state).toBe('rolled-back');
    // Nor may the relay claim the account is empty.
    s.state.snapshots.clear();
    s.state.latestOverride = null;
    await s.refused('downgrade_refused', ...FORCE);
  });

  it('forked chain: another snapshot at the sequence this device is at is refused', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.publish('v2');
    await s.follow();
    // Same sequence, account, device and key: only the digest differs.
    await s.publish('other v2', { sequence: 2 });
    await s.refused('chain_forked');
    await s.refused('chain_forked', ...FORCE);
    expect((await s.check()).state).toBe('forked');
  });

  it('forked chain: a higher head built on another history is refused', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.publish('v2');
    await s.follow();
    await s.publish('other v2', { sequence: 2 });
    await s.publish('other v3');
    await s.refused('chain_forked', ...FORCE);
    expect((await s.check()).state).toBe('forked');
    expect(siblings(s.root, s.desktop)).toEqual([]);
  });

  it('truncated chain: a head that skips or omits this position is refused', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.publish('v2');
    await s.follow();
    const [, first] = s.state.lineage;
    await s.publish('skips 2', { sequence: 3, lineage: [first as never] });
    await s.refused('chain_forked', ...FORCE);
    await s.publish('claims to be the first', { sequence: 4, lineage: [] });
    await s.refused('chain_forked', ...FORCE);
    await s.publish('starts after', {
      sequence: 5,
      lineage: [{ sequence: 4, digest: 'c'.repeat(64) }],
    });
    await s.refused('chain_forked', ...FORCE);
  });

  it('relay-substituted head: a snapshot sealed outside the line never becomes the head', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    // An authentic file or Drive backup of the same device and account.
    await s.publish('drive backup', { standalone: true });
    await s.refused('chain_missing', ...FORCE);
    expect((await s.check()).state).toBe('unauthenticated');
    // The same for a device without a position, and for adoption.
    expect((await s.run(join(s.root, 'fresh'), 'device-fresh')).code).toBe(
      VAULT_EXIT_CODES.chain_missing,
    );
  });

  it('relay-substituted head: an edited or relabelled file fails authentication', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    await s.publish('v2');
    const entry = s.state.snapshots.get(2);
    const old = s.state.snapshots.get(1);
    if (!entry || !old) throw new Error('missing');
    const genuine = readFileSync(entry.file);
    // The old ciphertext offered as the new sequence, with and without the
    // clear header rewritten to say so.
    const relabelled = readFileSync(old.file);
    relabelled.writeBigUInt64BE(2n, 16);
    const flipped = Buffer.from(genuine);
    flipped[flipped.length - 1] ^= 1;
    for (const bytes of [readFileSync(old.file), relabelled, flipped]) {
      writeFileSync(entry.file, bytes);
      const result = await s.restore(...FORCE);
      expect(result.code).toBe(1);
      expect(marker(s.desktop)).toBe('v1');
      expect((await s.check()).state).toBe('unauthenticated');
    }
    writeFileSync(entry.file, genuine);
    expect((await s.follow()).sequence).toBe(2);
  });

  it('restore on a fresh device: only the fingerprint tells an old copy from the head', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.publish('v2');
    const [head] = s.state.lineage;
    const fingerprint = vaultHeadFingerprint(ACCOUNT, head as never);
    // A consistent older chain, with the relay hiding that more existed.
    s.state.latestOverride = 1;
    s.state.highWater = 1;
    s.state.head = 1;
    const message = await s.refused(
      'head_mismatch',
      '--expect-head',
      fingerprint,
    );
    expect(message).toContain('fingerprint');
    // Residual, documented: without the fingerprint it cannot notice.
    const fooled = await s.run(join(s.root, 'fooled'), 'device-fooled');
    expect(JSON.parse(fooled.stdout).sequence).toBe(1);
    expect(JSON.parse(fooled.stdout).headFingerprint).not.toBe(fingerprint);

    s.state.latestOverride = null;
    s.state.highWater = 2;
    s.state.head = 2;
    const typed = fingerprint.toLowerCase().replaceAll('-', ' ');
    const result = await s.restore('--expect-head', typed);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout).headFingerprint).toBe(fingerprint);
  });

  it('high-water signal: a missing newer snapshot needs explicit consent, once', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    await s.publish('v2');
    await s.publish('v3');
    s.state.snapshots.delete(3);
    s.state.head = 2;
    expect((await s.check()).state).toBe('newer-snapshot-missing');
    await s.refused('newer_snapshot_missing');
    await s.refused('newer_snapshot_missing', '--discard-local');
    // The relay can no longer make the gap disappear by not mentioning it.
    s.state.highWater = 2;
    expect(s.position()?.relayHighWater).toBe(3);
    await s.refused('newer_snapshot_missing');

    const accepted = await s.restore('--accept-unverified-head');
    expect(accepted.code).toBe(0);
    expect(marker(s.desktop)).toBe('v2');
    expect(s.position()).toMatchObject({
      baseSequence: 2,
      highestSeenSequence: 2,
      acceptedHighWater: 3,
    });
    // Settled: the same gap does not ask again, a larger one does.
    expect((await s.follow()).status).toBe('up-to-date');
    s.state.highWater = 9;
    await s.refused('newer_snapshot_missing');
  });

  it('high-water signal: also on a fresh device, which records no position by refusing', async () => {
    const s = await scenario();
    await s.publish('v1');
    s.state.highWater = 2;
    await s.refused('newer_snapshot_missing');
    expect(s.position()).toBeNull();
    s.state.snapshots.clear();
    await s.refused('newer_snapshot_missing');
    await s.refused('no_snapshot', ...FORCE);
  });

  it('a gap longer than the recorded history is unverified until a person vouches', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    const last = MAX_VAULT_LINEAGE + 2;
    await s.publish('much later', {
      sequence: last,
      lineage: Array.from({ length: MAX_VAULT_LINEAGE }, (_, index) => ({
        sequence: last - 1 - index,
        digest: 'd'.repeat(64),
      })),
    });
    expect((await s.check()).state).toBe('unverified');
    await s.refused('chain_unverified');
    const fingerprint = vaultHeadFingerprint(
      ACCOUNT,
      s.state.lineage[0] as never,
    );
    const result = await s.restore(
      '--accept-unverified-head',
      '--expect-head',
      fingerprint,
    );
    expect(result.code).toBe(0);
    expect(s.position()?.lineage).toHaveLength(MAX_VAULT_LINEAGE);
  });

  it('a damaged position record is recovered by deleting it', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    const file = join(s.stateRootOf(s.desktop), VAULT_SYNC_FILE);
    writeFileSync(file, '{"schemaVersion":1}', { mode: 0o600 });
    expect((await s.restore(...FORCE)).code).toBe(1);
    expect((await s.check()).state).toBe('unreachable');
    rmSync(file);
    await s.refused('local_writes_pending');
    expect((await s.restore('--discard-local')).code).toBe(0);
    expect((await s.check()).state).toBe('in-sync');
  });

  it('adoption checks the head like a restore and links to it', async () => {
    const s = await scenario();
    await s.publish('v1');
    const adopt = async (...argv: string[]) => {
      s.use(s.laptop);
      const stdout: string[] = [];
      const code = await runAppCommand(['vault-adopt', '--yes', ...argv], {
        cwd: s.app,
        io: { stdout: (text) => stdout.push(text), stderr: () => undefined },
        dependencies: {
          resolveRuntime: async () =>
            resolveApplicationRuntime({ profile: 'local' }) as never,
          snapshotKeys: s.keys,
          vaultRestore: s.relay.provider('device-laptop'),
        },
      });
      return { code, stdout: stdout.join('') };
    };
    s.state.trust = {
      minimumGeneration: 1n,
      revokedDeviceIds: ['device-laptop'],
    };
    expect((await adopt()).code).toBe(VAULT_EXIT_CODES.revoked_device);
    s.state.trust = { minimumGeneration: 1n, revokedDeviceIds: [] };
    expect((await adopt('--expect-head', 'AAAA-AAAA-AAAA')).code).toBe(
      VAULT_EXIT_CODES.head_mismatch,
    );
    s.state.highWater = 5;
    expect((await adopt()).code).toBe(VAULT_EXIT_CODES.newer_snapshot_missing);
    const adopted = await adopt('--accept-unverified-head');
    expect(adopted.code).toBe(0);
    expect(readVaultSyncRecord(s.stateRootOf(s.laptop))?.lineage).toEqual(
      s.state.lineage,
    );
  });

  it('the live check never throws and says when it cannot tell', async () => {
    const s = await scenario();
    await s.publish('v1');
    await s.follow();
    const provider = s.relay.provider('device-desktop');
    const base = { stateRoot: s.stateRootOf(s.desktop), keys: s.keys };
    const failing = async () => {
      throw new Error('offline');
    };
    expect(
      await checkVaultHead({
        ...base,
        vault: {
          ...provider,
          snapshots: { ...provider.snapshots, latest: failing },
        },
      }),
    ).toMatchObject({ state: 'unreachable', local: { sequence: 1 } });
    expect(
      await checkVaultHead({
        ...base,
        vault: { ...provider, accountTrust: failing },
      }),
    ).toMatchObject({ state: 'untrusted' });
    // Writes that were never published are part of the answer.
    const sync = s.position();
    writeVaultSyncRecord(base.stateRoot, {
      ...(sync as NonNullable<typeof sync>),
      localWritesPending: true,
    });
    expect(await s.check()).toMatchObject({
      state: 'in-sync',
      localWritesPending: true,
    });
  });
});
