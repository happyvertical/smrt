/**
 * The vault account through the CLI: generated object commands are read-only
 * once the relay said another device writes, and only then (#4810); refusals have their own exit codes, and
 * `vault-adopt` and `prune` (#4826).
 */

import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  readVaultSyncRecord,
  setAsideStamp,
  VAULT_WRITER_FILE,
  writeVaultSyncRecord,
} from '@happyvertical/smrt-app-runtime';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import {
  field,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLIGenerator } from '../../cli-generator.js';
import { runAppCommand } from '../cli.js';
import { installCliVaultWriteGate } from '../vault-cli-gate.js';
import { VAULT_EXIT_CODES } from '../vault-exit-codes.js';
import {
  ACCOUNT,
  harness,
  installRestoreHooks,
  marker,
  setMarker,
} from './restore-test-support.js';
import { loadTestEngine } from './user-app-test-support.js';

@smrt({ api: { include: ['list', 'create'] }, cli: true })
class VaultCliNote extends SmrtObject {
  @field()
  title = '';
}

class VaultCliNotes extends SmrtCollection<VaultCliNote> {
  static readonly _itemClass = VaultCliNote;
}

installRestoreHooks();
afterEach(() => vi.restoreAllMocks());

type Harness = Awaited<ReturnType<typeof harness>>;

async function appCommand(h: Harness, data: string, argv: string[]) {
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
      snapshotKeys: h.keys,
      userAppEngine: async () => loadTestEngine(),
      vaultRestore: h.relay.provider('device-laptop'),
    },
  });
  return { code, stdout: stdout.join(''), stderr: stderr.join('') };
}

describe('generated CLI commands of a vault-following app', () => {
  it('refuses writes with must_restore_first, keeps reads, and marks later writes', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    const stateRoot = h.stateRootOf(laptop);
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    writeVaultSyncRecord(stateRoot, {
      accountId: ACCOUNT,
      baseSequence: 1,
      lineage: h.relay.state.lineage,
      highestSeenSequence: 1,
      localWritesPending: false,
    });
    // Another device has published since, and the relay said so.
    await h.relay.publish(laptop, 'device-desktop', h.keys);
    writeFileSync(
      join(stateRoot, VAULT_WRITER_FILE),
      JSON.stringify({
        schemaVersion: 1,
        accountId: ACCOUNT,
        state: 'must-restore',
        pid: process.pid,
        validUntil: null,
      }),
      { mode: 0o600 },
    );
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['VaultCliNote'],
    });
    await VaultCliNotes.create({ db });
    vi.spyOn(process, 'cwd').mockReturnValue(h.app);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = new CLIGenerator(
      { prompt: false, colors: false },
      { db },
    ).generateHandler();

    await expect(
      handler(['vaultclinote:create', '--title', 'a']),
    ).rejects.toThrow('"code":"must_restore_first"');
    await handler(['vaultclinote:list']);
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(false);

    // Restoring re-enables writes.
    const restored = await appCommand(h, laptop, ['restore-latest']);
    expect(restored.stderr).toBe('');
    vi.spyOn(process, 'cwd').mockReturnValue(h.app);
    await handler(['vaultclinote:create', '--title', 'a']);
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
    await db.close?.();

    // So restore-latest no longer replaces that write silently.
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const refused = await appCommand(h, laptop, ['restore-latest']);
    expect(refused.code).toBe(VAULT_EXIT_CODES.local_writes_pending);
    expect(JSON.parse(refused.stderr)).toMatchObject({
      code: 'operation-failed',
      runtimeCode: 'local_writes_pending',
    });
  });
});

describe('the CLI gate while the relay is away', () => {
  const positioned = {
    accountId: ACCOUNT,
    baseSequence: 0,
    highestSeenSequence: 0,
    localWritesPending: false,
    lineage: [],
  };

  it.each([
    ['no record of the app at all', null, true, true],
    ['relay unreachable after a prior hold', 'unavailable', true, true],
    ['lease ran out', 'lost', true, true],
    ['app crashed while holding', 'held', true, true],
    ['relay unreachable, never held', 'unavailable', false, true],
    ['another device holds the lease', 'held-elsewhere', true, false],
    ['the account moved on', 'must-restore', true, false],
  ])('%s', async (_name, state, position, allowed) => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    const stateRoot = h.stateRootOf(laptop);
    if (position) writeVaultSyncRecord(stateRoot, positioned);
    if (state) {
      writeFileSync(
        join(stateRoot, VAULT_WRITER_FILE),
        JSON.stringify({
          schemaVersion: 1,
          accountId: ACCOUNT,
          state,
          pid: process.pid,
          // Long past: a lease that ended is no refusal.
          validUntil: state === 'held' ? 1 : null,
        }),
        { mode: 0o600 },
      );
    }
    const refusals: string[] = [];
    const uninstall = installCliVaultWriteGate(h.app, (error) =>
      refusals.push(error.vaultState),
    );
    expect(uninstall).toBeTypeOf('function');
    try {
      const db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: ['VaultCliNote'],
      });
      const note = new VaultCliNote({ db, title: 'a' } as never);
      await note.initialize();
      if (allowed) {
        await note.save();
        // Without a position there is nothing to mark; restore-latest counts it all.
        expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(
          position ? true : undefined,
        );
      } else {
        await expect(note.save()).rejects.toMatchObject({
          code: 'must_restore_first',
        });
      }
      expect(refusals).toEqual(allowed ? [] : [state]);
      await db.close?.();
    } finally {
      uninstall?.();
    }
  });
});

