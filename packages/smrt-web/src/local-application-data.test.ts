import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ApplicationView } from './application-data.js';
import { createApplicationData } from './index.js';
import {
  createLocalApplicationData,
  type LocalApplicationIdentity,
  type LocalApplicationService,
} from './local-application-data.js';

const identity = {
  app: 'library',
  execution: 'installation',
  actor: 'reader',
  tenant: 'north',
  authorization: 'session',
  learner: 'student',
  contract: '1',
};

function text(input: unknown) {
  if (typeof input !== 'string' || !input) throw new Error('Expected text');
  return input;
}

function descriptor() {
  return {
    name: 'library.title',
    version: '1',
    policy: 'protected',
    dependencies: ['books'],
    parseParams: (input: unknown) => text(input).trim(),
    parseResult: text,
    load: vi.fn<ApplicationView<string, string>['load']>(async () => ({
      kind: 'data',
      value: 'hosted title',
      revision: '1',
    })),
  } satisfies ApplicationView<string, string>;
}

function local(
  service: LocalApplicationService,
  scope: LocalApplicationIdentity = identity,
) {
  const data = createLocalApplicationData(scope, service);
  onTestFinished(() => data.dispose());
  return data;
}

function library() {
  const dir = mkdtempSync(join(tmpdir(), 'smrt-local-'));
  let path = join(dir, 'sandbox-a.db');
  let port = 4100;
  let db = new DatabaseSync(path);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`
    CREATE TABLE books (tenant TEXT, id TEXT, title TEXT, revision INTEGER, PRIMARY KEY (tenant, id));
    CREATE TABLE grants (tenant TEXT, actor TEXT, id TEXT);
    INSERT INTO books VALUES ('north', 'a', 'local title', 1), ('north', 'b', 'private', 1), ('south', 'a', 'other tenant', 1);
    INSERT INTO grants VALUES ('north', 'reader', 'a'), ('north', 'reader', 'b'), ('south', 'other', 'a');
  `);
  function authorized(scope: LocalApplicationIdentity) {
    return (
      scope.app === identity.app &&
      scope.execution === identity.execution &&
      scope.authorization === identity.authorization &&
      scope.contract === identity.contract &&
      scope.learner === identity.learner
    );
  }
  const load = vi.fn<LocalApplicationService['load']>(
    async ({ scope, name, version, params, signal, revision }) => {
      signal.throwIfAborted();
      if (name !== 'library.title' || version !== '1' || !authorized(scope)) {
        return { kind: 'denied' };
      }
      const row = db
        .prepare(`
          SELECT title, revision FROM books JOIN grants USING (tenant, id)
          WHERE tenant = ? AND actor = ? AND id = ?
        `)
        .get(scope.tenant, scope.actor, text(params));
      if (!row) return { kind: 'denied' };
      const current = String(row.revision);
      return current === revision
        ? { kind: 'unchanged', revision: current }
        : { kind: 'data', value: row.title, revision: current };
    },
  );
  return {
    load,
    get launchUrl() {
      return `http://localhost:${port}/`;
    },
    rename(scope: LocalApplicationIdentity, id: string, title: string) {
      if (!authorized(scope)) return false;
      const result = db
        .prepare(`
          UPDATE books SET title = ?, revision = revision + 1
          WHERE tenant = ? AND id = ? AND EXISTS (
            SELECT 1 FROM grants WHERE tenant = books.tenant AND id = books.id AND actor = ?
          )
        `)
        .run(title, scope.tenant, id, scope.actor);
      return result.changes === 1;
    },
    revoke() {
      db.exec("DELETE FROM grants WHERE id = 'a' AND tenant = 'north'");
    },
    restart() {
      db.close();
      const next = join(dir, 'sandbox-b.db');
      renameSync(path, next);
      path = next;
      port++;
      db = new DatabaseSync(path);
    },
  };
}

it('binds canonical params and immutable identity to a qualified local operation', async () => {
  const host = library();
  const input = { ...identity };
  const data = local(host, input);
  input.actor = 'other';
  input.execution = 'changed';
  const view = descriptor();
  expect(() => data.open(view, '')).toThrow();
  const first = data.open(view, ' a ');
  const second = data.open(view, 'a');
  await vi.waitFor(() => expect(first.state.value).toBe('local title'));
  expect(second.state.value).toBe('local title');
  expect(host.load).toHaveBeenCalledTimes(1);
  const request = host.load.mock.calls[0][0];
  expect(request).toMatchObject({
    name: view.name,
    version: '1',
    params: 'a',
    scope: identity,
  });
  expect(Object.isFrozen(request.scope)).toBe(true);
  expect(data.scope).toMatchObject({
    mode: 'local',
    server: 'installation',
    principal: 'reader',
  });
  await first.refresh();
  expect(host.load.mock.calls[1][0].revision).toBe('1');
  expect(first.state.value).toBe('local title');
  expect(view.load).not.toHaveBeenCalled();
});

it('checks every scope dimension and resource without sharing grants or retained values', async () => {
  const host = library();
  const view = descriptor();
  const allowed = local(host).open(view, 'a');
  await vi.waitFor(() => expect(allowed.state.value).toBe('local title'));
  for (const key of Object.keys(identity)) {
    const rejected = local(host, { ...identity, [key]: 'other' }).open(
      view,
      'a',
    );
    await vi.waitFor(() => expect(rejected.state.status).toBe('denied'));
    expect(rejected.state.value).toBeUndefined();
  }
  const elsewhere = local(host, {
    ...identity,
    tenant: 'south',
    actor: 'other',
  });
  const alternate = elsewhere.open(view, 'a');
  await vi.waitFor(() => expect(alternate.state.value).toBe('other tenant'));
  const denied = elsewhere.open(view, 'b');
  await vi.waitFor(() => expect(denied.state.status).toBe('denied'));
  expect(alternate.state.value).toBeUndefined();
  expect(allowed.state.value).toBe('local title');
  expect(view.load).not.toHaveBeenCalled();
});

