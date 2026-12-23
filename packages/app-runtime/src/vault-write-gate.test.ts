/**
 * The vault write gate (#4810): when the relay says another device writes,
 * every object write is refused with `must_restore_first` through the
 * generated REST API and MCP; reads continue; regaining the lease re-enables
 * writes. An unreachable relay or a lapsed plan refuses nothing.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
import { VaultLeaseClient, type VaultRelayResponse } from './vault-lease.js';
import {
  readVaultSyncRecord,
  VAULT_SYNC_FILE,
  writeVaultSyncRecord,
} from './vault-sync-state.js';
import {
  admitVaultWrite,
  clearVaultWriterRecord,
  createVaultWriter,
  followsVaultAccount,
  installVaultWriteGate,
  leaveVaultAccount,
  readVaultWriterRecord,
  recordedVaultWriterStatus,
  requireVaultRestore,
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
    lineage: [{ sequence: 3, digest: 'a'.repeat(64) }],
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
          : { status: 409, body: { error: 'lease_held', holder: 'other' } };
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
  it('an upgraded device with a schema version 1 record stays writable, offline and with the lease', async () => {
    writeFileSync(
      join(stateRoot, VAULT_SYNC_FILE),
      '{"schemaVersion":1,"accountId":"acct-a","baseSequence":3,"highestSeenSequence":3,"localWritesPending":false}',
      { mode: 0o600 },
    );
    // Another process of the location, before the app or the relay answered.
    expect(recordedVaultWriterStatus(stateRoot).writable).toBe(true);
    const uninstall = installVaultWriteGate({ stateRoot });
    await (await note('offline')).save();
    uninstall();
    expect(readVaultSyncRecord(stateRoot)).toMatchObject({
      baseSequence: 3,
      legacyPosition: true,
      localWritesPending: true,
    });
    const { writer } = relayWriter();
    installVaultWriteGate({ stateRoot, writer });
    expect(await writer.start()).toBe('held');
    expect(writer.status()).toMatchObject({ writable: true });
    expect(writer.status()).not.toHaveProperty('vaultIssue');
    await (await note('held')).save();
    // The next snapshot must link to this position, so its digest comes first.
    const publish = () => writer.recordPublished(4, 'b'.repeat(64));
    expect(publish).toThrow('must be recorded first');
    const migrated = readVaultSyncRecord(stateRoot);
    if (!migrated) throw new Error('missing');
    const lineage = [{ sequence: 3, digest: 'a'.repeat(64) }];
    writeVaultSyncRecord(stateRoot, { ...migrated, lineage });
    publish();
    expect(readVaultSyncRecord(stateRoot)?.lineage).toEqual([
      { sequence: 4, digest: 'b'.repeat(64) },
      ...lineage,
    ]);
    expect(readVaultSyncRecord(stateRoot)).not.toHaveProperty('legacyPosition');
    await writer.stop();
  });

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
    expect(readVaultWriterRecord(stateRoot)).toMatchObject({
      state: 'held-elsewhere',
    });
    expect(followsVaultAccount(stateRoot)).toBe(true);
  });
});

describe('leaving the vault', () => {
  const gated = () =>
    GlobalInterceptors.getAll().some(
      ({ name }) => name === VAULT_WRITE_GATE_NAME,
    );

  it('forgets a refusal nobody could settle any more, in every process', async () => {
    record(false);
    requireVaultRestore(stateRoot, 'acct-a');
    installVaultWriteGate({ stateRoot });
    await expect((await note('lost')).save()).rejects.toMatchObject({
      code: 'must_restore_first',
    });
    leaveVaultAccount({ stateRoot });
    await (await note('kept')).save();
    expect(readVaultWriterRecord(stateRoot)).toBeNull();
    // What a CLI command reads.
    expect(recordedVaultWriterStatus(stateRoot).writable).toBe(true);
    // The place in the account is kept, and so is the note of the write.
    expect(readVaultSyncRecord(stateRoot)).toMatchObject({
      baseSequence: 3,
      localWritesPending: true,
    });
    // A restore while away: what is written after it is unpublished again.
    record(false);
    leaveVaultAccount({ stateRoot });
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(false);
    await (await note('after')).save();
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
  });

  it('stops the running writer, and the relay decides again after coming back', async () => {
    record(false);
    const first = relayWriter();
    installVaultWriteGate({ stateRoot, writer: first.writer });
    await first.writer.start();
    await first.lose();
    await expect((await note('lost')).save()).rejects.toMatchObject({
      vaultState: 'held-elsewhere',
    });
    leaveVaultAccount({ stateRoot, writer: first.writer });
    await (await note('kept')).save();
    // Neither its retry nor its end writes a record any more.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(readVaultWriterRecord(stateRoot)).toBeNull();

    const back = createVaultWriter({
      stateRoot,
      accountId: 'acct-a',
      lease: new VaultLeaseClient({
        send: async () => ({
          status: 409,
          body: { error: 'must_restore_first', headSequence: 9 },
        }),
      }),
    });
    expect(back.writable()).toBe(true);
    installVaultWriteGate({ stateRoot, writer: back });
    void back.start();
    await expect((await note('lost')).save()).rejects.toMatchObject({
      vaultState: 'must-restore',
    });
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
    await back.stop();
  });

  it('does not wait for a relay that hangs', async () => {
    record(false);
    const writer = createVaultWriter({
      stateRoot,
      accountId: 'acct-a',
      lease: new VaultLeaseClient({ send: () => new Promise(() => {}) }),
    });
    installVaultWriteGate({ stateRoot, writer });
    void writer.start();
    leaveVaultAccount({ stateRoot, writer });
    const before = Date.now();
    await (await note('kept')).save();
    expect(Date.now() - before).toBeLessThan(1_000);
  });

  it('a writer that is still giving its lease back leaves a newer record alone', async () => {
    record(false);
    let released: (() => void) | undefined;
    const answer = { fencingToken: 1, ttlMs: 600_000, headSequence: 3 };
    const writer = createVaultWriter({
      stateRoot,
      accountId: 'acct-a',
      lease: new VaultLeaseClient({
        send: (_method, path) =>
          path.endsWith('/release')
            ? new Promise((resolve) => {
                released = () => resolve({ status: 204, body: null });
              })
            : Promise.resolve({ status: 200, body: answer }),
      }),
    });
    await writer.start();
    const stopped = writer.stop();
    requireVaultRestore(stateRoot, 'acct-a');
    await vi.waitFor(() => expect(released).toBeDefined());
    released?.();
    await stopped;
    expect(readVaultWriterRecord(stateRoot)).toMatchObject({
      state: 'must-restore',
    });
  });

  it('an acquisition answered after leaving and coming back changes nothing the new writer recorded', async () => {
    record(false);
    const released: unknown[] = [];
    const armed: number[] = [];
    let answerFirst: (reply: VaultRelayResponse) => void = () => undefined;
    const granted = (fencingToken: number): VaultRelayResponse => ({
      status: 200,
      body: { fencingToken, ttlMs: 600_000, headSequence: 3 },
    });
    const writerOf = (
      name: number,
      acquire: () => Promise<VaultRelayResponse>,
    ) =>
      createVaultWriter({
        stateRoot,
        accountId: 'acct-a',
        timers: { set: () => armed.push(name), clear() {} },
        lease: new VaultLeaseClient({
          async send(_method, path, body) {
            if (path === '/v1/lease/acquire') return acquire();
            released.push(body?.fencingToken);
            return { status: 204, body: null };
          },
        }),
      });
    const first = writerOf(
      1,
      () =>
        new Promise((resolve) => {
          answerFirst = resolve;
        }),
    );
    const starting = first.start();
    // Returns although the relay has not answered.
    leaveVaultAccount({ stateRoot, writer: first });

    const second = writerOf(2, async () => granted(2));
    expect(await second.start()).toBe('held');
    second.recordPublished(4, 'b'.repeat(64));
    const position = readVaultSyncRecord(stateRoot);
    const holder = readVaultWriterRecord(stateRoot);
    expect(position).toMatchObject({
      baseSequence: 4,
      highestSeenSequence: 4,
      localWritesPending: false,
      lineage: [{ sequence: 4 }, { sequence: 3 }],
    });

    answerFirst(granted(1));
    const late = await starting;
    await first.stop();
    expect(readVaultSyncRecord(stateRoot)).toEqual(position);
    expect(late).toBe('stopped');
    expect(readVaultWriterRecord(stateRoot)).toEqual(holder);
    expect(released).toEqual([1]);
    expect(armed).toEqual([2]);
    expect(second.status()).toMatchObject({ state: 'held' });
    await second.stop();
  });

  it('leaves no gate and no file where there never was a vault', () => {
    leaveVaultAccount({ stateRoot });
    expect(gated()).toBe(false);
    expect(followsVaultAccount(stateRoot)).toBe(false);
  });
});

describe('an unreachable relay never blocks a device', () => {
  const HELD: VaultRelayResponse = {
    status: 200,
    body: { fencingToken: 1, ttlMs: 600_000, headSequence: 3 },
  };
  type Answer = VaultRelayResponse | 'offline' | 'hangs';

  /** A writer whose relay gives `answer.now` to every request. */
  function scripted(now: Answer, readyTimeoutMs = 20) {
    const answer = { now, asked: 0 };
    const delays: number[] = [];
    let retry: (() => void) | undefined;
    let renew: (() => void) | undefined;
    const wall = { now: 1_700_000_000_000 };
    const writer = createVaultWriter({
      stateRoot,
      accountId: 'acct-a',
      retryMs: 7,
      readyTimeoutMs,
      wallNow: () => wall.now,
      timers: {
        set(callback, delayMs) {
          if (delayMs === 200_000) renew = callback;
          else {
            delays.push(delayMs);
            retry = callback;
          }
          return callback;
        },
        clear() {},
      },
      lease: new VaultLeaseClient({
        async send() {
          answer.asked += 1;
          if (answer.now === 'hangs') return new Promise(() => undefined);
          if (answer.now === 'offline') throw new TypeError('fetch failed');
          return answer.now;
        },
      }),
    });
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    return {
      writer,
      answer,
      delays,
      wall,
      async retry() {
        retry?.();
        await settle();
      },
      async renew() {
        renew?.();
        await settle();
      },
    };
  }

  /** The status of a create through REST, and whether MCP refused one. */
  async function writeBoth() {
    const handler = new APIGenerator(
      { basePath: '/api/v1' },
      { db, user: { id: 'owner' } },
    ).generateHandler();
    const rest = await handler(
      new Request('http://127.0.0.1/api/v1/vaultgatenotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'a' }),
      }),
    );
    const mcp = await new MCPGenerator(
      { classNames: ['VaultGateNote'] },
      { db, user: { id: 'owner' }, permissions: [] },
    ).handleToolCall({
      method: 'tools/call',
      params: { name: 'vaultgatenote_create', arguments: { title: 'b' } },
    });
    return { rest: rest.status, mcpRefused: mcp.isError === true };
  }
  const WRITTEN = { rest: 201, mcpRefused: false };
  const REFUSED = { rest: 409, mcpRefused: true };

  it.each<[string, Answer]>([
    ['no network', 'offline'],
    ['a relay that hangs', 'hangs'],
    ['a server error', { status: 503, body: {} }],
    ['a rate limit', { status: 429, body: {} }],
  ])('writes from the start after a prior hold: %s', async (_name, now) => {
    record(false);
    const relay = scripted(now);
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    void relay.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    expect(relay.writer.status().writable).toBe(true);
    // The write is still accounted for as unpublished.
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
  });

  it('a lapsed subscription is shown, and does not stop writes', async () => {
    record(false);
    const relay = scripted({
      status: 402,
      body: { error: 'entitlement_lapsed' },
    });
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    expect(relay.writer.status()).toMatchObject({
      writable: true,
      vaultIssue: 'subscription-lapsed',
    });
    // CLI commands read the same verdict from the record.
    expect(recordedVaultWriterStatus(stateRoot)).toMatchObject({
      state: 'unavailable',
      writable: true,
    });
  });

  it.each<[string, Answer]>([
    ['grants the lease', HELD],
    [
      'says the account has newer data',
      { status: 409, body: { error: 'must_restore_first', headSequence: 4 } },
    ],
  ])('a device the relay never answered writes, also after a restart, until it %s', async (_name, answer) => {
    const chosen = scripted('offline');
    installVaultWriteGate({ stateRoot, writer: chosen.writer });
    await chosen.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    expect(chosen.writer.status()).toMatchObject({
      state: 'unavailable',
      writable: true,
      vaultIssue: 'relay-unavailable',
    });
    await chosen.writer.stop();
    // Another process of the location, between the two runs.
    expect(recordedVaultWriterStatus(stateRoot).writable).toBe(true);

    const relay = scripted('offline');
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    // No position is invented: restore-latest counts such a location as
    // unpublished, and vault-adopt can still keep its data.
    expect(readVaultSyncRecord(stateRoot)).toBeNull();

    relay.answer.now = answer;
    await relay.retry();
    expect(await writeBoth()).toEqual(answer === HELD ? WRITTEN : REFUSED);
    if (answer === HELD) {
      expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
      return;
    }
    // The answer holds without a position, offline and after a restart.
    expect(readVaultSyncRecord(stateRoot)).toBeNull();
    await relay.writer.stop();
    const restarted = scripted('offline');
    installVaultWriteGate({ stateRoot, writer: restarted.writer });
    await restarted.writer.start();
    expect(await writeBoth()).toEqual(REFUSED);
    expect(recordedVaultWriterStatus(stateRoot)).toMatchObject({
      writable: false,
      action: 'restore-first',
    });
  });

  it('admitVaultWrite waits for the first answer, as the gate does, and no longer than the bound', async () => {
    let reply: (response: VaultRelayResponse) => void = () => undefined;
    const late = createVaultWriter({
      stateRoot,
      accountId: 'acct-a',
      lease: new VaultLeaseClient({
        send: () =>
          new Promise((resolve) => {
            reply = resolve;
          }),
      }),
    });
    void late.start();
    const refused = expect(
      admitVaultWrite({ stateRoot, writer: late }),
    ).rejects.toMatchObject({
      code: 'must_restore_first',
      vaultState: 'held-elsewhere',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    reply({ status: 409, body: { error: 'lease_held' } });
    await refused;
    await late.stop();
    clearVaultWriterRecord(stateRoot);

    record(false);
    const silent = scripted('hangs');
    void silent.writer.start();
    await admitVaultWrite({ stateRoot, writer: silent.writer });
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
  });

  it('stays writable after its lease ran out, and asks again at once', async () => {
    record(false);
    const relay = scripted(HELD);
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    relay.answer.now = 'offline';
    relay.wall.now += 600_000;
    const asked = relay.answer.asked;
    expect(await writeBoth()).toEqual(WRITTEN);
    expect(relay.answer.asked).toBe(asked + 1);
    expect(relay.writer.status()).toMatchObject({ writable: true });
  });

  it('a damaged position record is shown, and does not stop writes', async () => {
    writeFileSync(join(stateRoot, VAULT_SYNC_FILE), '{}', { mode: 0o600 });
    const relay = scripted(HELD);
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    expect(relay.writer.status()).toMatchObject({
      writable: true,
      vaultIssue: 'position-unreadable',
    });
    expect(relay.answer.asked).toBe(0);
  });

  it('asks before the first write after the lease ran out', async () => {
    record(false);
    const relay = scripted(HELD, 3_000);
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    // The machine slept; another device took over meanwhile.
    relay.wall.now += 600_000;
    relay.answer.now = { status: 409, body: { error: 'lease_held' } };
    expect(await writeBoth()).toEqual(REFUSED);
    await relay.writer.stop();
    expect(relay.writer.writable()).toBe(false);
  });

  it('refuses once the relay names another holder, also offline and after a restart', async () => {
    record(false);
    const relay = scripted(HELD);
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    // The renewal is refused; the immediate new request says who writes.
    relay.answer.now = {
      status: 409,
      body: { error: 'lease_held', holder: 'device-b' },
    };
    await relay.renew();
    expect(await writeBoth()).toEqual(REFUSED);

    relay.answer.now = 'offline';
    await relay.retry();
    expect(relay.writer.status()).toMatchObject({ state: 'held-elsewhere' });
    expect(await writeBoth()).toEqual(REFUSED);
    await relay.writer.stop();

    const restarted = scripted('offline');
    installVaultWriteGate({ stateRoot, writer: restarted.writer });
    await restarted.writer.start();
    expect(await writeBoth()).toEqual(REFUSED);
    expect(recordedVaultWriterStatus(stateRoot).writable).toBe(false);
  });

  it('recovers by itself after a reconnect, or reports the divergence', async () => {
    record(false);
    const relay = scripted('offline');
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    // Unattended attempts back off while nobody answers.
    await relay.retry();
    await relay.retry();
    await relay.retry();
    expect(relay.delays).toEqual([7, 14, 28, 56]);

    relay.answer.now = HELD;
    await relay.retry();
    expect(relay.writer.status()).toEqual({
      configured: true,
      state: 'held',
      writable: true,
      action: null,
    });
    await relay.writer.stop();

    // The same, but another device published meanwhile.
    const behind = scripted('offline');
    installVaultWriteGate({ stateRoot, writer: behind.writer });
    await behind.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
    behind.answer.now = {
      status: 409,
      body: { error: 'must_restore_first', headSequence: 4 },
    };
    await behind.retry();
    expect(await writeBoth()).toEqual(REFUSED);
    expect(behind.writer.status()).toMatchObject({
      state: 'must-restore',
      action: 'restore-first',
    });
    // So restore-latest asks for --discard-local.
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
  });

  it('a relay whose head is behind this device does not make it read-only', async () => {
    record(false);
    const relay = scripted({
      status: 409,
      body: { error: 'must_restore_first', headSequence: 2 },
    });
    installVaultWriteGate({ stateRoot, writer: relay.writer });
    await relay.writer.start();
    expect(await writeBoth()).toEqual(WRITTEN);
  });

  it.each([
    true,
    false,
  ])('a location told to restore stays read-only (with a position: %s)', async (positioned) => {
    requireVaultRestore(stateRoot, 'acct-a');
    if (positioned) record(true);
    installVaultWriteGate({ stateRoot });
    expect(await writeBoth()).toEqual(REFUSED);
    clearVaultWriterRecord(stateRoot);
    expect(await writeBoth()).toEqual(WRITTEN);
  });
});
