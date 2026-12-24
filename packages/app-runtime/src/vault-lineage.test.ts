import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareVaultHead,
  extendVaultLineage,
  isVaultLineage,
  MAX_VAULT_LINEAGE,
  matchesVaultHeadFingerprint,
  missingNewerSnapshot,
  pinVaultPosition,
  type VaultLineageEntry,
  vaultHeadFingerprint,
} from './vault-lineage.js';
import {
  readVaultSyncRecord,
  VAULT_SYNC_FILE,
  vaultChainStatus,
  writeVaultSyncRecord,
} from './vault-sync-state.js';

const entry = (sequence: number, fill = 'a'): VaultLineageEntry => ({
  sequence,
  digest: fill.repeat(64),
});
const head = (
  sequence: number,
  lineage: readonly VaultLineageEntry[] | null,
  fill = 'f',
) => ({ ...entry(sequence, fill), lineage });

const at = (
  lineage: readonly VaultLineageEntry[],
  baseSequence = lineage[0]?.sequence ?? 0,
) => ({ baseSequence, lineage });
const legacy = (sequence: number, fill = 'f') => ({
  ...head(sequence, null, fill),
  legacy: true,
});

describe('compareVaultHead', () => {
  const position = [entry(5, 'b'), entry(3)];

  it.each([
    ['no position yet', [], head(9, [entry(8)]), 'first'],
    ['the very same head', position, head(5, [entry(3)], 'b'), 'same'],
    [
      'a direct successor, over a sequence nobody used',
      position,
      head(8, position),
      'extends',
    ],
    ['an older head', position, head(3, []), 'rolled-back'],
    ['another head at the same place', position, head(5, [entry(3)]), 'forked'],
    [
      'another snapshot at this position',
      position,
      head(6, [entry(5, 'c')]),
      'forked',
    ],
    ['a history that skips it', position, head(6, [entry(3)]), 'forked'],
    ['a history that starts later', position, head(7, [entry(6)]), 'forked'],
    ['a new first snapshot', position, head(6, []), 'forked'],
    ['a snapshot outside any line', position, head(6, null), 'not-chained'],
  ] as const)('%s', (_name, lineage, offered, expected) => {
    expect(compareVaultHead(at(lineage), offered)).toBe(expected);
  });

  const unpinned = { ...at([], 5), legacyPosition: true as const };
  const pinned = { ...at([entry(5, 'b')]), legacyPosition: true as const };
  it.each([
    ['fresh device', null, legacy(5), 'unverified'],
    ['format 2 position, older', at(position), legacy(3), 'rolled-back'],
    ['format 2 position, newer', at(position), legacy(6), 'forked'],
    ['pinned, the same', pinned, legacy(5, 'b'), 'same'],
    ['pinned, another at that place', pinned, legacy(5, 'c'), 'forked'],
    ['pinned, newer', pinned, legacy(6), 'unverified'],
    ['pinned, named by a head', pinned, head(6, [entry(5, 'b')]), 'extends'],
    ['pinned, another named', pinned, head(6, [entry(5, 'c')]), 'forked'],
    ['unpinned, that sequence', unpinned, legacy(5), 'same'],
    ['unpinned, older', unpinned, legacy(4), 'rolled-back'],
    ['unpinned, format 2 there', unpinned, head(5, []), 'forked'],
    ['unpinned, named by a head', unpinned, head(6, [entry(5)]), 'extends'],
    ['unpinned, skipped', unpinned, head(7, [entry(6), entry(4)]), 'forked'],
    ['unpinned, starts later', unpinned, head(7, [entry(6)]), 'unverified'],
    ['unpinned, claims to be first', unpinned, head(7, []), 'forked'],
    ['unpinned, outside any line', unpinned, head(6, null), 'not-chained'],
  ] as const)('format 1: %s', (_name, own, offered, expected) => {
    expect(compareVaultHead(own, offered)).toBe(expected);
  });

  it('calls a head unverified only when its full list ends above the position', () => {
    const full = (lowest: number) =>
      Array.from({ length: MAX_VAULT_LINEAGE }, (_, index) =>
        entry(lowest + MAX_VAULT_LINEAGE - 1 - index),
      );
    const above = MAX_VAULT_LINEAGE + 100;
    expect(compareVaultHead(at(position), head(above, full(6)))).toBe(
      'unverified',
    );
    expect(
      compareVaultHead(at(position), head(above, full(6).slice(0, -1))),
    ).toBe('forked');
    expect(compareVaultHead(at(position), head(above, full(4)))).toBe('forked');
  });
});

