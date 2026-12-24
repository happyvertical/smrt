/**
 * Upgrading from releases before the snapshot chain (#4811): their format 1
 * snapshots stay restorable, their vault position carries on by itself, and
 * the history checks hold across the change of format.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  readVaultSyncRecord,
  VAULT_SYNC_FILE,
  vaultHeadFingerprint,
} from '@happyvertical/smrt-app-runtime';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { describe, expect, it } from 'vitest';
import { FileBackupTarget } from '../backup-target-file.js';
import { VaultRelayBackupTarget } from '../backup-target-vault.js';
import { runAppCommand } from '../cli.js';
import { planDataRootArchive } from '../snapshot-archive.js';
import {
  decryptSnapshot,
  readSnapshotHeader,
  verifySnapshot,
} from '../snapshot-framing.js';
import { VAULT_EXIT_CODES } from '../vault-exit-codes.js';
import { checkVaultHead } from '../vault-head.js';
import * as backup from './backup-test-support.js';
import {
  RELEASED_V1_SNAPSHOT,
  writeV1Snapshot,
  writeV1SyncFile,
} from './hvsf-v1-support.js';
import {
  ACCOUNT,
  harness,
  installRestoreHooks,
  marker,
  type PublishOptions,
  setMarker,
} from './restore-test-support.js';

installRestoreHooks();

const FORCE = ['--discard-local', '--accept-unverified-head'];
const V1 = { format1: true } as const;

/** A laptop that publishes and a desktop that restores. */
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
  const position = () => readVaultSyncRecord(h.stateRootOf(desktop));
  const check = async () =>
    (
      await checkVaultHead({
        stateRoot: h.stateRootOf(desktop),
        vault: h.relay.provider('device-desktop'),
        keys: h.keys,
      })
    ).state;
  /** The desktop restored snapshot 1 with the earlier release. */
  const oldPosition = async () => {
    await publish('v1', V1);
    expect((await restore(...FORCE)).code).toBe(0);
    writeV1SyncFile(h.stateRootOf(desktop), ACCOUNT, 1);
  };
  const refused = async (code: string, ...argv: string[]) => {
    const before = [marker(desktop), position()];
    const result = await restore(...argv);
    expect(result.code).toBe(VAULT_EXIT_CODES[code]);
    expect([marker(desktop), position()]).toEqual(before);
    return result.stderr;
  };
  return {
    ...h,
    laptop,
    desktop,
    state,
    publish,
    restore,
    position,
    check,
    oldPosition,
    refused,
  };
}

describe('reading format 1 snapshots', () => {
  it('restores a snapshot the released writer made, from a file target', async () => {
    const h = await harness();
    const directory = join(h.root, 'backups');
    mkdirSync(directory, { mode: 0o700 });
    writeFileSync(
      join(directory, `snapshot-${'7'.padStart(20, '0')}.hvsnap`),
      RELEASED_V1_SNAPSHOT,
      { mode: 0o600 },
    );
    const target = new FileBackupTarget({ name: 'disk', directory });
    const [object] = await target.list();
    expect(object?.sequence).toBe(7n);
    const source = join(h.root, 'fetched.hvsnap');
    writeFileSync(
      source,
      await backup.collect(target.get(object?.id as string)),
    );
    const destination = join(h.root, 'restored');
    expect(
      await decryptSnapshot({
        source,
        destination,
        context: { accountId: backup.ACCOUNT },
        keys: backup.keyring(),
        expectedKind: 'data-root',
      }),
    ).toMatchObject({
      format: 'hvsf-v1',
      sequence: '7',
      chain: { lineage: null, legacy: true },
    });
    expect(readFileSync(join(destination, 'note.txt'), 'utf8')).toBe(
      'hello from format 1',
    );
    expect(readFileSync(join(destination, 'assets', 'a.bin'), 'utf8')).toBe(
      'asset',
    );
    // An edited one still fails, and nothing is left behind.
    const flipped = Buffer.from(RELEASED_V1_SNAPSHOT);
    flipped[flipped.length - 1] ^= 1;
    writeFileSync(source, flipped);
    const failed = join(h.root, 'failed');
    await expect(
      decryptSnapshot({
        source,
        destination: failed,
        context: { accountId: backup.ACCOUNT },
        keys: backup.keyring(),
      }),
    ).rejects.toThrow('failed authentication');
    expect(existsSync(failed)).toBe(false);
  });

  it('stores no new format 1 snapshot on any target', async () => {
    const h = await harness();
    const directory = join(h.root, 'backups');
    const target = new FileBackupTarget({ name: 'disk', directory });
    await expect(
      target.put({
        sequence: 7n,
        byteSize: RELEASED_V1_SNAPSHOT.length,
        sha256: createHash('sha256').update(RELEASED_V1_SNAPSHOT).digest('hex'),
        source: backup.pieces(RELEASED_V1_SNAPSHOT),
      }),
    ).rejects.toMatchObject({ code: 'invalid_snapshot' });
    expect(readdirSync(directory)).toEqual([]);
  });

  it('restores from the vault on a fresh device only with consent', async () => {
    const s = await scenario();
    await s.publish('v1', V1);
    expect(await s.check()).toBe('unverified');
    const refused = await s.restore();
    expect(refused.code).toBe(VAULT_EXIT_CODES.chain_unverified);
    expect(refused.stderr).toContain('earlier release');
    expect(existsSync(s.desktop)).toBe(false);
    expect(s.position()).toBeNull();
    // The fingerprint alone is not consent, and a wrong one always refuses.
    const fingerprint = vaultHeadFingerprint(
      ACCOUNT,
      s.state.lineage[0] as never,
    );
    expect((await s.restore('--expect-head', fingerprint)).code).toBe(
      VAULT_EXIT_CODES.chain_unverified,
    );
    expect(
      (
        await s.restore(
          '--accept-unverified-head',
          '--expect-head',
          'AAAA-AAAA-AAAA',
        )
      ).code,
    ).toBe(VAULT_EXIT_CODES.head_mismatch);

    const result = await s.restore('--accept-unverified-head');
    expect(result.stderr).toBe('');
    expect(marker(s.desktop)).toBe('v1');
    expect(s.position()).toMatchObject({
      baseSequence: 1,
      lineage: s.state.lineage,
      legacyPosition: true,
    });
    // Now the position is that snapshot, by sequence and digest.
    expect(await s.check()).toBe('in-sync');
    expect(JSON.parse((await s.restore()).stdout).status).toBe('up-to-date');
  });
});

