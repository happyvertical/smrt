import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    expect(compareVaultHead(lineage, offered)).toBe(expected);
  });

  it('calls a head unverified only when its full list ends above the position', () => {
    const full = (lowest: number) =>
      Array.from({ length: MAX_VAULT_LINEAGE }, (_, index) =>
        entry(lowest + MAX_VAULT_LINEAGE - 1 - index),
      );
    const above = MAX_VAULT_LINEAGE + 100;
    expect(compareVaultHead(position, head(above, full(6)))).toBe('unverified');
    expect(compareVaultHead(position, head(above, full(6).slice(0, -1)))).toBe(
      'forked',
    );
    expect(compareVaultHead(position, head(above, full(4)))).toBe('forked');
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
