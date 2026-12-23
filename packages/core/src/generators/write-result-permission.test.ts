/**
 * A create or update answers the stored row only to a caller who may read it.
 * Anyone else gets the id and the fields they sent, on REST and in MCP tools
 * alike, and a protected field they name is refused whatever its value.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { field } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';
import { MCPGenerator } from './mcp.js';
import { APIGenerator } from './rest.js';

@smrt({
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
})
class ReceiptNote extends SmrtObject {
  @field() title = '';
  @field() secret = 'stored-default';
  @field({ sensitive: true }) pin = '';
  @field({ readonly: true }) stage = 'draft';

  override async save(): Promise<this> {
    // A value the model derives is the stored row's, not the caller's.
    if (this.title.startsWith('derive')) this.title = 'derived-by-model';
    return super.save();
  }
}

@smrt({
  api: { public: 'read', include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
})
class ReceiptOpen extends SmrtObject {
  @field() title = '';
  @field() secret = 'stored-default';
}

@smrt({
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
  tableStrategy: 'sti',
})
class ReceiptBase extends SmrtObject {
  @field() title = '';
  @field() secret = 'stored-default';
}
// Its own permission collection, not the base's.
@smrt({
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
  collection: 'receiptchildren',
})
class ReceiptChild extends ReceiptBase {}

const CLASSES = ['ReceiptNote', 'ReceiptOpen', 'ReceiptBase', 'ReceiptChild'];
const slug = (name: string, action: string) =>
  `${ObjectRegistry.getClass(name)?.collection}.${action}`;
const writes = (...names: string[]) =>
  names.flatMap((name) => [slug(name, 'create'), slug(name, 'update')]);

type Answer = { ok: boolean; body: Record<string, unknown>; text: string };
type Caller = {
  write(
    model: string,
    permissions: string[],
    data: Record<string, unknown>,
    id?: string,
  ): Promise<Answer>;
};

describe('a write answers the stored row only to a reader', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  const seed = async (model: string): Promise<string> => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    const row = await collection.create({ title: 'seeded', secret: 'hidden' });
    await row.save();
    return String(row.id);
  };

  beforeAll(async () => {
    db = await getTestDatabase({ classes: CLASSES });
  });
  afterAll(async () => {
    await db?.close?.();
  });

  const rest: Caller = {
    async write(model, permissions, data, id) {
      const handler = new APIGenerator(
        {
          basePath: '/api',
          resolvePrincipal: () => ({
            tenantId: null,
            allowCrossTenant: false,
            authenticated: true,
            userId: 'writer',
            permissions,
          }),
        },
        { db },
      ).generateHandler();
      const segment = ObjectRegistry.getClass(model)?.collection;
      const response = await handler(
        new Request(`http://localhost/api/${segment}${id ? `/${id}` : ''}`, {
          method: id ? 'PUT' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data),
        }),
      );
      const text = await response.text();
      return { ok: response.ok, body: JSON.parse(text), text };
    },
  };
  const mcp: Caller = {
    async write(model, permissions, data, id) {
      const generator = new MCPGenerator(
        { classNames: CLASSES },
        { db, user: { id: 'writer' }, permissions },
      );
      const name = `${model.toLowerCase()}_${id ? 'update' : 'create'}`;
      const response = await generator.handleToolCall({
        method: 'tools/call',
        params: {
          name,
          arguments: id ? { id, ...data } : data,
        },
      });
      // What a schema-checking client does with the answer.
      const tool = (await generator.generateTools()).find(
        (candidate) => candidate.name === name,
      );
      const valid = new Ajv2020({ strict: false }).compile(
        tool?.outputSchema as object,
      );
      expect(valid(response.structuredContent), JSON.stringify(response)).toBe(
        true,
      );
      return {
        ok: response.isError !== true,
        body: (response.structuredContent ?? {}) as Record<string, unknown>,
        text: JSON.stringify(response),
      };
    },
  };

  describe.each([
    ['REST', rest],
    ['MCP', mcp],
  ])('%s', (_name, caller) => {
    it('answers an empty update with the id alone', async () => {
      const id = await seed('ReceiptNote');
      const answer = await caller.write(
        'ReceiptNote',
        writes('ReceiptNote'),
        {},
        id,
      );
      expect(answer.ok).toBe(true);
      expect(answer.body).toEqual({ id });
      expect(answer.text).not.toContain('hidden');
    });

    it('answers an update with the fields sent, as sent', async () => {
      const id = await seed('ReceiptNote');
      const answer = await caller.write(
        'ReceiptNote',
        writes('ReceiptNote'),
        // Server-managed keys are skipped, so they are not read back.
        { title: 'derive', pin: '1234', created_at: '2001-01-01' },
        id,
      );
      expect(answer.body).toEqual({ id, title: 'derive' });
    });

    it('answers a create with the id and the fields sent', async () => {
      const answer = await caller.write('ReceiptNote', writes('ReceiptNote'), {
        title: 'mine',
      });
      expect(answer.ok).toBe(true);
      expect(answer.body).toEqual({
        id: expect.any(String),
        title: 'mine',
      });
    });

    it('answers a reader with the row', async () => {
      const permissions = [
        ...writes('ReceiptNote'),
        slug('ReceiptNote', 'read'),
      ];
      const id = await seed('ReceiptNote');
      const updated = await caller.write('ReceiptNote', permissions, {}, id);
      expect(updated.body).toMatchObject({ id, secret: 'hidden' });
      const created = await caller.write('ReceiptNote', permissions, {
        title: 'mine',
      });
      expect(created.body).toMatchObject({ secret: 'stored-default' });
    });

    it('answers any writer with the row of a publicly readable model', async () => {
      const id = await seed('ReceiptOpen');
      const answer = await caller.write(
        'ReceiptOpen',
        writes('ReceiptOpen'),
        {},
        id,
      );
      expect(answer.body).toMatchObject({ id, secret: 'hidden' });
    });

    it('refuses a read-only field alike whether or not the value is right', async () => {
      const id = await seed('ReceiptNote');
      const send = (stage: string) =>
        caller.write('ReceiptNote', writes('ReceiptNote'), { stage }, id);
      const right = await send('draft');
      const wrong = await send('final');
      expect(right.ok).toBe(false);
      expect(right.text).toBe(wrong.text);
    });

    it("asks the read permission of a subtype's row through its base", async () => {
      const id = await seed('ReceiptChild');
      const base = [
        ...writes('ReceiptBase', 'ReceiptChild'),
        slug('ReceiptBase', 'read'),
      ];
      const without = await caller.write('ReceiptBase', base, {}, id);
      expect(without.ok).toBe(true);
      expect(without.text).not.toContain('hidden');
      const held = await caller.write(
        'ReceiptBase',
        [...base, slug('ReceiptChild', 'read')],
        {},
        id,
      );
      expect(held.body).toMatchObject({ id, secret: 'hidden' });
    });

    it('asks for both models of a subtype created through its base', async () => {
      const grants = writes('ReceiptBase', 'ReceiptChild');
      const reads = [slug('ReceiptBase', 'read'), slug('ReceiptChild', 'read')];
      const data = {
        title: 'made',
        createType: ObjectRegistry.getClass('ReceiptChild')?.qualifiedName,
      };
      for (const held of [[], [reads[0]], [reads[1]]]) {
        const made = await caller.write(
          'ReceiptBase',
          [...grants, ...held],
          data,
        );
        expect(made.ok, made.text).toBe(true);
        expect(made.body).toEqual({ id: expect.any(String), title: 'made' });
      }
      const full = await caller.write(
        'ReceiptBase',
        [...grants, ...reads],
        data,
      );
      expect(full.body).toMatchObject({
        title: 'made',
        secret: 'stored-default',
      });
    });
  });

  it('answers the trusted operator of an MCP server with the row', async () => {
    const id = await seed('ReceiptNote');
    const response = await new MCPGenerator(
      { classNames: CLASSES },
      { db, user: { id: 'operator' }, trustedOperator: true },
    ).handleToolCall({
      method: 'tools/call',
      params: { name: 'receiptnote_update', arguments: { id } },
    });
    expect(response.structuredContent).toMatchObject({ secret: 'hidden' });
  });

  it('answers with the row where REST has no principal to ask', async () => {
    const id = await seed('ReceiptNote');
    const handler = new APIGenerator(
      {
        basePath: '/api',
        authMiddleware: () => async (request: Request) => request,
      },
      { db },
    ).generateHandler();
    const segment = ObjectRegistry.getClass('ReceiptNote')?.collection;
    const response = await handler(
      new Request(`http://localhost/api/${segment}/${id}`, {
        method: 'PUT',
        body: '{}',
      }),
    );
    expect(await response.json()).toMatchObject({ id, secret: 'hidden' });
  });
});
