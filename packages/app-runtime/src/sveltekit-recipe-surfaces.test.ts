import {
  createOperationSurface,
  type HostOperationDefinition,
  type RecipeSurfaceDefinition,
} from '@happyvertical/smrt-core/operation-surface';
import { PermissionCatalogService } from '@happyvertical/smrt-users';
import { describe, expect, it } from 'vitest';

import { createRecipeSurfaceMount } from './sveltekit/recipe-surfaces.js';

const operation = (
  name: string,
  method: 'GET' | 'POST',
  permission: string,
): HostOperationDefinition => ({
  name,
  tool: `demo_settings_${name}`,
  description: name,
  permission,
  effect: method === 'GET' ? 'read' : 'write',
  idempotent: true,
  openWorld: false,
  http: {
    method,
    path: name === 'get' ? '/demo-settings' : `/demo-settings/${name}`,
  },
  cli: { command: ['demo-settings', name] },
  inputSchema: { type: 'object', properties: {} },
});

const operations = [
  operation('get', 'GET', 'demo.read'),
  operation('set', 'POST', 'demo.write'),
];

const definition: RecipeSurfaceDefinition = {
  recipeId: 'demo.settings',
  operations,
  permissions: [
    { slug: 'demo.read', name: 'Read', description: 'r', category: 'demo' },
    { slug: 'demo.write', name: 'Write', description: 'w', category: 'demo' },
  ],
  create: async (_host, hooks) =>
    createOperationSurface({
      operations,
      run: async (name, context) => ({ name, tenantId: context.tenantId }),
      ...hooks,
    }),
};

const runtime = {
  databaseConfig: () => undefined,
  secretMasterKey: async () => null,
};
const locals = {
  user: { id: 'user-1' },
  tenantId: 'tenant-1',
  principalKind: 'human',
  permissions: ['demo.read'],
};
const principal = {
  tenantId: 'tenant-1',
  actor: { type: 'agent' as const, id: 'agent-1' },
  permissions: ['demo.write'],
};

const request = (
  path: string,
  options: { method?: string; origin?: string; locals?: object } = {},
) => {
  const url = new URL(`http://app.test/api/settings/${path}`);
  return {
    url,
    params: { path },
    locals: options.locals ?? locals,
    request: new Request(url, {
      method: options.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(options.origin ? { origin: options.origin } : {}),
      },
      ...(options.method === 'POST' ? { body: '{}' } : {}),
    }),
  };
};

describe('createRecipeSurfaceMount', () => {
  const mount = createRecipeSurfaceMount(runtime, { surfaces: [definition] });

  it('registers the permission slugs the surfaces name', () => {
    const slugs = PermissionCatalogService.create()
      .getCatalog()
      .runtimePermissions.map((entry) => entry.slug);
    expect(slugs).toEqual(expect.arrayContaining(['demo.read', 'demo.write']));
  });

  it('serves REST from the session only', async () => {
    const read = await mount.rest(request('demo-settings'));
    expect(await read.json()).toEqual({ name: 'get', tenantId: 'tenant-1' });
    const denied = await mount.rest(
      request('demo-settings/set', { method: 'POST' }),
    );
    expect(denied.status).toBe(403);
    const anonymous = await mount.rest(
      request('demo-settings', { locals: {} }),
    );
    expect(anonymous.status).toBe(401);
    const unknownKind = await mount.rest(
      request('demo-settings', {
        locals: { ...locals, principalKind: null },
      }),
    );
    expect(unknownKind.status).toBe(401);
    expect((await mount.rest(request('other'))).status).toBe(404);
  });

  it('refuses a cross-origin write before running it', async () => {
    const writer = { ...locals, permissions: ['demo.write'] };
    const post = (origin: string) =>
      mount.rest(
        request('demo-settings/set', {
          method: 'POST',
          origin,
          locals: writer,
        }),
      );
    expect((await post('http://evil.test')).status).toBe(403);
    expect((await post('http://app.test')).status).toBe(200);
  });

  it('reports what the caller may use', async () => {
    expect(await mount.allowed(locals)).toEqual({ 'demo.settings': ['get'] });
    expect(await mount.allowed({})).toEqual({ 'demo.settings': [] });
    expect(await mount.language(locals)).toBeNull();
  });

  it('gives MCP and CLI the same checks for their own principal', async () => {
    const { tools, toolScopes } = await mount.mcp(principal);
    expect(toolScopes).toEqual({
      demo_settings_get: ['demo.read'],
      demo_settings_set: ['demo.write'],
    });
    const credential = {
      id: 'agent-1',
      kind: 'agent',
      tenantId: 'tenant-1',
      scopes: ['demo.read', 'demo.write'],
    };
    const call = (name: string, caller = credential) =>
      tools
        .find((tool) => tool.name === name)
        ?.handler({ arguments: {}, principal: caller });
    await expect(call('demo_settings_set')).resolves.toMatchObject({
      name: 'set',
    });
    await expect(call('demo_settings_get')).rejects.toMatchObject({
      code: 'forbidden',
    });
    for (const caller of [
      { ...credential, tenantId: 'tenant-2' },
      { ...credential, id: 'other' },
      { ...credential, kind: 'human' },
    ]) {
      await expect(call('demo_settings_set', caller)).rejects.toMatchObject({
        code: 'unauthenticated',
      });
    }
    await expect(
      call('demo_settings_set', { ...credential, scopes: ['demo.read'] }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      mount.cli(['demo-settings', 'set'], principal),
    ).resolves.toMatchObject({ name: 'set' });
    await expect(
      mount.cli(['demo-settings', 'get'], principal),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(mount.cli(['nothing'], principal)).rejects.toThrow(TypeError);
  });

  it('offers nothing for a recipe the application has not applied', async () => {
    const off = createRecipeSurfaceMount(runtime, {
      surfaces: [definition],
      recipes: () => [],
    });
    expect((await off.rest(request('demo-settings'))).status).toBe(404);
    expect(await off.allowed(locals)).toEqual({});
    expect((await off.mcp(principal)).tools).toEqual([]);
    await expect(off.cli(['demo-settings', 'get'], principal)).rejects.toThrow(
      TypeError,
    );
  });
});
