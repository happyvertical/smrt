/**
 * A create whose natural key matches a stored row replaces that row only for a
 * caller who may also update it. Any other caller gets one conflict answer
 * that says nothing about the row, over REST, the emitted SvelteKit route, the
 * in-process MCP server and both emitted ones.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EmittedProject,
  emitTransports,
} from '../__tests__/fixtures/emitted-transports.js';
import { withAuditContext } from '../audit-context.js';
import { field } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';
import { MCPGenerator } from './mcp.js';
import { APIGenerator } from './rest.js';

@smrt({ packageName: '@fixture/create-replace' })
class ReplaceNote extends SmrtObject {
  @field() title = '';
  @field() body = '';
}

@smrt({ packageName: '@fixture/create-replace', conflictColumns: ['code'] })
class ReplaceCoded extends SmrtObject {
  @field() code = '';
  @field() title = '';
}

@smrt({ packageName: '@fixture/create-replace', audit: true })
class ReplaceAudited extends SmrtObject {
  @field() title = '';
}

@smrt({
  packageName: '@fixture/create-replace',
  api: { public: true },
  mcp: true,
})
class ReplaceOpen extends SmrtObject {
  @field() title = '';
}

@smrt({
  packageName: '@fixture/create-replace',
  api: { include: ['list', 'get', 'create'] },
  mcp: { include: ['list', 'get', 'create'] },
})
class ReplaceClosed extends SmrtObject {
  @field() title = '';
}

/** One key for the whole family, so a create can match a row of another type. */
@smrt({
  packageName: '@fixture/create-replace',
  tableStrategy: 'sti',
  conflictColumns: ['code'],
})
class ReplaceBase extends SmrtObject {
  @field() code = '';
  @field() title = '';
}
@smrt({ packageName: '@fixture/create-replace', collection: 'replacelefts' })
class ReplaceLeft extends ReplaceBase {}
@smrt({ packageName: '@fixture/create-replace', collection: 'replacerights' })
class ReplaceRight extends ReplaceBase {}

const CLASSES = [
  ReplaceNote,
  ReplaceCoded,
  ReplaceAudited,
  ReplaceOpen,
  ReplaceClosed,
  ReplaceBase,
  ReplaceLeft,
  ReplaceRight,
].map(({ name }) => name);
const segmentOf = (model: string) =>
  ObjectRegistry.getClass(model)?.collection as string;
const typeOf = (model: string) =>
  ObjectRegistry.getClass(model)?.qualifiedName as string;
const grants = (model: string, ...actions: string[]) =>
  actions.map((action) => `${segmentOf(model)}.${action}`);

type Row = Record<string, unknown>;
interface Answer {
  outcome: 'created' | 'conflict' | 'other';
  text: string;
}

