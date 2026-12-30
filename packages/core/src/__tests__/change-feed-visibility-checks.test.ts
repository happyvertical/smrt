/**
 * Contributed change feed visibility checks (#6675): several packages and the
 * app each add one, and an entry is served only when all allow it.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendChange, ensureChangeFeedTable } from '../change-feed';
import {
  type ChangeFeedVisibilityCheck,
  getAuthorizedTenantScopedChangesSince,
  hasChangeFeedEntryVisibilityHook,
  isChangeFeedEntryVisible,
  registerChangeFeedVisibilityCheck,
  setChangeFeedEntryVisibility,
} from '../change-feed-authz';
import { publishChangeSignal, resetChangeSignals } from '../change-signals';
import { handleChangesRoute } from '../generators/changes-route';
import { buildChangeEventStream } from '../generators/events-route';
import { SmrtObject } from '../object';
import { ObjectRegistry, smrt } from '../registry';
import { manifestEntry } from '../registry/__tests__/helpers/consumer-workspace.js';
import { snapshotObjectRegistryState } from '../test-utils.js';
import { getTestDatabase } from '../testing/database';
import { emitTransports } from './fixtures/emitted-transports.js';

const TABLE = 'issue6675_rows';

@smrt({ api: { include: ['list', 'get'] } })
class VisibilityCheckNote extends SmrtObject {
  title = '';
}

describe('contributed change feed visibility checks (#6675)', () => {
  let db: DatabaseInterface;
  let disposers: Array<() => void> = [];

  const register = (name: string, check: ChangeFeedVisibilityCheck) => {
    const dispose = registerChangeFeedVisibilityCheck(name, check);
    disposers.push(dispose);
    return dispose;
  };
  const except =
    (...hidden: string[]): ChangeFeedVisibilityCheck =>
    ({ entries }) =>
      entries.map((entry) => !hidden.includes(entry.rowId ?? ''));

  const served = async () => {
    const page = await getAuthorizedTenantScopedChangesSince(db, {
      since: 0,
      locals: { user: 'u' },
    });
    return page.changes.map((entry) => entry.rowId);
  };

  beforeEach(async () => {
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: [],
    });
    await ensureChangeFeedTable(db);
    for (const rowId of ['a', 'b', 'c']) {
      await appendChange(db, { table: TABLE, rowId });
    }
  });

  afterEach(async () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    setChangeFeedEntryVisibility(undefined);
    resetChangeSignals();
    await db.close?.();
  });

  it('serves an entry only when every check and the hook allow it', async () => {
    register('one', except('a'));
    register('two', except('b'));
    expect(await served()).toEqual(['c']);
    setChangeFeedEntryVisibility(({ entry }) => entry.rowId !== 'c');
    expect(await served()).toEqual([]);
    setChangeFeedEntryVisibility(() => true);
    expect(await served()).toEqual(['c']);
  });

  it('keeps contributed checks when the hook is cleared', async () => {
    register('one', except('a'));
    setChangeFeedEntryVisibility(undefined);
    expect(hasChangeFeedEntryVisibilityHook()).toBe(true);
    expect(await served()).toEqual(['b', 'c']);
  });

  it('asks a check once per page, with only the entries still visible', async () => {
    const second = vi.fn(except());
    register('one', except('a'));
    register('two', second);
    await served();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second.mock.calls[0][0].entries.map((e) => e.rowId)).toEqual([
      'b',
      'c',
    ]);
    expect(second.mock.calls[0][0].db).toBe(db);
    expect(second.mock.calls[0][0].locals).toEqual({ user: 'u' });
  });

  const failures: Array<[string, ChangeFeedVisibilityCheck]> = [
    [
      'throws',
      () => {
        throw new Error(`cannot read ${TABLE} b`);
      },
    ],
    ['rejects', async () => Promise.reject(new Error(`no ${TABLE}`))],
    ['answers too few', () => [true]],
    ['answers no list', () => true as never],
  ];

  it.each(
    failures,
  )('fails the read and keeps the cursor when a check %s', async (_, answer) => {
    const dispose = register('failing', answer);
    const error = (await served().catch((e) => e)) as Error;
    expect(error).toBeInstanceOf(Error);
    for (const told of [TABLE, 'failing'])
      expect(`${error.message} ${String(error.cause)}`).not.toContain(told);
    const response = await handleChangesRoute(
      new Request('http://localhost/api/_changes'),
      { db, authMiddleware: () => async (req) => req },
    );
    expect(response.status).toBe(500);
    const body = await response.text();
    for (const told of [TABLE, 'failing', 'cursor', 'changes'])
      expect(body).not.toContain(told);
    dispose();
    expect(await served()).toEqual(['a', 'b', 'c']);
  });

  it('hides what a check answers with anything but true', async () => {
    register('odd', () => ['yes', 1, true] as never);
    expect(await served()).toEqual(['c']);
  });

  it('ends the event stream before an undecided entry and resumes there', async () => {
    const decide = vi.fn(except('a'));
    register('one', decide);
    const open = (cursor: number) =>
      buildChangeEventStream(db, {
        cursor,
        tenantScope: { enforced: false, tenantId: null },
        locals: undefined,
      }).getReader();
    const collect = (reader: ReturnType<typeof open>) => {
      const got = { text: '', done: false };
      void (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got.text += new TextDecoder().decode(value);
        }
        got.done = true;
      })();
      return got;
    };
    const lastId = (text: string) =>
      Number([...text.matchAll(/^id: (\d+)$/gm)].at(-1)?.[1]);

    const first = collect(open(0));
    await vi.waitFor(() => expect(first.text).toContain('"rowId":"c"'));
    decide.mockImplementation(() => {
      throw new Error('no');
    });
    await appendChange(db, { table: TABLE, rowId: 'd' });
    publishChangeSignal(db, {
      table: TABLE,
      operation: 'update',
      rowId: 'd',
      tenantId: null,
      seq: 4,
    });
    await vi.waitFor(() => expect(first.done).toBe(true));
    expect(first.text).not.toContain('"rowId":"d"');
    expect(lastId(first.text)).toBe(3);

    decide.mockImplementation(except('a'));
    const reader = open(lastId(first.text));
    const second = collect(reader);
    await vi.waitFor(() => expect(second.text).toContain('"rowId":"d"'));
    await reader.cancel();
  });

  it('drops a signal without a sequence that no check could decide', async () => {
    register('one', ({ entries }) => {
      if (entries.some(({ rowId }) => rowId === 'live-x'))
        throw new Error('no');
      return entries.map(() => true);
    });
    const reader = buildChangeEventStream(db, {
      cursor: 3,
      tenantScope: { enforced: false, tenantId: null },
      locals: undefined,
    }).getReader();
    let text = '';
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        text += new TextDecoder().decode(value);
      }
    })();
    await vi.waitFor(() => expect(text).toContain('id: 3'));
    for (const rowId of ['live-x', 'live-y'])
      publishChangeSignal(db, {
        table: TABLE,
        operation: 'update',
        rowId,
        tenantId: null,
        seq: 0,
      });
    await vi.waitFor(() => expect(text).toContain('live-y'));
    expect(text).not.toContain('live-x');
    await reader.cancel();
  });

  it('replaces a check by name; an old disposer leaves the new one', async () => {
    const first = register('one', except('a'));
    register('one', except('b'));
    first();
    expect(await served()).toEqual(['a', 'c']);
  });

  it('gives the single hook its documented request only', async () => {
    const hook = vi.fn((_request: object) => true);
    setChangeFeedEntryVisibility(hook);
    await served();
    expect(hook).toHaveBeenCalledTimes(3);
    expect(Object.keys(hook.mock.calls[0][0]).sort()).toEqual([
      'entry',
      'locals',
      'request',
    ]);
  });

  it('withholds a table known from a manifest until its check is registered', async () => {
    const table = 'issue6675_manifest_rows';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const restore = snapshotObjectRegistryState();
    try {
      const entry = manifestEntry({
        className: 'ManifestOnlyRow',
        packageName: '@issue6675/provider',
        filePath: '/fixture/row.ts',
        tableName: table,
        fields: {},
      });
      entry.decoratorConfig = {
        tableName: table,
        changeFeedCheck: 'provider:rows',
      };
      ObjectRegistry.registerFromManifest(
        '@issue6675/provider:ManifestOnlyRow',
        entry,
        '@issue6675/provider',
      );
      await appendChange(db, { table, rowId: 'provided' });
      expect(await served()).toEqual(['a', 'b', 'c']);
      // The app's own hook does not stand in for the check.
      setChangeFeedEntryVisibility(() => true);
      expect(await served()).toEqual(['a', 'b', 'c']);
      const single = { table, operation: 'update', tenantId: null, seq: 4 };
      const decide = () =>
        isChangeFeedEntryVisible(
          { locals: undefined },
          { ...single, rowId: 'provided' },
        );
      expect(await decide()).toBe(false);
      expect(
        logged.mock.calls.filter((call) => String(call).includes(table)),
      ).toHaveLength(1);
      register('provider:rows', except('a'));
      expect(await served()).toEqual(['b', 'c', 'provided']);
      expect(await decide()).toBe(true);
    } finally {
      logged.mockRestore();
      globalThis.__smrtChangeFeedRequiredChecks?.delete(table);
      restore();
    }
  });

  it('withholds a table of a subclass by the check its parent names', async () => {
    const restore = snapshotObjectRegistryState();
    const define = (className: string, table: string, parent?: string) => {
      const entry = manifestEntry({
        className,
        packageName: '@issue6675/provider',
        filePath: `/fixture/${className}.ts`,
        tableName: table,
        fields: {},
      });
      entry.decoratorConfig = {
        tableName: table,
        ...(parent ? {} : { changeFeedCheck: 'provider:rows' }),
      };
      if (parent) {
        entry.extends = parent;
        entry.extendsQualified = `@issue6675/provider:${parent}` as never;
      }
      ObjectRegistry.registerFromManifest(
        `@issue6675/provider:${className}`,
        entry,
        '@issue6675/provider',
      );
    };
    try {
      define('ManifestChild', 'issue6675_child_rows', 'ManifestParent');
      define('ManifestParent', 'issue6675_parent_rows');
      await appendChange(db, { table: 'issue6675_child_rows', rowId: 'child' });
      expect(await served()).toEqual(['a', 'b', 'c']);
      register('provider:rows', except('a'));
      expect(await served()).toEqual(['b', 'c', 'child']);
    } finally {
      globalThis.__smrtChangeFeedRequiredChecks?.delete(
        'issue6675_parent_rows',
      );
      restore();
    }
  });

  it('decides a single entry', async () => {
    register('one', except('a'));
    const entry = { table: TABLE, operation: 'update', tenantId: null, seq: 1 };
    const ctx = { locals: undefined };
    expect(await isChangeFeedEntryVisible(ctx, { ...entry, rowId: 'a' })).toBe(
      false,
    );
    expect(await isChangeFeedEntryVisible(ctx, { ...entry, rowId: 'b' })).toBe(
      true,
    );
  });

  it('applies on the REST route and on the event stream', async () => {
    register('one', except('a', 'live-a'));
    const response = await handleChangesRoute(
      new Request('http://localhost/api/_changes'),
      { db, authMiddleware: () => async (req) => req },
    );
    const body = (await response.json()) as { changes: { rowId: string }[] };
    expect(body.changes.map((entry) => entry.rowId)).toEqual(['b', 'c']);

    const stream = buildChangeEventStream(db, {
      cursor: 0,
      tenantScope: { enforced: false, tenantId: null },
      locals: undefined,
    });
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const pump = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        text += decoder.decode(value, { stream: true });
      }
    })();
    await vi.waitFor(() => expect(text).toContain('"rowId":"c"'));
    // Signals that carry no feed sequence are decided one by one.
    for (const rowId of ['live-a', 'live-b']) {
      publishChangeSignal(db, {
        table: TABLE,
        operation: 'update',
        rowId,
        tenantId: null,
        seq: 0,
      });
    }
    await vi.waitFor(() => expect(text).toContain('live-b'));
    expect(text).not.toContain('"rowId":"a"');
    expect(text).not.toContain('live-a');
    await reader.cancel();
    await pump;
  });

  it('applies on the emitted SvelteKit routes', {
    timeout: 60_000,
  }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smrt-feed-checks-'));
    const dbUrl = join(dir, 'app.db');
    const appDb = await getTestDatabase({
      type: 'sqlite',
      url: dbUrl,
      classes: ['VisibilityCheckNote'],
    });
    await ensureChangeFeedTable(appDb);
    const table = ObjectRegistry.getTableName('VisibilityCheckNote') as string;
    for (const rowId of ['a', 'b']) await appendChange(appDb, { table, rowId });
    const emitted = await emitTransports(['VisibilityCheckNote'], {
      db: appDb,
      dbUrl,
    });
    const segment = ObjectRegistry.getClass('VisibilityCheckNote')?.collection;
    const locals = { user: { id: 'u' }, permissions: [`${segment}.read`] };
    const read = async () => {
      const { status, body } = await emitted.http(
        '_changes/+server.ts',
        'GET',
        {
          url: 'http://localhost/api/_changes',
          locals,
        },
      );
      expect(status).toBe(200);
      return (body as { changes: { rowId: string }[] }).changes.map(
        (entry) => entry.rowId,
      );
    };
    try {
      expect(await read()).toEqual(['a', 'b']);
      register('one', except('a'));
      expect(await read()).toEqual(['b']);
      const failing = register('failing', () => {
        throw new Error('no');
      });
      await expect(read()).rejects.toThrow('could not be decided');
      failing();

      const { GET } = await emitted.route('_events/+server.ts');
      const url = 'http://localhost/api/_events?since=0';
      const response = await GET({
        url: new URL(url),
        request: new Request(url),
        locals,
        params: {},
        getClientAddress: () => '127.0.0.1',
      });
      const reader = (response.body as ReadableStream<Uint8Array>).getReader();
      let text = '';
      while (!text.includes('"rowId":"b"')) {
        const { done, value } = await reader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      await reader.cancel();
      expect(text).toContain('"rowId":"b"');
      expect(text).not.toContain('"rowId":"a"');
    } finally {
      emitted.dispose();
      await appDb.close?.();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
