/**
 * End-to-end fail-closed tenant-context tests for the generated MCP surface
 * (#1554).
 *
 * The generated SvelteKit routes establish tenant context from the request
 * principal (#1540), but the in-process MCP generator has none. Without a
 * gate, an `@TenantScoped({ mode: 'optional' })` model queried via MCP with
 * no active context returns rows across ALL tenants (the interceptor only
 * hard-fails `required` mode). These tests verify the gate, which lives in core
 * but is filled by tenancy's `enableTenancy()`, so they run here (core cannot
 * depend on tenancy).
 *
 * Uses a real in-memory SQLite database — no DB mocking.
 *
 * The CLI half of this file was dropped by #2664 (core's `CLIGenerator` /
 * `@happyvertical/smrt-core/generators/cli` was retired as unused public API
 * — see the issue for the zero-importer evidence). It is not ported to the
 * live local transport (`packages/cli/src/cli-generator.ts`): that generator
 * has no `--tenant`/`--all-tenants` flags or fail-closed tenant gate of its
 * own today, so porting these assertions would mean adding net-new tenancy
 * behavior to the shipped `smrt` binary, not preserving existing behavior.
 * That is out of scope for a straight removal; file a fresh issue if the
 * live CLI needs the same tenant-context gate MCP has.
 */

import { rm } from 'node:fs/promises';
import {
  field,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { MCPGenerator } from '@happyvertical/smrt-core/generators/mcp';
import { APIGenerator } from '@happyvertical/smrt-core/generators/rest';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withTenant } from '../context.js';
import { TenantScoped, tenantId } from '../decorators.js';
import { disableTenancy, enableTenancy } from '../interceptor.js';

@TenantScoped({ mode: 'optional' })
@smrt({ tableStrategy: 'sti' })
class TenantDoc extends SmrtObject {
  @field({ type: 'text' })
  name = '';

  @tenantId({ nullable: true })
  tenantId: string | null = null;
}

@smrt()
class TenantDocSubtype extends TenantDoc {
  @field({ type: 'text' })
  category = '';
}

class TenantDocCollection extends SmrtCollection<TenantDoc> {
  static readonly _itemClass = TenantDoc;
}

class TenantDocSubtypeCollection extends SmrtCollection<TenantDocSubtype> {
  static readonly _itemClass = TenantDocSubtype;
}

