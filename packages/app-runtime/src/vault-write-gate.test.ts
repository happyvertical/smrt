/**
 * The vault write gate (#4810): every object write of a device without the
 * writer lease is refused with `must_restore_first` through the generated
 * REST API and MCP; reads continue; regaining the lease re-enables writes.
 */

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  APIGenerator,
  field,
  GlobalInterceptors,
  MCPGenerator,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultLeaseClient } from './vault-lease.js';
import {
  readVaultSyncRecord,
  writeVaultSyncRecord,
} from './vault-sync-state.js';
import {
  clearVaultWriterRecord,
  createVaultWriter,
  followsVaultAccount,
  installVaultWriteGate,
  readVaultWriterRecord,
  VAULT_WRITE_GATE_NAME,
} from './vault-write-gate.js';

@smrt({
  api: { include: ['list', 'create', 'delete'], public: true },
  mcp: { include: ['list', 'create'] },
})
class VaultGateNote extends SmrtObject {
  @field()
  title = '';
}

let stateRoot: string;
let db: Awaited<ReturnType<typeof getTestDatabase>>;

beforeEach(async () => {
  stateRoot = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-gate-')));
  db = await getTestDatabase({ classes: ['VaultGateNote'] });
});

afterEach(async () => {
  GlobalInterceptors.unregister(VAULT_WRITE_GATE_NAME);
  await db?.close?.();
  rmSync(stateRoot, { recursive: true, force: true });
});

function record(localWritesPending: boolean) {
  writeVaultSyncRecord(stateRoot, {
    accountId: 'acct-a',
    baseSequence: 3,
    highestSeenSequence: 3,
    localWritesPending,
  });
}

async function note(title: string) {
  const item = new VaultGateNote({ db, title });
  await item.initialize();
  return item;
}

function relayWriter() {
  const relay = { held: true };
  let renew: (() => void) | undefined;
  const writer = createVaultWriter({
    stateRoot,
    accountId: 'acct-a',
    retryMs: 1,
    timers: {
      set(callback, delayMs) {
        // The retry runs by itself; renewal is driven by the test.
        if (delayMs === 1) return setTimeout(callback, delayMs);
        renew = callback;
        return callback;
      },
      clear() {},
    },
    lease: new VaultLeaseClient({
      async send() {
        return relay.held
          ? {
              status: 200,
              body: { fencingToken: 1, ttlMs: 600_000, headSequence: 3 },
            }
          : { status: 409, body: { error: 'lease_lost' } };
      },
    }),
  });
  return {
    writer,
    async lose() {
      relay.held = false;
      renew?.();
      await vi.waitFor(() => expect(writer.writable()).toBe(false));
    },
    async regain() {
      relay.held = true;
      await vi.waitFor(() => expect(writer.writable()).toBe(true));
    },
  };
}

describe('vault write gate', () => {
  it('generated REST API: refuses writes, keeps reads, re-enables on regain', async () => {
    record(false);
    const relay = relayWriter();
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    const handler = new APIGenerator(
      { basePath: '/api/v1' },
      { db, user: { id: 'owner' } },
    ).generateHandler();
    const url = 'http://127.0.0.1/api/v1/vaultgatenotes';
    const create = () =>
      handler(
        new Request(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'a' }),
        }),
      );
    expect((await create()).status).toBe(201);

    await relay.lose();
    const refused = await create();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: { code: 'must_restore_first', status: 409 },
    });
    const listed = await handler(new Request(url));
    expect(listed.status).toBe(200);
    expect(JSON.stringify(await listed.json())).toContain('"a"');

    await relay.regain();
    expect((await create()).status).toBe(201);
    await relay.writer.stop();
  });

  it('MCP: refuses writes with a structured error, keeps reads, re-enables', async () => {
    record(false);
    const relay = relayWriter();
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    const mcp = new MCPGenerator(
      { classNames: ['VaultGateNote'] },
      { db, user: { id: 'owner' }, permissions: [] },
    );
    const call = (name: string, args: Record<string, unknown>) =>
      mcp.handleToolCall({
        method: 'tools/call',
        params: { name, arguments: args },
      });
    await relay.lose();
    const refused = await call('vaultgatenote_create', { title: 'b' });
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toMatchObject({
      error: { code: 'must_restore_first' },
    });
    expect((await call('vaultgatenote_list', {})).isError).not.toBe(true);

    await relay.regain();
    expect(
      (await call('vaultgatenote_create', { title: 'b' })).isError,
    ).not.toBe(true);
    await relay.writer.stop();
  });

  it('marks a write after a publish as unpublished', async () => {
    record(false);
    installVaultWriteGate({ stateRoot });
    await (await note('a')).save();
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
  });

  it('another process honours the recorded state for saves and deletes', async () => {
    record(false);
    const item = await note('a');
    await item.save();
    const relay = relayWriter();
    await relay.writer.start();
    await relay.lose();
    record(false);
    // As a CLI process does: no relay signer, only the record.
    installVaultWriteGate({ stateRoot });
    await expect(item.save()).rejects.toMatchObject({
      code: 'must_restore_first',
    });
    await expect(item.delete()).rejects.toMatchObject({
      code: 'must_restore_first',
    });
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(false);

    // A restore settles it.
    clearVaultWriterRecord(stateRoot);
    await item.delete();
    await relay.writer.stop();
  });

  it('keeps the refusal on record after the app stops, not a held lease', async () => {
    record(false);
    const held = relayWriter();
    await held.writer.start();
    expect(readVaultWriterRecord(stateRoot)).toMatchObject({ state: 'held' });
    await held.writer.stop();
    expect(readVaultWriterRecord(stateRoot)).toBeNull();

    const lost = relayWriter();
    await lost.writer.start();
    await lost.lose();
    await lost.writer.stop();
    expect(readVaultWriterRecord(stateRoot)).toMatchObject({ state: 'lost' });
    expect(followsVaultAccount(stateRoot)).toBe(true);
  });
});