describe('vault exit codes', () => {
  it('gives every condition its own non-zero code', () => {
    const codes = Object.values(VAULT_EXIT_CODES);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((code) => code > 2 && code < 126)).toBe(true);
  });

  it('tells a held lease apart from a missing snapshot', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    const none = await appCommand(h, laptop, ['restore-latest']);
    expect(none.code).toBe(VAULT_EXIT_CODES.no_snapshot);
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-desktop', h.keys);
    h.relay.state.holder = 'device-desktop';
    const held = await appCommand(h, join(h.root, 'phone'), ['restore-latest']);
    expect(held.code).toBe(VAULT_EXIT_CODES.lease_held);
    expect(JSON.parse(held.stderr).runtimeCode).toBe('lease_held');
  });
});

describe('smrt app vault-adopt', () => {
  it('adopts the authenticated position without replacing anything', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'published');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    setMarker(laptop, 'kept');
    const stateRoot = h.stateRootOf(laptop);

    expect((await appCommand(h, laptop, ['vault-adopt'])).code).toBe(1);
    expect(readVaultSyncRecord(stateRoot)).toBeNull();

    const adopted = await appCommand(h, laptop, ['vault-adopt', '--yes']);
    expect(adopted.stderr).toBe('');
    expect(JSON.parse(adopted.stdout)).toMatchObject({
      status: 'adopted',
      sequence: 1,
    });
    expect(readVaultSyncRecord(stateRoot)).toMatchObject({
      baseSequence: 1,
      highestSeenSequence: 1,
      localWritesPending: true,
    });
    expect(marker(laptop)).toBe('kept');
    expect(h.keys.advanced).toEqual([1n]);
    expect(h.relay.state.holder).toBeNull();

    const again = await appCommand(h, laptop, ['vault-adopt', '--yes']);
    expect(again.code).toBe(VAULT_EXIT_CODES.position_exists);
  });

  it('records nothing when the offered snapshot does not authenticate', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    // A relay that claims a higher sequence for an older snapshot.
    const real = h.relay.state.snapshots.get(1);
    if (!real) throw new Error('published');
    h.relay.state.snapshots.set(900, real);
    h.relay.state.head = 900;
    const result = await appCommand(h, laptop, ['vault-adopt', '--yes']);
    expect(result.code).not.toBe(0);
    expect(readVaultSyncRecord(h.stateRootOf(laptop))).toBeNull();
  });
});

describe('smrt app prune', () => {
  it('lists first, then removes replaced roots past retention', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    await h.run(desktop, 'device-desktop');
    const replaced: string[] = [];
    for (const value of ['v2', 'v3']) {
      setMarker(laptop, value);
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      const result = await h.run(desktop, 'device-desktop');
      replaced.push(JSON.parse(result.stdout).previousRoot);
    }
    const [older, newer] = replaced;
    const days = (count: number) => new Date(Date.now() - count * 86_400_000);
    utimesSync(setAsideStamp(older), days(40), days(40));
    utimesSync(setAsideStamp(newer), days(35), days(35));

    // Default: the newest is kept; the listing changes nothing.
    const listed = JSON.parse((await appCommand(h, desktop, ['prune'])).stdout);
    expect(listed.status).toBe('confirmation-required');
    expect(
      listed.wouldRemove.map((entry: { path: string }) => entry.path),
    ).toEqual([older]);
    expect(marker(older)).toBe('v1');

    const pruned = JSON.parse(
      (await appCommand(h, desktop, ['prune', '--yes'])).stdout,
    );
    expect(pruned.removed).toHaveLength(1);
    expect(marker(newer)).toBe('v2');
    expect(pruned.kept).toHaveLength(1);

    const all = JSON.parse(
      (await appCommand(h, desktop, ['prune', '--keep', '0', '--yes'])).stdout,
    );
    expect(all.removed).toHaveLength(1);
    expect(marker(desktop)).toBe('v3');
  });
});
