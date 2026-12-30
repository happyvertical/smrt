/**
 * Generator-level coverage for issue #1565: generated SvelteKit routes pass
 * resolved caller permissions into `toPublicJSON()` and guard custom serializer
 * output with the same field-level read policy.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartObjectManifest } from '../scanner/types';

// Writes are asserted by destination path.
vi.mock(
  '../consumer-plugin/artifact-publication.js',
  () => import('./__tests__/in-place-artifact-publication.js'),
);

vi.mock('node:fs', () => ({
  existsSync: vi.fn(),
  // Route ownership inspects planned paths with lstat; nothing exists here.
  lstatSync: vi.fn(() => {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: vi.fn(),
  readdirSync: vi.fn(),
  unlinkSync: vi.fn(),
}));

import { generateSvelteKitRoutes } from './sveltekit-generator';

const projectRoot = '/test/project';

async function generateAndRead(api: unknown): Promise<{
  collectionRoute: string;
  itemRoute: string;
}> {
  await generateSvelteKitRoutes(
    projectRoot,
    {
      objects: {
        Product: {
          qualifiedName: '@test/smrt:Product',
          className: 'Product',
          collection: 'products',
          fields: {
            name: { type: 'text' },
            wholesalePrice: {
              type: 'decimal',
              readPermission: 'products.read.internal',
            },
          },
          methods: {},
          decoratorConfig: { api },
        },
      },
    } as unknown as SmartObjectManifest,
    {
      enabled: true,
      routesDir: 'src/routes/api',
      objectsDir: 'src/lib/objects',
    },
  );

  const calls = vi.mocked(writeFileSync).mock.calls;
  const collectionRoute = calls.find((call) =>
    call[0].toString().endsWith('products/+server.ts'),
  )?.[1] as string;
  const itemRoute = calls.find((call) =>
    call[0].toString().includes('products/[id]/+server.ts'),
  )?.[1] as string;
  return { collectionRoute, itemRoute };
}

describe('Issue #1565: generated route read permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(existsSync).mockReturnValue(false);
    vi.mocked(readFileSync).mockReturnValue('');
    vi.mocked(readdirSync).mockReturnValue([]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('passes locals.permissions into default public serialization', async () => {
    const { collectionRoute, itemRoute } = await generateAndRead({
      include: ['list', 'get', 'create', 'update'],
    });

    for (const content of [collectionRoute, itemRoute]) {
      expect(content).toContain(
        'const READ_PERMISSION_FIELDS: Array<[string, string]> = [["wholesalePrice","products.read.internal"],["wholesale_price","products.read.internal"]];',
      );
      expect(content).toContain(
        'const publicJsonOptions = getPublicJsonOptions(locals);',
      );
      expect(content).toContain('routePrincipal(locals).permissions');
      expect(content).toContain(
        "const READ_CACHE_CONTROL = 'private, no-cache';",
      );
      expect(content).toContain('function conditionalJson(');
      expect(content).not.toContain('conditionalVersionedRead');
    }

    expect(collectionRoute).toContain(
      'items.map((item) => toPublicJSONValue(item, publicJsonOptions))',
    );
    expect(collectionRoute).toContain(
      'return conditionalJson(request, { items: items_public, count, limit, offset });',
    );
    expect(collectionRoute).toContain(
      'return json(toPublicJSONValue(item, publicJsonOptions), { status: 201 });',
    );
    expect(itemRoute).toContain(
      'return conditionalJson(request, toPublicJSONValue(item, publicJsonOptions));',
    );
    expect(itemRoute).toContain(
      'return json(toPublicJSONValue(item, publicJsonOptions));',
    );
  });

  it('redacts read-permission fields from custom serializer output', async () => {
    const { collectionRoute, itemRoute } = await generateAndRead({
      include: ['list', 'get', 'create', 'update'],
      serializers: {
        item: {
          exportName: 'serializeProduct',
          importPath: '#lib/serializers.js',
        },
      },
    });

    for (const content of [collectionRoute, itemRoute]) {
      expect(content).toContain('function applyReadPermissionRedaction(');
      expect(content).toContain('const serialize = publicSerializerOf(value);');
      expect(content).toContain(
        'for (const [key, entry] of Object.entries(out))',
      );
      expect(content).toContain(
        'applyReadPermissionRedaction(serializedItem, publicJsonOptions)',
      );
    }

    expect(collectionRoute).toContain(
      'applyReadPermissionRedaction(\n        await serializeItemResponse(item),\n        publicJsonOptions,\n      )',
    );
  });

  it('collects read-permission fields from STI descendants', async () => {
    await generateSvelteKitRoutes(
      projectRoot,
      {
        objects: {
          BaseEvent: {
            qualifiedName: '@test/smrt:BaseEvent',
            className: 'BaseEvent',
            collection: 'events',
            fields: {
              title: { type: 'text' },
            },
            methods: {},
            decoratorConfig: {
              api: { include: ['list', 'get'] },
              tableStrategy: 'sti',
            },
          },
          SecretEvent: {
            qualifiedName: '@test/smrt:SecretEvent',
            className: 'SecretEvent',
            collection: 'secret_events',
            fields: {
              privateBriefing: {
                type: 'text',
                readPermission: 'events.read.private',
              },
            },
            methods: {},
            decoratorConfig: { api: false },
            extends: 'BaseEvent',
            extendsQualified: '@test/smrt:BaseEvent',
          },
        },
      } as unknown as SmartObjectManifest,
      {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      },
    );

    const calls = vi.mocked(writeFileSync).mock.calls;
    const collectionRoute = calls.find((call) =>
      call[0].toString().endsWith('events/+server.ts'),
    )?.[1] as string;

    expect(collectionRoute).toContain(
      '["privateBriefing","events.read.private"]',
    );
    expect(collectionRoute).toContain(
      '["private_briefing","events.read.private"]',
    );
  });
  it('collects STI read permissions only into the imported same-named parent (#4176)', async () => {
    const agreement = (packageName: string, collection: string) => ({
      packageName,
      className: 'Agreement',
      collection,
      fields: { title: { type: 'text' } },
      methods: {},
      decoratorConfig: {
        api: { include: ['list', 'get'] },
        tableStrategy: 'sti',
      },
    });
    await generateSvelteKitRoutes(
      projectRoot,
      {
        objects: {
          '@test/a:Agreement': agreement('@test/a', 'contracts'),
          '@test/b:Agreement': agreement('@test/b', 'agreements'),
          '@test/app:SecretContract': {
            packageName: '@test/app',
            className: 'SecretContract',
            collection: 'secret_contracts',
            fields: {
              privateTerms: {
                type: 'text',
                readPermission: 'contracts.read.private',
              },
            },
            methods: {},
            decoratorConfig: { api: false },
            extends: 'Agreement',
            extendsQualified: '@test/a:Agreement',
          },
        },
      } as unknown as SmartObjectManifest,
      {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      },
    );

    const calls = vi.mocked(writeFileSync).mock.calls;
    const route = (collection: string) =>
      calls.find((call) =>
        call[0].toString().endsWith(`${collection}/+server.ts`),
      )?.[1] as string;

    expect(route('contracts')).toContain(
      '["privateTerms","contracts.read.private"]',
    );
    expect(route('agreements')).not.toContain('contracts.read.private');
  });
});
