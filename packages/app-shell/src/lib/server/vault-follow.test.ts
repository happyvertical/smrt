// The vault's write rule for the person's own app (#4810), with app-runtime's
// real record of the relay's last answer. `backup.test.ts` follows a real relay.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  admitVaultWrite,
  createVaultWriter,
  installVaultWriteGate,
  readVaultSyncRecord,
  recordedVaultWriterStatus,
  VAULT_WRITER_FILE,
  VaultLeaseClient,
  type VaultWriter,
  writeVaultSyncRecord,
} from '@happyvertical/smrt-app-runtime';
import { SessionService } from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostOwner } from '../../test/engine-principal.ts';
import { getHost } from './host.ts';
import { errorResponse } from './http.ts';
import { createShellMcpServer } from './mcp-server.ts';
import { callTool } from './policy.ts';
import { applyWaiting, openShell, type ShellHarness } from './test-support.ts';
import { admitAppWrite } from './vault-follow.ts';

let h: ShellHarness;
let state = '';
let ungate = () => {};
/** The runtime's own writer; absent: only the record is known. */
let writer: VaultWriter | undefined;

/** The relay's last answer, as the runtime records it. */
const answered = (value: string) =>
  writeFileSync(
    join(state, VAULT_WRITER_FILE),
    JSON.stringify({
      schemaVersion: 1,
      accountId: 'acct-a',
      state: value,
      pid: 1,
      validUntil: null,
    }),
    { mode: 0o600 },
  );
/** A place in the account: this computer published or restored before. */
const positioned = () =>
  writeVaultSyncRecord(state, {
    accountId: 'acct-a',
    baseSequence: 0,
    highestSeenSequence: 0,
    localWritesPending: false,
    lineage: [],
  });
const pending = () => {
  const record = readVaultSyncRecord(state);
  return record ? record.localWritesPending : null;
};
const add = async (title: string) => {
  const host = await getHost();
  return host.create(hostOwner(host), 'Chore', { title });
};
const count = async () => {
  const host = await getHost();
  return (await host.list(hostOwner(host), 'Chore')).length;
};

beforeEach(async () => {
  h = await openShell({
    admitAppWrite: () =>
      admitAppWrite({
        applicationStateRoot: () => state,
        vaultWriterStatus: async () => recordedVaultWriterStatus(state),
        admitVaultWrite: () => admitVaultWrite({ stateRoot: state, writer }),
      }),
  });
  state = h.dir;
  await callTool(h.owner, 'app_definemodel', {
    name: 'Chore',
    fields: { title: { type: 'text' } },
  });
  await applyWaiting(h.owner);
  await add('mine');
});
afterEach(async () => {
  ungate();
  ungate = () => {};
  await writer?.stop();
  writer = undefined;
  await h.close();
});

describe('the person’s app follows the vault', () => {
  it('is written as ever, and leaves no record, without a vault', async () => {
    await add('more');
    expect(await count()).toBe(2);
    expect(pending()).toBeNull();
  });

  it.each([
    'must-restore',
    'held-elsewhere',
    'superseded',
  ])('is read-only once the relay said %s', async (word) => {
    positioned();
    answered(word);
    await expect(add('lost')).rejects.toMatchObject({
      code: 'must_restore_first',
      vaultState: word,
    });
    expect(await count()).toBe(1);
    expect(pending()).toBe(false);
  });

  it.each([
    'held',
    'lost',
    'unavailable',
    'stopped',
  ])('stays writable for the last known writer when the lease is %s', async (word) => {
    positioned();
    answered(word);
    await add('more');
    expect(await count()).toBe(2);
    // A restore asks before it replaces this.
    expect(pending()).toBe(true);
  });

  it('waits for the first answer of the relay after the app started', async () => {
    positioned();
    let answer: () => void = () => undefined;
    writer = createVaultWriter({
      stateRoot: state,
      accountId: 'acct-a',
      lease: new VaultLeaseClient({
        send: () =>
          new Promise((resolve) => {
            answer = () =>
              resolve({
                status: 409,
                body: { error: 'must_restore_first', headSequence: 4 },
              });
          }),
      }),
    });
    void writer.start();
    const refused = expect(add('lost')).rejects.toMatchObject({
      vaultState: 'must-restore',
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    answer();
    await refused;
    expect(await count()).toBe(1);
  });

  it('is written while the relay never answered, and after a restart', async () => {
    answered('unavailable');
    await add('more');
    expect(await count()).toBe(2);
  });

  it('says why to a route, a tool and an MCP client, and still signs in', async () => {
    positioned();
    answered('must-restore');
    ungate = installVaultWriteGate({ stateRoot: state });
    const refused = await add('lost').catch((error: unknown) => error);
    const said = (refused as { publicMessage: string }).publicMessage;
    expect(said).toContain('Restore the latest snapshot');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = errorResponse(refused);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: said,
      code: 'must_restore_first',
    });
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
    await expect(
      callTool(h.owner, 'chore_create', { title: 'lost' }),
    ).rejects.toThrow(said);
    await expect(
      createShellMcpServer().callTool({
        name: 'chore_create',
        arguments: { title: 'lost' },
        principal: { ...h.owner, kind: 'human', scopes: [] },
      } as never),
    ).rejects.toMatchObject({ publicMessage: said, status: 409 });
    // A structural change waits in shell.db, which the runtime's gate covers.
    const change = await callTool(h.owner, 'app_addfield', {
      model: 'Chore',
      field: 'points',
      definition: { type: 'text' },
    });
    expect(change).toMatchObject({ isError: true });
    expect(JSON.stringify(change.content)).toContain(said);
    expect(await count()).toBe(1);

    const sessions = await SessionService.create({ db: h.db });
    const { token } = await sessions.createSession(
      h.owner.id,
      h.owner.tenantId,
    );
    expect(await sessions.loadSessionContextByToken(token)).not.toBeNull();
  });
});