describe('an upgraded device that is behind or in step', () => {
  it('in step: carries on without a flag and records the digest', async () => {
    const s = await scenario();
    await s.oldPosition();
    expect(s.position()).toMatchObject({ baseSequence: 1, lineage: [] });
    expect(await s.check()).toBe('in-sync');
    expect(JSON.parse((await s.restore()).stdout).status).toBe('up-to-date');
    expect(s.position()).toMatchObject({
      lineage: s.state.lineage,
      legacyPosition: true,
    });
  });

  it.each([
    ['whose digest is not recorded yet', false],
    ['whose digest is recorded', true],
  ])('behind: follows a format 2 head that names its position, %s', async (_name, recorded) => {
    const s = await scenario();
    await s.oldPosition();
    if (recorded) await s.restore();
    await s.publish('v2');
    expect(await s.check()).toBe('restore-available');
    const result = await s.restore();
    expect(result.stderr).toBe('');
    expect(marker(s.desktop)).toBe('v2');
    expect(s.position()?.lineage.map((entry) => entry.sequence)).toEqual([
      2, 1,
    ]);
    expect(s.position()).not.toHaveProperty('legacyPosition');
  });

  it('several format 1 snapshots behind: asks, because nothing links them', async () => {
    const s = await scenario();
    await s.oldPosition();
    await s.publish('v2', V1);
    expect(await s.check()).toBe('unverified');
    await s.refused('chain_unverified');
    // The first format 2 snapshot can only name the last format 1 one.
    await s.publish('v3');
    expect(await s.check()).toBe('unverified');
    await s.refused('chain_unverified', '--discard-local');
    expect((await s.restore('--accept-unverified-head')).code).toBe(0);
    expect(marker(s.desktop)).toBe('v3');
    await s.publish('v4');
    expect((await s.restore()).code).toBe(0);
  });
});