describe('a request create over a stored row', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let emitted: EmittedProject;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-create-replace-'));
    const dbUrl = join(directory, 'app.db');
    db = await getTestDatabase({
      type: 'sqlite',
      url: dbUrl,
      classes: CLASSES,
    });
    emitted = await emitTransports(CLASSES, { db, dbUrl });
  }, 60_000);
  afterAll(async () => {
    emitted?.dispose();
    await db?.close?.();
    rmSync(directory, { recursive: true, force: true });
  });

  let sequence = 0;
  const key = () => `key-${++sequence}`;
  const seed = async (model: string, data: Row): Promise<Row> => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    const row = await collection.create(data);
    return stored(model, String(row.id));
  };
  const stored = async (model: string, id: string): Promise<Row> => {
    const { rows } = await db.query(
      `SELECT * FROM ${ObjectRegistry.getTableName(model)} WHERE id = $1`,
      id,
    );
    return rows[0] as Row;
  };

  type Create = (
    model: string,
    body: Row,
    permissions: string[],
    signedIn?: boolean,
  ) => Promise<Answer>;
  const answer = (status: number, body: unknown): Answer => ({
    outcome: status === 201 ? 'created' : status === 409 ? 'conflict' : 'other',
    text: JSON.stringify(body),
  });
  const toolAnswer = (result: {
    isError?: boolean;
    structuredContent?: unknown;
  }): Answer => {
    const text = JSON.stringify(result);
    return {
      outcome: !result.isError
        ? 'created'
        : text.includes('CREATE_CONFLICT')
          ? 'conflict'
          : 'other',
      text,
    };
  };

  const rest: Create = async (model, body, permissions, signedIn = true) => {
    const handler = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => ({
          tenantId: null,
          allowCrossTenant: false,
          authenticated: signedIn,
          ...(signedIn ? { userId: 'member', permissions } : {}),
        }),
      },
      { db },
    ).generateHandler();
    const response = await handler(
      new Request(`http://localhost/api/${segmentOf(model)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    return answer(response.status, await response.json());
  };
  const route: Create = async (model, body, permissions, signedIn = true) => {
    const result = await emitted.http(
      `${segmentOf(model)}/+server.ts`,
      'POST',
      {
        body,
        locals: signedIn ? { user: { id: 'member' }, permissions } : {},
      },
    );
    return answer(result.status, result.body);
  };
  const inProcess: Create = async (model, body, permissions, signedIn = true) =>
    toolAnswer(
      await new MCPGenerator(
        { classNames: CLASSES },
        { db, permissions, ...(signedIn ? { user: { id: 'member' } } : {}) },
      ).handleToolCall({
        method: 'tools/call',
        params: { name: `${model.toLowerCase()}_create`, arguments: body },
      }),
    );
  const servers = new Map<string, ReturnType<EmittedProject['mcp']>>();
  const emittedServer =
    (modular: boolean): Create =>
    async (model, body, permissions) => {
      const name = `${modular} ${permissions}`;
      const server =
        servers.get(name) ??
        emitted.mcp({
          modular,
          env: { SMRT_MCP_PERMISSIONS: permissions.join(',') },
        });
      servers.set(name, server);
      return toolAnswer(
        await (await server).call(`${model.toLowerCase()}_create`, body),
      );
    };

  describe.each<[string, Create]>([
    ['runtime REST', rest],
    ['the emitted route', route],
    ['in-process MCP', inProcess],
    ['the emitted single-file MCP server', emittedServer(false)],
    ['the emitted modular MCP server', emittedServer(true)],
  ])('%s', (_name, create) => {
    const refusedUnchanged = async (
      model: string,
      row: Row,
      body: Row,
      permissions: string[],
    ) => {
      const refused = await create(model, body, permissions);
      expect(refused.outcome, refused.text).toBe('conflict');
      expect(refused.text).not.toContain(String(row.id));
      expect(refused.text).not.toContain('stored');
      expect(await stored(model, String(row.id))).toEqual(row);
      return refused;
    };

    it('refuses a caller without the update permission', async () => {
      const slug = key();
      const note = await seed('ReplaceNote', { slug, title: 'stored' });
      await refusedUnchanged(
        'ReplaceNote',
        note,
        { slug, title: 'new' },
        grants('ReplaceNote', 'create', 'read'),
      );

      const code = key();
      const coded = await seed('ReplaceCoded', { code, title: 'stored' });
      await refusedUnchanged(
        'ReplaceCoded',
        coded,
        { code, title: 'new' },
        grants('ReplaceCoded', 'create'),
      );
    });

    it('replaces the row for a caller with both permissions', async () => {
      const slug = key();
      const row = await seed('ReplaceNote', {
        slug,
        title: 'stored',
        body: 'stored body',
      });
      const replaced = await create(
        'ReplaceNote',
        { slug, title: 'new' },
        grants('ReplaceNote', 'create', 'update'),
      );
      expect(replaced.outcome, replaced.text).toBe('created');
      expect(await stored('ReplaceNote', String(row.id))).toMatchObject({
        title: 'new',
        created_at: row.created_at,
      });
    });

    it('answers one caller of two concurrent creates', async () => {
      const slug = key();
      const held = grants('ReplaceNote', 'create');
      const answers = await Promise.all(
        ['first', 'second'].map((title) =>
          create('ReplaceNote', { slug, title }, held),
        ),
      );
      expect(answers.map(({ outcome }) => outcome).sort()).toEqual([
        'conflict',
        'created',
      ]);
      const notes = await ObjectRegistry.getCollection('ReplaceNote', { db });
      const rows = (await notes.list({ where: { slug } })) as unknown as Row[];
      expect(rows.map(({ title }) => title)).toEqual([
        answers[0].outcome === 'created' ? 'first' : 'second',
      ]);
    });

    it('never replaces an audited row', async () => {
      const slug = key();
      await withAuditContext(
        { actorId: 'member', writer: async () => {} },
        async () => {
          const row = await seed('ReplaceAudited', { slug, title: 'stored' });
          await refusedUnchanged(
            'ReplaceAudited',
            row,
            { slug, title: 'new' },
            grants('ReplaceAudited', 'create', 'update'),
          );
        },
      );
    });

    it('decides a row of another type under that type', async () => {
      const both = [
        ...grants('ReplaceBase', 'create', 'update'),
        ...grants('ReplaceLeft', 'create', 'update'),
      ];
      for (const createType of [undefined, typeOf('ReplaceLeft')]) {
        const code = key();
        const row = await seed('ReplaceRight', { code, title: 'stored' });
        const body = {
          code,
          title: 'new',
          ...(createType ? { createType } : {}),
        };
        await refusedUnchanged('ReplaceBase', row, body, both);

        const allowed = await create('ReplaceBase', body, [
          ...both,
          ...grants('ReplaceRight', 'read', 'update'),
        ]);
        // In process, a tool that creates a subtype is bound to that subtype's
        // rows, so a sibling's row is never adopted, whoever asks.
        const bound = create === inProcess && createType !== undefined;
        expect(allowed.outcome, allowed.text).toBe(
          bound ? 'conflict' : 'created',
        );
      }
    });

    it('needs the update permission of the model it was sent to', async () => {
      const code = key();
      const row = await seed('ReplaceLeft', { code, title: 'stored' });
      await refusedUnchanged(
        'ReplaceBase',
        row,
        { code, title: 'new', createType: typeOf('ReplaceLeft') },
        [
          ...grants('ReplaceBase', 'create'),
          ...grants('ReplaceLeft', 'create', 'update'),
        ],
      );
    });

    it('refuses where the surface closes updates', async () => {
      const slug = key();
      const row = await seed('ReplaceClosed', { slug, title: 'stored' });
      await refusedUnchanged(
        'ReplaceClosed',
        row,
        { slug, title: 'new' },
        grants('ReplaceClosed', 'create', 'update'),
      );
    });

    it('lets a public model be replaced by anyone who may update it', async () => {
      const slug = key();
      const row = await seed('ReplaceOpen', { slug, title: 'stored' });
      const replaced = await create(
        'ReplaceOpen',
        { slug, title: 'new' },
        [],
        false,
      );
      expect(replaced.outcome, replaced.text).toBe('created');
      expect(await stored('ReplaceOpen', String(row.id))).toMatchObject({
        title: 'new',
      });
    });
  });

  it('leaves a trusted operator and in-process creates as they were', async () => {
    const slug = key();
    const row = await seed('ReplaceNote', { slug, title: 'stored' });
    const result = toolAnswer(
      await new MCPGenerator(
        { classNames: CLASSES },
        { db, trustedOperator: true, user: { id: 'operator' } },
      ).handleToolCall({
        method: 'tools/call',
        params: {
          name: 'replacenote_create',
          arguments: { slug, title: 'operator' },
        },
      }),
    );
    expect(result.outcome, result.text).toBe('created');
    expect((await stored('ReplaceNote', String(row.id))).title).toBe(
      'operator',
    );
    const again = await seed('ReplaceNote', { slug, title: 'in process' });
    expect(again.id).toBe(row.id);
  });
});