describe('Generated MCP fail-closed tenant context (#1554)', () => {
  let db: any;
  const emittedServerDirs: string[] = [];

  beforeAll(async () => {
    ObjectRegistry.registerCollection('TenantDoc', TenantDocCollection);
    ObjectRegistry.registerCollection(
      'TenantDocSubtype',
      TenantDocSubtypeCollection,
    );
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['TenantDoc', 'TenantDocSubtype'],
    });

    enableTenancy();

    // Seed two tenants. The interceptor stamps tenantId from the active context.
    await withTenant({ tenantId: 'tenant-a' }, async () => {
      const c = await TenantDocCollection.create({ db });
      const a1 = await c.create({ name: 'A-One' });
      await a1.save();
      const a2 = await c.create({ name: 'A-Two' });
      await a2.save();
    });
    await withTenant({ tenantId: 'tenant-b' }, async () => {
      const c = await TenantDocCollection.create({ db });
      const b1 = await c.create({ name: 'B-One' });
      await b1.save();
    });
  });

  afterAll(async () => {
    disableTenancy();
    try {
      await db?.close?.();
    } finally {
      await Promise.all(
        emittedServerDirs.map((dir) =>
          rm(dir, { recursive: true, force: true }),
        ),
      );
    }
  });

  describe('MCP', () => {
    async function listViaMcp(context: Record<string, unknown>) {
      const gen = new MCPGenerator(
        {},
        {
          db,
          user: { id: 'op' },
          permissions: ['tenantdocs.read'],
          ...context,
        },
      );
      return gen.handleToolCall({
        method: 'tools/call',
        params: { name: 'tenantdoc_list', arguments: {} },
      });
    }

    it('fails closed: list with no tenant context returns a structured TENANT_CONTEXT_REQUIRED error', async () => {
      const res = await listViaMcp({});
      const text = res.content.map((c) => c.text).join('\n');
      expect(res.isError).toBe(true);
      expect(text).toMatch(/tenant context required/i);
      expect(text).not.toContain('A-One');
      expect(text).not.toContain('B-One');
      expect(res.structuredContent).toMatchObject({
        error: {
          code: 'TENANT_CONTEXT_REQUIRED',
        },
      });
    });

    it('context.tenantId scopes the list to that tenant only', async () => {
      const res = await listViaMcp({ tenantId: 'tenant-a' });
      const text = res.content.map((c) => c.text).join('\n');
      expect(text).toContain('A-One');
      expect(text).toContain('A-Two');
      expect(text).not.toContain('B-One');
    });

    it('context.allowCrossTenant opts into cross-tenant access', async () => {
      const res = await listViaMcp({ allowCrossTenant: true });
      const text = res.content.map((c) => c.text).join('\n');
      expect(text).toContain('A-One');
      expect(text).toContain('B-One');
    });
  });

  describe('REST & STI tenancy parity (#6627)', () => {
    it('REST APIGenerator refuses unauthenticated callers (401), refuses tenantless writes (403), and scopes reads to principal tenant', async () => {
      const anonymousApi = new APIGenerator({ basePath: '/api/v1' }, { db });
      const anonRes = await anonymousApi.generateHandler()(
        new Request('http://localhost/api/v1/tenantdocs'),
      );
      expect(anonRes.status).toBe(401);

      const tenantlessWriteApi = new APIGenerator(
        {
          basePath: '/api/v1',
          authMiddleware: () => async (req) => req,
          resolveTenant: () => ({ tenantId: undefined }),
        },
        { db },
      );
      const deniedWriteRes = await tenantlessWriteApi.generateHandler()(
        new Request('http://localhost/api/v1/tenantdocs', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Should-Fail' }),
        }),
      );
      expect(deniedWriteRes.status).toBe(403);
      const deniedJson = (await deniedWriteRes.json()) as Record<
        string,
        unknown
      >;
      expect(deniedJson.error || deniedJson.code).toBeTruthy();

      const tenantAApi = new APIGenerator(
        {
          basePath: '/api/v1',
          authMiddleware: () => async (req) => req,
          resolveTenant: () => ({ tenantId: 'tenant-a' }),
        },
        { db },
      );
      const allowedRes = await tenantAApi.generateHandler()(
        new Request('http://localhost/api/v1/tenantdocs'),
      );
      expect(allowedRes.status).toBe(200);
      const allowedText = await allowedRes.text();
      expect(allowedText).toContain('A-One');
      expect(allowedText).toContain('A-Two');
      expect(allowedText).not.toContain('B-One');
    });

    it('inherits @TenantScoped deterministically onto STI subtypes in both core ObjectRegistry and MCP gate', async () => {
      expect(ObjectRegistry.isTenantScoped('TenantDocSubtype')).toBe(true);
      expect(
        ObjectRegistry.getTenantScopedConfig('TenantDocSubtype')?.mode,
      ).toBe('optional');

      const genDenied = new MCPGenerator(
        {},
        {
          db,
          user: { id: 'op' },
          permissions: ['tenantdocsubtypes.read', 'tenantdocs.read'],
        },
      );
      const denied = await genDenied.handleToolCall({
        method: 'tools/call',
        params: { name: 'tenantdocsubtype_list', arguments: {} },
      });
      expect(denied.isError).toBe(true);
      expect(denied.structuredContent).toMatchObject({
        error: {
          code: 'TENANT_CONTEXT_REQUIRED',
        },
      });
    });
  });

  // The emitted stdio MCP servers are separate processes that don't run the
  // host's bootstrap, so they must self-enable tenancy AND wrap tenant-scoped
  // tools in the gate — otherwise the gate is a no-op and the interceptor never
  // filters (codex P1 on #1557).
  describe('emitted MCP server hardening', () => {
    async function generateInto(modular: boolean): Promise<string> {
      const { mkdtemp } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const { join } = await import('node:path');
      const dir = await mkdtemp(join(tmpdir(), 'mcp-emit-'));
      emittedServerDirs.push(dir);
      const gen = new MCPGenerator(
        { name: 'emit-test', version: '1.0.0' },
        { db },
      );
      await gen.generateServer({ outputPath: join(dir, 'index.js'), modular });
      return dir;
    }

    it('single-file server enables tenancy and gates tenant-scoped tools', async () => {
      const { readFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const dir = await generateInto(false);
      const code = await readFile(join(dir, 'index.js'), 'utf-8');
      expect(code).toContain('enableTenancy()');
      expect(code).toContain('runToolInRequestTenancy');
      expect(code).toContain('tenantdoc');
    });

    it('modular server enables tenancy and gates tenant-scoped tools', async () => {
      const { readFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const dir = await generateInto(true);
      const handlers = await readFile(
        join(dir, 'handlers', 'index.js'),
        'utf-8',
      );
      expect(handlers).toContain('enableTenancy()');
      expect(handlers).toContain('runToolInRequestTenancy');
      expect(handlers).toContain('tenantdoc');
    });
  });
});