describe('history checks across the change of format', () => {
  it('rollback: a format 1 snapshot is refused by a device at a format 2 position', async () => {
    const s = await scenario();
    await s.oldPosition();
    await s.publish('v2');
    expect((await s.restore()).code).toBe(0);
    s.state.latestOverride = 1;
    s.state.highWater = 1;
    await s.refused('downgrade_refused');
    await s.refused('downgrade_refused', ...FORCE);
    expect(await s.check()).toBe('rolled-back');
    // Nor may a format 1 snapshot be offered as newer than a format 2 one.
    s.state.latestOverride = null;
    await s.publish('planted', V1);
    await s.refused('chain_forked', ...FORCE);
    expect(await s.check()).toBe('forked');
  });

  it('rollback: an older format 1 snapshot is refused before the digest is recorded', async () => {
    const s = await scenario();
    await s.publish('v1', V1);
    await s.publish('v2', V1);
    expect((await s.restore(...FORCE)).code).toBe(0);
    writeV1SyncFile(s.stateRootOf(s.desktop), ACCOUNT, 2);
    s.state.latestOverride = 1;
    s.state.highWater = 1;
    await s.refused('downgrade_refused', ...FORCE);
  });

  it('fork at the format 1 sequence: another snapshot there is refused', async () => {
    const s = await scenario();
    await s.oldPosition();
    expect((await s.restore()).code).toBe(0);
    // Another authentic format 1 snapshot at the same sequence.
    await s.publish('other v1', { ...V1, sequence: 1 });
    await s.refused('chain_forked', ...FORCE);
    expect(await s.check()).toBe('forked');
    // And a format 2 head built on it.
    await s.publish('other v2');
    await s.refused('chain_forked', ...FORCE);
    expect(await s.check()).toBe('forked');
  });

  it('fork at the format 1 sequence: refused where the sequence alone can tell', async () => {
    const s = await scenario();
    await s.oldPosition();
    // A format 2 snapshot cannot be the one the earlier release was at.
    await s.publish('v2 at 1', { sequence: 1 });
    await s.refused('chain_forked', ...FORCE);
    // Nor may a head claim that nothing came before it, or start below us.
    await s.publish('genesis at 2', { sequence: 2, lineage: [] });
    await s.refused('chain_forked', ...FORCE);
  });
});

/** The laptop's own commands against the signed relay protocol. */
async function upgradedWriter(firstSequence = 5n) {
  const h = await harness();
  const laptop = join(h.root, 'laptop');
  await h.boot(laptop, 'v1');
  const stateRoot = h.stateRootOf(laptop);
  const relay = backup.relayWithSigner();
  const store = (sequence: number, bytes: Buffer) => {
    relay.relay.snapshots.set(sequence, {
      sequence,
      byteSize: bytes.length,
      chunkSize: Math.max(bytes.length, 1024),
      chunkCount: 1,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      chunks: [bytes],
      committedAt: '2026-11-01T00:00:00.000Z',
    });
    relay.relay.highWater = sequence;
  };
  /** Put a format 1 snapshot of the laptop's data on the relay. */
  const publishV1 = async (sequence: number) => {
    const file = join(h.root, `old-${sequence}-${Math.random()}.hvsnap`);
    const { chain } = writeV1Snapshot({
      destination: file,
      plaintext: await backup.collect(planDataRootArchive(laptop).chunks()),
      sealing: {
        accountId: backup.ACCOUNT,
        deviceId: backup.DEVICE,
        sequence: BigInt(sequence),
        generation: 1n,
        keyId: backup.KEY_ID,
        key: new Uint8Array(backup.KEY),
      },
    });
    store(sequence, readFileSync(file));
    return { sequence, digest: chain.manifestDigest };
  };
  const keys = backup.keyring(firstSequence);
  const target = (root: string) =>
    new VaultRelayBackupTarget({
      name: 'vault',
      url: 'https://vault.example.com',
      signer: async () => relay.identity.signer,
      stateRoot: root,
      entitlements: backup.entitled,
      accountTrust: async () => ({
        minimumGeneration: 1n,
        revokedDeviceIds: [],
      }),
      fetch: relay.relay.fetch,
      retryDelayMs: 0,
      sleep: async () => undefined,
    });
  const run = async (data: string, argv: string[]) => {
    h.use(data);
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runAppCommand(argv, {
      cwd: h.app,
      io: {
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
      },
      dependencies: {
        resolveRuntime: async () =>
          resolveApplicationRuntime({ profile: 'local' }) as never,
        snapshotKeys: keys,
        vaultRestore: await target(h.stateRootOf(data)).restoreProvider(),
        backup: {
          credentials: {
            driveCredentials: async () => undefined,
            vaultSigner: async () => relay.identity.signer,
          },
          entitlements: backup.entitled,
          fetch: relay.relay.fetch,
          vault: { retryDelayMs: 0, sleep: async () => undefined },
        },
      },
    });
    return { code, stdout: stdout.join(''), stderr: stderr.join('') };
  };
  const added = await run(laptop, [
    'backups',
    'targets',
    'add',
    'vault',
    '--kind',
    'vault',
    '--url',
    'https://vault.example.com',
  ]);
  expect(added.stderr).toBe('');
  const backUp = () =>
    run(laptop, ['backup', '--encrypted', '--target', 'vault']);
  return {
    ...h,
    laptop,
    stateRoot,
    relay,
    store,
    publishV1,
    target,
    run,
    backUp,
  };
}

