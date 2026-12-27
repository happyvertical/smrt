import {
  APIGenerator,
  getTestDatabase,
  MCPGenerator,
} from '@happyvertical/smrt-core';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIGenerator } from '../../cli/src/cli-generator.js';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';

// Generated REST routes are fail-closed (#1540). This test exercises CRUD
// verb exposure, not auth, so it simulates an authenticated gateway with a
// pass-through auth middleware. Auth itself is covered by smrt-core tests.
const passThroughAuth =
  () =>
  async (req: Request): Promise<Request | Response> =>
    req;

describe('smrt-languages generated surfaces', () => {
  const closers = new Set<() => Promise<void>>();

  afterEach(async () => {
    for (const close of closers) {
      await close();
    }
    closers.clear();
  });

  it('closes generated REST, CLI, and MCP surfaces for LanguageOverride (mirrors #3013)', async () => {
    const db = await getTestDatabase({ classes: ['LanguageOverride'] });
    closers.add(async () => {
      if (typeof (db as any).close === 'function') {
        await (db as any).close();
      }
    });

    const overrides = await LanguageOverrideCollection.create({ db });
    const override = await overrides.create({
      key: '@test/pkg:Demo#greeting',
      tenantId: '00000000-0000-4000-8000-000000000001',
      locale: 'es',
      template: 'Hello, tenant one.',
    });
    await override.save();
    const overrideId = override.id;
    if (!overrideId) throw new Error('Expected a persisted language override');

    const api = new APIGenerator({ authMiddleware: passThroughAuth }, { db });
    api.registerCollection('languageoverride', overrides);
    const handler = api.generateHandler();

    const listOverrides = await handler(
      new Request('http://localhost/api/v1/languageoverride'),
    );
    const getOverride = await handler(
      new Request(`http://localhost/api/v1/languageoverride/${overrideId}`),
    );
    const createOverride = await handler(
      new Request('http://localhost/api/v1/languageoverride', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: '@test/pkg:Demo#greeting',
          tenantId: '00000000-0000-4000-8000-000000000002',
          locale: 'es',
          template: 'Attacker-supplied text.',
        }),
      }),
    );
    const deleteOverride = await handler(
      new Request(`http://localhost/api/v1/languageoverride/${overrideId}`, {
        method: 'DELETE',
      }),
    );

    // No path may read or write LanguageOverride through generated REST (#3013).
    for (const response of [
      listOverrides,
      getOverride,
      createOverride,
      deleteOverride,
    ]) {
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect([200, 201, 204]).not.toContain(response.status);
    }
    // No cross-tenant override row was written or removed.
    expect(
      await overrides.getTenantOverride(
        '@test/pkg:Demo#greeting',
        'es',
        '00000000-0000-4000-8000-000000000002',
      ),
    ).toBeNull();
    expect(await overrides.get(overrideId)).not.toBeNull();

    const cli = new CLIGenerator({ prompt: false }, { db });
    const overrideCommands = await (cli as any).generateObjectCommands(
      'LanguageOverride',
      {},
    );
    expect(overrideCommands).toEqual([]);

    const mcp = new MCPGenerator({}, { db });
    const toolNames = (await mcp.generateTools()).map((tool) => tool.name);
    expect(
      toolNames.filter((name) => name.startsWith('languageoverride_')),
    ).toEqual([]);
  });
});