it('rechecks grants before accepting a revision and clears the owner on denial', async () => {
  const host = library();
  const data = local(host);
  const view = descriptor();
  const first = data.open(view, 'a');
  const other = data.open(view, 'b');
  await vi.waitFor(() => expect(other.state.value).toBe('private'));
  host.revoke();
  expect(host.rename(identity, 'a', 'unauthorized')).toBe(false);
  await first.refresh();
  expect(host.load.mock.calls.at(-1)?.[0].revision).toBe('1');
  expect(first.state).toEqual({ status: 'denied', value: undefined });
  expect(other.state).toEqual({ status: 'denied', value: undefined });
  expect(() => data.open(view, 'b')).toThrow();
});

it('reads local writes after invalidation and restart with a moved database', async () => {
  const host = library();
  const view = descriptor();
  const data = local(host);
  const first = data.open(view, 'a');
  await vi.waitFor(() => expect(first.state.value).toBe('local title'));
  expect(host.rename({ ...identity, tenant: 'south' }, 'a', 'wrong')).toBe(
    false,
  );
  expect(host.rename(identity, 'a', 'updated')).toBe(true);
  data.invalidate(['books']);
  await vi.waitFor(() => expect(first.state.value).toBe('updated'));
  await data.dispose();
  expect(first.state.value).toBeUndefined();
  const previousUrl = host.launchUrl;
  host.restart();
  expect(host.launchUrl).not.toBe(previousUrl);
  const restarted = local(host);
  expect(restarted.scope).toEqual(data.scope);
  const next = restarted.open(view, 'a');
  await vi.waitFor(() => expect(next.state.value).toBe('updated'));
  expect(host.load.mock.calls.at(-1)?.[0].revision).toBeUndefined();
});

it('aborts pending operations on suspension and disposal and reauthorizes on resume', async () => {
  const host = library();
  const data = local(host);
  const view = descriptor();
  const first = data.open(view, 'a');
  await vi.waitFor(() => expect(first.state.value).toBe('local title'));
  const late =
    Promise.withResolvers<
      Awaited<ReturnType<LocalApplicationService['load']>>
    >();
  host.load.mockReturnValueOnce(late.promise);
  const refresh = first.refresh();
  data.suspend();
  expect(host.load.mock.calls.at(-1)?.[0].signal.aborted).toBe(true);
  expect(first.state.value).toBeUndefined();
  expect(() => data.open(view, 'a')).toThrow();
  await refresh;
  data.resume();
  await vi.waitFor(() => expect(first.state.value).toBe('local title'));
  expect(host.load.mock.calls.at(-1)?.[0].revision).toBeUndefined();
  late.resolve({ kind: 'data', value: 'stale' });
  await late.promise;
  expect(first.state.value).toBe('local title');
  const pending =
    Promise.withResolvers<
      Awaited<ReturnType<LocalApplicationService['load']>>
    >();
  host.load.mockReturnValueOnce(pending.promise);
  void first.refresh();
  await data.dispose();
  expect(host.load.mock.calls.at(-1)?.[0].signal.aborted).toBe(true);
  pending.resolve({ kind: 'data', value: 'after close' });
  await pending.promise;
  expect(first.state.value).toBeUndefined();
});

it('rejects mixed identity, hosted access and offline fallback across mode switches', async () => {
  const host = library();
  const view = descriptor();
  const data = local(host);
  for (const input of [
    { ...identity, execution: ' ' },
    { ...identity, actor: '' },
    { ...identity, server: 'hosted' },
    { ...identity, port: 3000 },
    { ...identity, directory: '/sandbox' },
    {
      ...identity,
      get execution() {
        return 'installation';
      },
    },
  ])
    expect(() => createLocalApplicationData(input, host)).toThrow();
  expect(() => createApplicationData(data.scope)).toThrow();
  expect(() => data.open({ ...view, policy: 'public' }, 'a')).toThrow();
  expect(() => data.open({ ...view, name: 'title' }, 'a')).toThrow();
  expect(() => data.open({ ...view, offlineMaxAgeMs: 1000 }, 'a')).toThrow();
  expect(() =>
    data.seed(view, 'a', {
      scope: data.scope,
      name: view.name,
      version: '1',
      value: 'hosted title',
    }),
  ).toThrow();
  expect(() =>
    data.collection({
      name: 'books',
      className: 'Book',
      endpoint: '/books',
      idField: 'id',
      fields: {},
      actions: ['list'],
    }),
  ).toThrow();
  expect(host.load).not.toHaveBeenCalled();
  host.load.mockRejectedValueOnce(new Error('service unavailable'));
  const failed = data.open(view, 'a');
  await vi.waitFor(() => expect(failed.state.status).toBe('error'));
  expect(view.load).not.toHaveBeenCalled();
  // An untyped service cannot opt a local owner into hosted persistence.
  host.load.mockResolvedValueOnce({ kind: 'offline' } as never);
  await failed.refresh();
  expect(failed.state).toEqual({ status: 'error', value: undefined });
  await data.dispose();
  const hosted = createApplicationData({ ...data.scope, mode: 'hosted' });
  onTestFinished(() => hosted.dispose());
  const next = hosted.open(view, 'a');
  await vi.waitFor(() => expect(next.state.value).toBe('hosted title'));
  expect(view.load).toHaveBeenCalledTimes(1);
  expect(host.load).toHaveBeenCalledTimes(2);
});