describe('the first backup after an upgrade', () => {
  it('links to a snapshot the released writer made', async () => {
    const u = await upgradedWriter(8n);
    u.store(7, RELEASED_V1_SNAPSHOT);
    writeV1SyncFile(u.stateRoot, backup.ACCOUNT, 7, true);
    const file = join(u.root, 'released.hvsnap');
    writeFileSync(file, RELEASED_V1_SNAPSHOT);
    const { chain } = await verifySnapshot({
      source: file,
      context: { accountId: backup.ACCOUNT },
      keys: backup.keyring(),
    });
    const result = await u.backUp();
    expect(result.stderr).toBe('');
    writeFileSync(
      file,
      Buffer.concat(u.relay.relay.snapshots.get(8)?.chunks ?? []),
    );
    const next = await verifySnapshot({
      source: file,
      context: { accountId: backup.ACCOUNT },
      keys: backup.keyring(),
    });
    expect(next.format).toBe('hvsf-v2');
    expect(next.chain.lineage).toEqual([
      { sequence: 7, digest: chain.manifestDigest },
    ]);
  });

  it('links a format 2 snapshot to the format 1 head and migrates the record, and a follower takes it', async () => {
    const u = await upgradedWriter();
    const old = await u.publishV1(4);
    const desktop = join(u.root, 'desktop');
    const first = await u.run(desktop, [
      'restore-latest',
      '--accept-unverified-head',
    ]);
    expect(first.stderr).toBe('');
    // Both devices still have what the earlier release recorded.
    writeV1SyncFile(u.stateRoot, backup.ACCOUNT, 4, true);
    writeV1SyncFile(u.stateRootOf(desktop), backup.ACCOUNT, 4);

    setMarker(u.laptop, 'after the upgrade');
    const result = await u.backUp();
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const stored = join(u.root, 'stored.hvsnap');
    writeFileSync(
      stored,
      Buffer.concat(u.relay.relay.snapshots.get(5)?.chunks ?? []),
    );
    expect((await readSnapshotHeader(stored)).formatVersion).toBe(2);
    const record = JSON.parse(
      readFileSync(join(u.stateRoot, VAULT_SYNC_FILE), 'utf8'),
    );
    expect(record).toMatchObject({
      schemaVersion: 2,
      baseSequence: 5,
      highestSeenSequence: 5,
      localWritesPending: false,
    });
    expect(record.lineage).toHaveLength(2);
    expect(record.lineage[1]).toEqual(old);
    expect(record).not.toHaveProperty('legacyPosition');

    // The snapshot itself names the format 1 head, so the follower needs no
    // flag, and neither does the next backup.
    const followed = await u.run(desktop, ['restore-latest']);
    expect(followed.stderr).toBe('');
    expect(marker(desktop)).toBe('after the upgrade');
    expect(readVaultSyncRecord(u.stateRootOf(desktop))?.lineage).toEqual(
      record.lineage,
    );
    expect((await u.backUp()).code).toBe(0);
    expect(readVaultSyncRecord(u.stateRoot)?.baseSequence).toBe(6);
  });

  it('publishes nothing while the previous snapshot cannot be read, and resumes by itself', async () => {
    const u = await upgradedWriter();
    await u.publishV1(4);
    writeV1SyncFile(u.stateRoot, backup.ACCOUNT, 4, true);
    const good = u.relay.relay.snapshots.get(4);
    if (!good) throw new Error('missing');
    const damaged = Buffer.from(good.chunks[0] as Buffer);
    damaged[damaged.length - 1] ^= 1;
    const forged = {
      ...good,
      chunks: [damaged],
      sha256: createHash('sha256').update(damaged).digest('hex'),
    };
    for (const snapshot of [undefined, forged]) {
      if (snapshot) u.relay.relay.snapshots.set(4, snapshot);
      else u.relay.relay.snapshots.delete(4);
      const result = await u.backUp();
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain('could not be read back');
      expect(readVaultSyncRecord(u.stateRoot)).toMatchObject({
        baseSequence: 4,
        lineage: [],
        legacyPosition: true,
        localWritesPending: true,
      });
      expect([...u.relay.relay.snapshots.keys()]).not.toContain(5);
    }
    u.relay.relay.snapshots.set(4, good);
    expect((await u.backUp()).code).toBe(0);
    expect(readVaultSyncRecord(u.stateRoot)?.lineage).toHaveLength(2);
  });

  it('refuses a snapshot sealed without asking for the history', async () => {
    const u = await upgradedWriter();
    await u.publishV1(4);
    writeV1SyncFile(u.stateRoot, backup.ACCOUNT, 4);
    const target = u.target(u.stateRoot);
    const genesis = await backup.seal(join(u.root, 'sealed'), 5n);
    await expect(target.put(genesis.request())).rejects.toMatchObject({
      code: 'invalid_snapshot',
    });
    await expect(target.lineage()).rejects.toMatchObject({
      code: 'invalid_snapshot',
    });
    await target.close();
    rmSync(join(u.root, 'sealed'), { recursive: true });
    expect(u.relay.relay.snapshots.size).toBe(1);
  });
});
