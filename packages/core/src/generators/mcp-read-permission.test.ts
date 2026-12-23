/**
 * MCP tools read a collection only for a caller holding what the collection's
 * list and get routes require: `<collection>.read`, or the alias a read-only
 * tool declares. The REST handler answers a linked display label by the same
 * rule for the linked model.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SmrtCollection } from '../collection.js';
import { field, foreignKey } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';
import { MCPGenerator } from './mcp.js';
import type { APIRequestPrincipal } from './request-principal.js';
import { APIGenerator } from './rest.js';

@smrt({ api: false })
class GatedOwner extends SmrtObject {
  @field() name = '';
}
class GatedOwnerCollection extends SmrtCollection<GatedOwner> {
  static readonly _itemClass = GatedOwner;
}

@smrt({
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  display: { label: { via: 'ownerId', field: 'name', fallback: 'No owner' } },
})
class GatedMemo extends SmrtObject {
  @foreignKey(GatedOwner) ownerId = '';
  @field() title = '';
}
class GatedMemoCollection extends SmrtCollection<GatedMemo> {
  static readonly _itemClass = GatedMemo;
}

@smrt({ api: { public: 'read' }, mcp: { include: ['list'] } })
class OpenMemo extends SmrtObject {
  @field() title = '';
}

const read = (name: string) =>
  `${ObjectRegistry.getClass(name)?.collection}.read`;

describe('reads require <collection>.read', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let memoId = '';

  beforeAll(async () => {
    ObjectRegistry.registerCollection('GatedOwner', GatedOwnerCollection);
    ObjectRegistry.registerCollection('GatedMemo', GatedMemoCollection);
    db = await getTestDatabase({
      classes: ['GatedOwner', 'GatedMemo', 'OpenMemo'],
    });
    const owners = await GatedOwnerCollection.create({ db });
    const owner = await owners.create({ name: 'Ada' });
    await owner.save();
    const memos = await GatedMemoCollection.create({ db });
    const memo = await memos.create({
      title: 'quarterly',
      ownerId: String(owner.id),
    });
    await memo.save();
    memoId = String(memo.id);
  });

  afterAll(async () => {
    await db?.close?.();
  });

  describe('MCP tools', () => {
    const call = async (
      tool: string,
      context: { permissions?: string[]; trustedOperator?: boolean },
      args: Record<string, unknown> = {},
    ) => {
      const response = await new MCPGenerator(
        { classNames: ['GatedMemo', 'OpenMemo'] },
        { db, user: { id: 'member' }, ...context },
      ).handleToolCall({
        method: 'tools/call',
        params: { name: tool, arguments: args },
      });
      return {
        refused: response.isError === true,
        text: JSON.stringify(response),
      };
    };

    it('serves list and get to a holder of the grant', async () => {
      const permissions = [read('GatedMemo')];
      const listed = await call('gatedmemo_list', { permissions });
      expect(listed.refused).toBe(false);
      expect(listed.text).toContain('quarterly');
      const got = await call('gatedmemo_get', { permissions }, { id: memoId });
      expect(got.refused).toBe(false);
    });

    it.each([
      ['no permission set', {}],
      ['an empty set', { permissions: [] }],
      [
        'other grants',
        { permissions: ['openmemos.read', 'gatedmemos.update'] },
      ],
    ])('refuses a signed-in caller with %s', async (_name, context) => {
      const listed = await call('gatedmemo_list', context);
      expect(listed.refused).toBe(true);
      expect(listed.text).toContain('PERMISSION_DENIED');
      expect(listed.text).not.toContain('quarterly');
      // The same answer for a row that exists and one that does not.
      const existing = await call('gatedmemo_get', context, { id: memoId });
      const missing = await call('gatedmemo_get', context, {
        id: '00000000-0000-4000-8000-00000000dead',
      });
      expect(existing.refused).toBe(true);
      expect(missing.text).toBe(existing.text);
    });

    it('serves a publicly readable model and a trusted operator', async () => {
      expect((await call('openmemo_list', {})).refused).toBe(false);
      expect(
        (await call('gatedmemo_list', { trustedOperator: true })).refused,
      ).toBe(false);
    });
  });

  describe('REST linked display labels', () => {
    const send = async (permissions: string[], path = '') => {
      const principal: APIRequestPrincipal = {
        tenantId: null,
        allowCrossTenant: false,
        authenticated: true,
        userId: 'member',
        permissions,
      };
      const handler = new APIGenerator(
        { basePath: '/api', resolvePrincipal: () => principal },
        { db },
      ).generateHandler();
      const segment = ObjectRegistry.getClass('GatedMemo')?.collection;
      const response = await handler(
        new Request(`http://localhost/api/${segment}${path}`),
      );
      return { status: response.status, text: await response.text() };
    };

    it('joins the label only for a reader of the linked model', async () => {
      const memos = read('GatedMemo');
      const both = [memos, read('GatedOwner')];
      for (const path of ['', `/${memoId}`]) {
        const labelled = await send(both, path);
        expect(labelled.status).toBe(200);
        expect(labelled.text).toContain('Ada');
        const plain = await send([memos], path);
        expect(plain.status).toBe(200);
        expect(plain.text).toContain('quarterly');
        expect(plain.text).not.toContain('Ada');
      }
    });

    it('refuses to filter or sort by a label the caller may not read', async () => {
      const memos = read('GatedMemo');
      const queries = ['?displayLabel=Ada', '?orderBy=displayLabel'];
      for (const query of queries) {
        expect((await send([memos], query)).status, query).toBe(403);
        expect(
          (await send([memos, read('GatedOwner')], query)).status,
          query,
        ).toBe(200);
      }
    });
  });
});
