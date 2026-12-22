/**
 * A generated tool reads a model only for a principal whose scopes hold the
 * model's `<collection>.read`, as its generated routes require.
 */
import {
  getTestDatabase,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMcpAppServer, type McpAppPrincipal } from '../server.js';

@smrt({ mcp: { include: ['list'] } })
class AppGatedNote extends SmrtObject {
  title = '';
}

describe('generated read tools and principal scopes', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;

  beforeAll(async () => {
    db = await getTestDatabase({ classes: ['AppGatedNote'] });
    const notes = await ObjectRegistry.getCollection('AppGatedNote', { db });
    await (await notes.create({ title: 'internal' })).save();
  });
  afterAll(async () => {
    await db?.close?.();
  });

  const list = async (principal: McpAppPrincipal) => {
    const server = createMcpAppServer({
      smrtOptions: () => ({ db }),
      serverInfo: { name: 'reads', version: '0' },
      allowedClassNames: ['AppGatedNote'],
    });
    const result = await server.callTool({
      name: 'appgatednote_list',
      arguments: {},
      principal: { id: 'member', tenantId: 'tenant-a', ...principal },
    });
    return JSON.stringify(result);
  };

  it('serves a principal holding the read scope', async () => {
    const collection = ObjectRegistry.getClass('AppGatedNote')?.collection;
    expect(await list({ scopes: [`${collection}.read`] })).toContain(
      'internal',
    );
  });

  it.each([
    ['no scopes', {}],
    ['other scopes', { scopes: ['others.read'] }],
  ])('refuses a principal with %s', async (_name, principal) => {
    const answer = await list(principal);
    expect(answer).toContain('PERMISSION_DENIED');
    expect(answer).not.toContain('internal');
  });
});