describe('vault lineage', () => {
  it('stays bounded and strictly descending', () => {
    let lineage: VaultLineageEntry[] = [];
    for (let sequence = 1; sequence <= MAX_VAULT_LINEAGE + 5; sequence += 1) {
      lineage = extendVaultLineage(lineage, entry(sequence));
    }
    expect(lineage).toHaveLength(MAX_VAULT_LINEAGE);
    expect(isVaultLineage(lineage)).toBe(true);
    expect(isVaultLineage([entry(2), entry(2)])).toBe(false);
    expect(isVaultLineage([entry(0)])).toBe(false);
    expect(isVaultLineage([{ sequence: 1, digest: 'A'.repeat(64) }])).toBe(
      false,
    );
    expect(isVaultLineage([null])).toBe(false);
  });

  it('fingerprints the account, sequence and digest, and forgives typing', () => {
    const code = vaultHeadFingerprint('acct-a', entry(5));
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(vaultHeadFingerprint('acct-b', entry(5))).not.toBe(code);
    expect(vaultHeadFingerprint('acct-a', entry(6))).not.toBe(code);
    expect(vaultHeadFingerprint('acct-a', entry(5, 'b'))).not.toBe(code);
    const typed = code.toLowerCase().replaceAll('-', ' ');
    expect(matchesVaultHeadFingerprint('acct-a', entry(5), typed)).toBe(true);
    expect(matchesVaultHeadFingerprint('acct-a', entry(6), typed)).toBe(false);
  });

  it('reports a missing newer snapshot until that very gap is accepted', () => {
    const marks = { relayHighWater: 4, acceptedHighWater: 0 };
    expect(missingNewerSnapshot(null, 3, 3)).toBeNull();
    expect(missingNewerSnapshot(null, 3, 4)).toBe(4);
    expect(missingNewerSnapshot(marks, 3, 3)).toBe(4);
    expect(missingNewerSnapshot(marks, 4, 4)).toBeNull();
    const accepted = { ...marks, acceptedHighWater: 4 };
    expect(missingNewerSnapshot(accepted, 3, 4)).toBeNull();
    expect(missingNewerSnapshot(accepted, 3, 5)).toBe(5);
  });
});

describe('vaultChainStatus', () => {
  let stateRoot: string;
  beforeEach(() => {
    stateRoot = mkdtempSync(join(tmpdir(), 'smrt-vault-chain-'));
  });
  afterEach(() => rmSync(stateRoot, { recursive: true, force: true }));

  it('shows the position, and never throws on a record it cannot verify', () => {
    expect(vaultChainStatus(stateRoot).state).toBe('unfollowed');
    writeVaultSyncRecord(stateRoot, {
      accountId: 'acct-a',
      baseSequence: 5,
      highestSeenSequence: 5,
      localWritesPending: true,
      lineage: [entry(5)],
      relayHighWater: 6,
    });
    expect(vaultChainStatus(stateRoot)).toEqual({
      state: 'followed',
      accountId: 'acct-a',
      head: {
        sequence: 5,
        fingerprint: vaultHeadFingerprint('acct-a', entry(5)),
      },
      localWritesPending: true,
      relayHighWater: 6,
    });
    writeFileSync(join(stateRoot, VAULT_SYNC_FILE), '{}', { mode: 0o600 });
    expect(vaultChainStatus(stateRoot).state).toBe('unreadable');
  });

  it('reads a schema version 1 record and rewrites it on the next change', () => {
    const file = join(stateRoot, VAULT_SYNC_FILE);
    const old = {
      schemaVersion: 1,
      accountId: 'acct-a',
      baseSequence: 5,
      highestSeenSequence: 6,
      localWritesPending: true,
    };
    const store = (value: object) =>
      writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    store(old);
    const sync = readVaultSyncRecord(stateRoot);
    if (!sync) throw new Error('missing');
    expect(sync).toEqual({
      ...old,
      schemaVersion: 2,
      lineage: [],
      legacyPosition: true,
      relayHighWater: 0,
      acceptedHighWater: 0,
    });
    // Its digest is not known, so there is nothing to compare yet.
    expect(vaultChainStatus(stateRoot)).toMatchObject({
      state: 'followed',
      head: null,
    });
    writeVaultSyncRecord(stateRoot, sync);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(sync);
    const known = pinVaultPosition(sync, legacy(5, 'b'));
    expect(writeVaultSyncRecord(stateRoot, known).lineage).toEqual([
      entry(5, 'b'),
    ]);
    expect(pinVaultPosition(known, legacy(5, 'c'))).toBe(known);
    expect(() => pinVaultPosition(sync, legacy(6))).toThrow();

    store({ ...old, baseSequence: 0, highestSeenSequence: 0 });
    expect(readVaultSyncRecord(stateRoot)).not.toHaveProperty('legacyPosition');
    store({ ...old, highestSeenSequence: 4 });
    expect(() => readVaultSyncRecord(stateRoot)).toThrow('cannot be verified');
    // The marker never excuses a format 2 record that lost its history.
    for (const wrong of [
      { lineage: [entry(5), entry(4)] },
      { lineage: [entry(4)] },
      { baseSequence: 0 },
    ]) {
      expect(() =>
        writeVaultSyncRecord(stateRoot, { ...sync, ...wrong }),
      ).toThrow();
    }
  });

  it('holds a full history, and refuses a position without its digest', () => {
    const lineage = Array.from({ length: MAX_VAULT_LINEAGE }, (_, index) =>
      entry(Number.MAX_SAFE_INTEGER - index),
    );
    const record = {
      accountId: 'acct-a',
      baseSequence: Number.MAX_SAFE_INTEGER,
      highestSeenSequence: Number.MAX_SAFE_INTEGER,
      localWritesPending: false,
      lineage,
    };
    writeVaultSyncRecord(stateRoot, record);
    expect(readVaultSyncRecord(stateRoot)?.lineage).toEqual(lineage);
    for (const wrong of [[], [entry(4)]]) {
      expect(() =>
        writeVaultSyncRecord(stateRoot, { ...record, lineage: wrong }),
      ).toThrow();
    }
  });
});
