/**
 * A request that writes a linked record (`writeThrough`) needs what a direct
 * request on the linked model needs: `.create` for a new record, `.update` for
 * a stored one it matches or already links. Every transport decides it alike,
 * for a create and for an update of the record that carries the link.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EmittedProject,
  emitTransports,
} from '../__tests__/fixtures/emitted-transports.js';
import { withAuditContext } from '../audit-context.js';
import { field, foreignKey } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';
import { MCPGenerator } from './mcp.js';
import { linkedWritePermissions } from './read-access.js';
import { APIGenerator } from './rest.js';

@smrt({ packageName: '@fixture/linked-write', conflictColumns: ['email'] })
class LinkedContact extends SmrtObject {
  @field() name = '';
  @field() email = '';
}
@smrt({
  packageName: '@fixture/linked-write',
  conflictColumns: ['code'],
  writeThrough: { contactId: { fields: ['name', 'email'] } },
})
class LinkedClient extends SmrtObject {
  @field() code = '';
  @field() title = '';
  @foreignKey(LinkedContact) contactId: string | null = null;
}
@smrt({
  packageName: '@fixture/linked-write',
  audit: true,
  writeThrough: { contactId: { fields: ['name', 'email'] } },
})
class LinkedAudited extends SmrtObject {
  @field() title = '';
  @foreignKey(LinkedContact) contactId: string | null = null;
}

/** Neither surface opens an update or a create of this one. */
@smrt({
  packageName: '@fixture/linked-write',
  conflictColumns: ['email'],
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
})
class LinkedClosed extends SmrtObject {
  @field() name = '';
  @field() email = '';
}
@smrt({
  packageName: '@fixture/linked-write',
  writeThrough: { contactId: { fields: ['name', 'email'] } },
})
class LinkedToClosed extends SmrtObject {
  @field() title = '';
  @foreignKey(LinkedClosed) contactId: string | null = null;
}

/** The link names the base; a linked row may be of its subtype. */
@smrt({ packageName: '@fixture/linked-write', tableStrategy: 'sti' })
class LinkedParty extends SmrtObject {
  @field() name = '';
}
@smrt({ packageName: '@fixture/linked-write', collection: 'linkedpeople' })
class LinkedPerson extends LinkedParty {}
@smrt({
  packageName: '@fixture/linked-write',
  writeThrough: { partyId: { fields: ['name'] } },
})
class LinkedMember extends SmrtObject {
  @field() title = '';
  @foreignKey(LinkedParty) partyId: string | null = null;
}

const CLASSES = [
  LinkedParty,
  LinkedPerson,
  LinkedMember,
  LinkedContact,
  LinkedClient,
  LinkedAudited,
  LinkedClosed,
  LinkedToClosed,
].map(({ name }) => name);
const segmentOf = (model: string) =>
  ObjectRegistry.getClass(model)?.collection as string;
const grants = (model: string, ...actions: string[]) =>
  actions.map((action) => `${segmentOf(model)}.${action}`);

type Row = Record<string, unknown>;
type Outcome = 'written' | 'conflict' | 'forbidden' | 'other';
interface Answer {
  outcome: Outcome;
  text: string;
}
/** A create, or an update of the row `id` names. */
type Write = (
  model: string,
  id: string | null,
  body: Row,
  permissions: string[],
) => Promise<Answer>;

