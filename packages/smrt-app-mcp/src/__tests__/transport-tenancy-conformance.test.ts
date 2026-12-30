/**
 * Issue #6627: `createDefaultMcpAppServer` allowlist, principal scope, and
 * tenant-isolation conformance tests.
 */
import {
  field,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  TenantScoped,
  tenantId,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDefaultMcpAppServer } from '../defaults.js';

@TenantScoped({ mode: 'optional' })
@smrt({
  mcp: { include: ['list', 'get'] },
})
class PublishedAppNote extends SmrtObject {
  @field({ type: 'text' })
  title: string = '';

  @tenantId({ nullable: true })
  tenantId: string | null = null;
}

class PublishedAppNoteCollection extends SmrtCollection<PublishedAppNote> {
  static readonly _itemClass = PublishedAppNote;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  mcp: { include: ['list', 'get'] },
})
class UnlistedSecretNote extends SmrtObject {
  @field({ type: 'text' })
  title: string = '';

  @tenantId({ nullable: true })
  tenantId: string | null = null;
}

class UnlistedSecretNoteCollection extends SmrtCollection<UnlistedSecretNote> {
  static readonly _itemClass = UnlistedSecretNote;
}

describe('createDefaultMcpAppServer transport tenancy & allowlist conformance (#6627)', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;

  beforeAll(async () => {
    ObjectRegistry.registerCollection(
      'PublishedAppNote',
      PublishedAppNoteCollection,
    );
    ObjectRegistry.registerCollection(
      'UnlistedSecretNote',
      UnlistedSecretNoteCollection,
    );
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['PublishedAppNote', 'UnlistedSecretNote'],
    });

    enableTenancy();

    await withTenant({ tenantId: 'tenant-a' }, async () => {
      const notes = await PublishedAppNoteCollection.create({ db });
      const n = await notes.create({ title: 'Tenant-A-Note' });
      await n.save();
    });
    await withTenant({ tenantId: 'tenant-b' }, async () => {
      const notes = await PublishedAppNoteCollection.create({ db });
      const n = await notes.create({ title: 'Tenant-B-Note' });
      await n.save();
    });
  });

  afterAll(async () => {
    disableTenancy();
    await db?.close?.();
  });

  it('publishes only explicitly allowlisted models and scopes reads strictly to principal.tenantId', async () => {
    const server = createDefaultMcpAppServer({
      smrtOptions: () => ({ db }),
      models: [PublishedAppNote],
      requiredScopes: ['publishedappnotes.read'],
    });

    const principalA = {
      id: 'user-a',
      kind: 'human' as const,
      tenantId: 'tenant-a',
      scopes: ['publishedappnotes.read'],
    };

    const tools = await server.listTools({ principal: principalA });
    const toolNames = tools.map((t) => t.name);
    expect(toolNames).toContain('publishedappnote_list');
    expect(toolNames.some((name) => name.includes('unlistedsecretnote'))).toBe(
      false,
    );

    const allowed = await server.callTool({
      name: 'publishedappnote_list',
      arguments: {},
      principal: principalA,
    });
    expect(allowed.isError).not.toBe(true);
    const text = allowed.content.map((c) => c.text).join('\n');
    expect(text).toContain('Tenant-A-Note');
    expect(text).not.toContain('Tenant-B-Note');

    // Principal missing tenantId or calling an unlisted model is rejected fail-closed.
    await expect(
      server.callTool({
        name: 'publishedappnote_list',
        arguments: {},
        principal: {
          id: 'user-no-tenant',
          kind: 'human',
          tenantId: '',
          scopes: ['publishedappnotes.read'],
        },
      }),
    ).rejects.toThrow(/Unknown MCP tool|access|denied/i);

    await expect(
      server.callTool({
        name: 'unlistedsecretnote_list',
        arguments: {},
        principal: principalA,
      }),
    ).rejects.toThrow(/Unknown MCP tool/i);
  });
});