describe('a request that writes a linked record', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let emitted: EmittedProject;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-linked-write-'));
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
  const email = () => `person-${++sequence}@example.test`;
  const seed = async (model: string, data: Row): Promise<string> => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    return String((await collection.create(data)).id);
  };
  const stored = async (model: string, id: unknown): Promise<Row> =>
    (
      await db.query(
        `SELECT * FROM ${ObjectRegistry.getTableName(model)} WHERE id = $1`,
        id,
      )
    ).rows[0] as Row;
  const contactsWith = async (address: string, model = 'LinkedContact') =>
    (
      await db.query(
        `SELECT name FROM ${ObjectRegistry.getTableName(model)} WHERE email = $1`,
        address,
      )
    ).rows.map(({ name }) => name);

  const httpAnswer = (status: number, body: unknown): Answer => ({
    outcome:
      status < 300
        ? 'written'
        : status === 409
          ? 'conflict'
          : status === 403
            ? 'forbidden'
            : 'other',
    text: JSON.stringify(body),
  });
  const toolAnswer = (result: { isError?: boolean }): Answer => {
    const text = JSON.stringify(result);
    return {
      outcome: !result.isError
        ? 'written'
        : text.includes('CREATE_CONFLICT')
          ? 'conflict'
          : text.includes('PERMISSION_DENIED')
            ? 'forbidden'
            : 'other',
      text,
    };
  };
  const syncAnswer = (body: unknown): Answer => {
    const { status, reason } = (
      body as { results: Array<{ status: string; reason?: string }> }
    ).results[0];
    return {
      outcome:
        status === 'applied'
          ? 'written'
          : reason === 'id_conflict'
            ? 'conflict'
            : reason === 'forbidden'
              ? 'forbidden'
              : 'other',
      text: JSON.stringify(body),
    };
  };
  const syncBatch = (model: string, id: string | null, payload: Row) => ({
    items: [
      {
        itemId: 'one',
        object: segmentOf(model),
        op: id ? 'update' : 'create',
        id: id ?? randomUUID(),
        payload,
      },
    ],
  });
  const restCall = async (
    path: string,
    method: string,
    body: unknown,
    permissions: string[],
  ) => {
    const handler = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => ({
          tenantId: null,
          allowCrossTenant: false,
          authenticated: true,
          userId: 'member',
          permissions,
        }),
      },
      { db },
    ).generateHandler();
    const response = await handler(
      new Request(`http://localhost/api/${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  };

  const rest: Write = async (model, id, body, permissions) => {
    const answer = await restCall(
      [segmentOf(model), ...(id ? [id] : [])].join('/'),
      id ? 'PUT' : 'POST',
      body,
      permissions,
    );
    return httpAnswer(answer.status, answer.body);
  };
  const route: Write = async (model, id, body, permissions) => {
    const answer = await emitted.http(
      `${segmentOf(model)}/${id ? '[id]/' : ''}+server.ts`,
      id ? 'PUT' : 'POST',
      {
        body,
        ...(id ? { params: { id } } : {}),
        locals: { user: { id: 'member' }, permissions },
      },
    );
    return httpAnswer(answer.status, answer.body);
  };
  const toolCall = (model: string, id: string | null, body: Row) =>
    [
      `${model.toLowerCase()}_${id ? 'update' : 'create'}`,
      { ...body, ...(id ? { id } : {}) },
    ] as const;
  const inProcess: Write = async (model, id, body, permissions) => {
    const [name, args] = toolCall(model, id, body);
    return toolAnswer(
      await new MCPGenerator(
        { classNames: CLASSES },
        { db, permissions, user: { id: 'member' } },
      ).handleToolCall({
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    );
  };
  const servers = new Map<string, ReturnType<EmittedProject['mcp']>>();
  const emittedServer =
    (modular: boolean): Write =>
    async (model, id, body, permissions) => {
      const key = `${modular} ${permissions}`;
      const server =
        servers.get(key) ??
        emitted.mcp({
          modular,
          env: { SMRT_MCP_PERMISSIONS: permissions.join(',') },
        });
      servers.set(key, server);
      return toolAnswer(
        await (await server).call(...toolCall(model, id, body)),
      );
    };
  const restSync: Write = async (model, id, body, permissions) =>
    syncAnswer(
      (
        await restCall(
          'sync/apply',
          'POST',
          syncBatch(model, id, body),
          permissions,
        )
      ).body,
    );
  const routeSync: Write = async (model, id, body, permissions) =>
    syncAnswer(
      (
        await emitted.http('sync/apply/+server.ts', 'POST', {
          body: syncBatch(model, id, body),
          locals: { user: { id: 'member' }, permissions },
        })
      ).body,
    );

  describe.each<[string, Write]>([
    ['runtime REST', rest],
    ['the emitted route', route],
    ['in-process MCP', inProcess],
    ['the emitted single-file MCP server', emittedServer(false)],
    ['the emitted modular MCP server', emittedServer(true)],
    ['runtime sync', restSync],
    ['the emitted sync route', routeSync],
  ])('%s', (_name, write) => {
    const own = grants('LinkedClient', 'create', 'update');
    const expectOutcome = (answer: Answer, outcome: Outcome) =>
      expect(answer.outcome, answer.text).toBe(outcome);

    describe.each([
      ['an update', true],
      ['a create', false],
    ])('%s', (_operation, update) => {
      const target = async () =>
        update ? await seed('LinkedClient', { code: email() }) : null;
      const bodyFor = (address: string) => ({
        ...(update ? {} : { code: address }),
        title: 'new',
        name: 'Sent',
        email: address,
      });

      it('needs the create permission for a new linked record', async () => {
        const address = email();
        const id = await target();
        expectOutcome(
          await write('LinkedClient', id, bodyFor(address), [
            ...own,
            ...grants('LinkedContact', 'read', 'update'),
          ]),
          'forbidden',
        );
        expect(await contactsWith(address)).toEqual([]);
        if (id) {
          expect(await stored('LinkedClient', id)).toMatchObject({
            title: '',
            contact_id: null,
          });
        }
        expectOutcome(
          await write('LinkedClient', id, bodyFor(address), [
            ...own,
            ...grants('LinkedContact', 'create'),
          ]),
          'written',
        );
        expect(await contactsWith(address)).toEqual(['Sent']);
      });

      it('needs the update permission for a stored one it matches', async () => {
        const address = email();
        const contact = await seed('LinkedContact', {
          name: 'stored',
          email: address,
        });
        const before = await stored('LinkedContact', contact);
        const id = await target();
        const refused = await write('LinkedClient', id, bodyFor(address), [
          ...own,
          ...grants('LinkedContact', 'read', 'create'),
        ]);
        expectOutcome(refused, 'conflict');
        expect(refused.text).not.toContain(contact);
        expect(await stored('LinkedContact', contact)).toEqual(before);
        expectOutcome(
          await write('LinkedClient', id, bodyFor(address), [
            ...own,
            ...grants('LinkedContact', 'create', 'update'),
          ]),
          'written',
        );
        expect(await contactsWith(address)).toEqual(['Sent']);
      });

      it('writes no record of a model its surface closes', async () => {
        const address = email();
        const everything = [
          ...grants('LinkedToClosed', 'create', 'update'),
          ...grants('LinkedClosed', 'create', 'update'),
        ];
        const id = update ? await seed('LinkedToClosed', {}) : null;
        const body = { title: 'new', name: 'Sent', email: address };
        expectOutcome(
          await write('LinkedToClosed', id, body, everything),
          'forbidden',
        );
        expect(await contactsWith(address, 'LinkedClosed')).toEqual([]);
      });
    });

    it('needs no update permission of its own model to create', async () => {
      const address = email();
      await seed('LinkedContact', { name: 'stored', email: address });
      expectOutcome(
        await write(
          'LinkedClient',
          null,
          { code: address, name: 'Sent', email: address },
          [
            ...grants('LinkedClient', 'create'),
            ...grants('LinkedContact', 'create', 'update'),
          ],
        ),
        'written',
      );
    });

    it('needs the update permission to edit the current link', async () => {
      const address = email();
      const contactId = await seed('LinkedContact', {
        name: 'stored',
        email: address,
      });
      const id = await seed('LinkedClient', { code: address, contactId });
      const body = { title: 'new', name: 'Sent' };
      const refused = await write('LinkedClient', id, body, [
        ...own,
        ...grants('LinkedContact', 'read', 'create'),
      ]);
      expectOutcome(refused, 'conflict');
      expect(await contactsWith(address)).toEqual(['stored']);
      expect((await stored('LinkedClient', id)).title).toBe('');

      // Its own fields stay writable without it.
      expectOutcome(
        await write('LinkedClient', id, { title: 'own' }, own),
        'written',
      );
      expectOutcome(
        await write('LinkedClient', id, body, [
          ...own,
          ...grants('LinkedContact', 'update'),
        ]),
        'written',
      );
      expect(await contactsWith(address)).toEqual(['Sent']);
    });

    it('decides a linked row of a subtype under that subtype', async () => {
      const partyId = await seed('LinkedPerson', { name: 'stored' });
      const id = await seed('LinkedMember', { partyId });
      const held = [
        ...grants('LinkedMember', 'update'),
        ...grants('LinkedParty', 'update'),
      ];
      const name = async () => (await stored('LinkedPerson', partyId)).name;
      expectOutcome(
        await write('LinkedMember', id, { name: 'Sent' }, held),
        'conflict',
      );
      expect(await name()).toBe('stored');
      expectOutcome(
        await write('LinkedMember', id, { name: 'Sent' }, [
          ...held,
          ...grants('LinkedPerson', 'update'),
        ]),
        'written',
      );
      expect(await name()).toBe('Sent');
    });

    it('leaves a current link its surface closes unchanged', async () => {
      const address = email();
      const contactId = await seed('LinkedClosed', {
        name: 'stored',
        email: address,
      });
      const id = await seed('LinkedToClosed', { contactId });
      expectOutcome(
        await write('LinkedToClosed', id, { name: 'Sent' }, [
          ...grants('LinkedToClosed', 'update'),
          ...grants('LinkedClosed', 'create', 'update'),
        ]),
        'conflict',
      );
      expect(await contactsWith(address, 'LinkedClosed')).toEqual(['stored']);
    });

    it('decides an audited record alike and records the change once', async () => {
      const address = email();
      const id = await seedAudited();
      const entries: Row[] = [];
      const held = grants('LinkedAudited', 'update');
      const body = { title: 'new', name: 'Sent', email: address };
      const audited = (permissions: string[]) =>
        withAuditContext(
          {
            actorId: 'member',
            writer: async (entry: unknown) => {
              entries.push(entry as Row);
            },
          } as never,
          () => write('LinkedAudited', id, body, permissions),
        );
      expectOutcome(await audited(held), 'forbidden');
      expect(await contactsWith(address)).toEqual([]);
      entries.length = 0;
      expectOutcome(
        await audited([...held, ...grants('LinkedContact', 'create')]),
        'written',
      );
      expect(await contactsWith(address)).toEqual(['Sent']);
      expect(entries).toHaveLength(1);
      expect(JSON.stringify(entries[0])).toContain('"before"');
      expect(JSON.stringify(entries[0])).toContain('new');
    });
  });

  const seedAudited = () =>
    withAuditContext({ actorId: 'member', writer: async () => {} }, () =>
      seed('LinkedAudited', {}),
    );

  it('lists what an offered write needs on the linked models', async () => {
    const needed = async (model: string, action: string) =>
      (await linkedWritePermissions(model, action)).sort();
    expect(await needed('LinkedMember', 'update')).toEqual(
      [
        ...grants('LinkedParty', 'create', 'update'),
        ...grants('LinkedPerson', 'update'),
      ].sort(),
    );
    expect(await needed('LinkedClient', 'create')).toEqual(
      grants('LinkedContact', 'create', 'update'),
    );
    expect(await needed('LinkedClient', 'read')).toEqual([]);
    expect(await needed('LinkedContact', 'update')).toEqual([]);
  });

  it('leaves a trusted operator as it was', async () => {
    const address = email();
    const id = await seed('LinkedClient', { code: address });
    const result = toolAnswer(
      await new MCPGenerator(
        { classNames: CLASSES },
        { db, trustedOperator: true, user: { id: 'operator' } },
      ).handleToolCall({
        method: 'tools/call',
        params: {
          name: 'linkedclient_update',
          arguments: { id, name: 'Sent', email: address },
        },
      }),
    );
    expect(result.outcome, result.text).toBe('written');
    expect(await contactsWith(address)).toEqual(['Sent']);
  });
});
