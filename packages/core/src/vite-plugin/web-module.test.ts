/**
 * Tests for the `@happyvertical/smrt-virt-web` virtual module (#1761).
 *
 * The generator is module-private; it is reached the way Vite does — through
 * the plugin's `resolveId`/`load` hooks over a real mini-project scan
 * (mirroring load-hooks.test.ts). The fixture deliberately includes a
 * transitive collection subclass (SpecialWidgetCollection extends
 * WidgetCollection) — regression for the selection bug where only direct
 * `extends SmrtCollection` was treated as a collection class and the deeper
 * subclass claimed the model's REST collection definition.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { smrtPlugin } from './index.js';

function getHook(plugin: Record<string, unknown>, name: string) {
  const hook = plugin[name] as
    | ((...args: unknown[]) => unknown)
    | { handler: (...args: unknown[]) => unknown };
  return typeof hook === 'function' ? hook : hook.handler;
}

describe('smrtPlugin load (\0smrt:web virtual module)', () => {
  let projectRoot: string;
  // biome config exempts tests from noExplicitAny; Vite plugin hooks are duck-typed here
  let plugin: any;
  let load: (id: string) => Promise<string | null>;

  beforeAll(async () => {
    projectRoot = mkdtempSync(join(tmpdir(), 'smrt-vite-web-'));
    mkdirSync(join(projectRoot, 'src'), { recursive: true });
    writeFileSync(
      join(projectRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/mini-web-app',
        version: '0.0.1',
        type: 'module',
      }),
    );
    writeFileSync(
      join(projectRoot, 'src', 'objects.ts'),
      `import { SmrtCollection, SmrtObject, foreignKey } from '@happyvertical/smrt-core';

// STI child declared BEFORE its base: the base model must still own the
// shared table's collection definition (regression: Material extends Product
// claimed 'products' by iteration order).
@smrt({ api: { include: ['list', 'get', 'create'] } })
export class FancyWidget extends Widget {
  shine: string = '';
}

@smrt({ api: { include: ['list', 'get', 'create'] }, tableStrategy: 'sti' })
export class Widget extends SmrtObject {
  name: string = '';
  price: number = 0.0;
  inStock: boolean = true;
  // FK to an API-exposed sibling: the runtime module must emit a manifest-
  // derived relationship edge to that model's REST collection (#1761).
  @foreignKey('Category')
  categoryId: string | null = null;
}

@smrt({ api: { include: ['list', 'get'] } })
export class Category extends SmrtObject {
  label: string = '';
}

@smrt({
  api: {
    include: ['archiveAll'],
    routes: {
      archiveAll: { effect: 'write', idempotent: true, openWorld: false },
    },
  },
})
export class WidgetCollection extends SmrtCollection<Widget> {
  static readonly _itemClass = Widget;
  static async archiveAll(options?: { reason?: string }): Promise<void> {}
}

// Transitive collection subclass: no type argument of its own — must still
// be excluded from web collection definitions via the extends chain.
export class SpecialWidgetCollection extends WidgetCollection {}

@smrt({ api: false })
export class HiddenGadget extends SmrtObject {
  label: string = '';
}

@smrt({ api: { include: ['get'] } })
export class Lookup extends SmrtObject {
  key: string = '';
}
`,
    );

    plugin = smrtPlugin({
      generateTypes: false,
      include: ['src/**/*.ts'],
    });

    await plugin.configResolved?.call(plugin, {
      root: projectRoot,
      mode: 'production',
      plugins: [],
      build: {},
    });

    load = getHook(plugin, 'load').bind(plugin) as typeof load;
  }, 60_000);

  afterAll(() => {
    if (existsSync(projectRoot)) {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('resolves the virt-web specifier to its \0-prefixed id', () => {
    const resolveId = getHook(plugin, 'resolveId');
    expect(resolveId.call(plugin, '@happyvertical/smrt-virt-web')).toBe(
      '\0smrt:web',
    );
  });

  it('emits one typed definition per API-exposed REST collection', async () => {
    const code = await load('\0smrt:web');
    expect(code).toContain('export const collectionDefinitions');
    expect(code).toContain('export function getCollectionDefinition');

    const definitions = extractDefinitions(code as string);
    expect(Object.keys(definitions).sort()).toEqual(['categories', 'widgets']);

    const widgets = definitions.widgets as Record<string, unknown>;
    expect(widgets.objectRef).toBe('@fixture/mini-web-app:Widget');
    expect(widgets.className).toBe('Widget');
    expect(widgets.endpoint).toBe('/widgets');
    expect(widgets.idField).toBe('id');
    expect(widgets.actions).toEqual(['create', 'get', 'list']);
    expect(widgets.fields).toMatchObject({
      name: { type: 'text' },
      price: { type: 'decimal' },
      inStock: { type: 'boolean' },
    });

    // WebMCP tool descriptors (#1812) are emitted alongside the row shape: one
    // per exposed action, named <class>_<action>, read-only for reads. This is
    // what makes registerWebMcpTools non-inert for real generated definitions.
    const toolDescriptors = widgets.toolDescriptors as Array<{
      name: string;
      action: string;
      readOnly: boolean;
      effect: 'read' | 'write' | 'destructive';
      idempotent: boolean;
      openWorld: boolean;
    }>;
    expect(toolDescriptors.map((t) => t.name).sort()).toEqual([
      'widget_create',
      'widget_get',
      'widget_list',
    ]);
    expect(toolDescriptors.find((t) => t.action === 'list')?.readOnly).toBe(
      true,
    );
    expect(toolDescriptors.find((t) => t.action === 'create')?.readOnly).toBe(
      false,
    );
    expect(toolDescriptors.find((t) => t.action === 'list')).toMatchObject({
      effect: 'read',
      idempotent: true,
      openWorld: false,
    });
    expect(toolDescriptors.find((t) => t.action === 'create')).toMatchObject({
      effect: 'write',
      idempotent: false,
      openWorld: false,
    });
  });

  it('emits canonical tools independently of list materialization', async () => {
    const code = (await load('\0smrt:web')) as string;
    const tools = extractWebMcpToolDefinitions(code);

    expect(tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'lookups',
          action: 'get',
          name: 'lookup_get',
          effect: 'read',
          idempotent: true,
          openWorld: false,
          route: { method: 'GET', scope: 'item', path: [] },
        }),
        expect.objectContaining({
          collection: 'widgets',
          action: 'archiveAll',
          name: 'widget_archiveall',
          effect: 'write',
          idempotent: true,
          openWorld: false,
          route: expect.objectContaining({
            method: 'POST',
            scope: 'collection',
          }),
        }),
      ]),
    );
    expect(extractDefinitions(code)).not.toHaveProperty('lookups');
  });

  it('emits the build-time manifestHash constant (#1764)', async () => {
    const code = (await load('\0smrt:web')) as string;
    // The runtime module exports a stable, short base64url shape digest. This is
    // one of the three emission sites (runtime value + two d.ts) that must not
    // drift; the value semantics (determinism, change-on-shape-change) are
    // covered exhaustively over computeWebManifestHash in web-collections.test.ts.
    expect(code).toContain('export const manifestHash =');
    const match = code.match(/export const manifestHash = "([^"]+)";/);
    expect(match).not.toBeNull();
    expect(match?.[1]).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });

  it('emits manifest-derived relationship edges to related REST collections (#1761)', async () => {
    const code = (await load('\0smrt:web')) as string;
    const definitions = extractDefinitions(code);

    // Widget declares `@foreignKey('Category')`; the edge resolves to the
    // categories REST collection — no hand-wired cache key.
    const widgets = definitions.widgets as Record<string, unknown>;
    expect(widgets.relationships).toEqual([
      {
        field: 'categoryId',
        kind: 'foreignKey',
        relatedCollection: 'categories',
      },
    ]);

    // Category has no relationship fields — an empty edge list, never absent.
    const categories = definitions.categories as Record<string, unknown>;
    expect(categories.relationships).toEqual([]);
  });

  it('folds STI children into the base model definition even when the child is scanned first', async () => {
    const code = (await load('\0smrt:web')) as string;
    const definitions = extractDefinitions(code);
    // FancyWidget shares the widgets table; the base Widget owns the
    // definition regardless of declaration/scan order.
    const widgets = definitions.widgets as Record<string, unknown>;
    expect(widgets.className).toBe('Widget');
    expect(code).not.toContain('FancyWidget');
  });

  it('excludes collection classes across the whole extends chain', async () => {
    const code = (await load('\0smrt:web')) as string;
    // Neither the direct nor the transitive collection subclass may appear.
    expect(code).not.toContain('WidgetCollection');
    expect(code).not.toContain('SpecialWidgetCollection');
  });

  it('excludes api:false objects (no read surface)', async () => {
    const code = (await load('\0smrt:web')) as string;
    expect(code).not.toContain('HiddenGadget');
  });
});

/** Parse the emitted `export const collectionDefinitions = {...}` literal. */
function extractDefinitions(code: string): Record<string, unknown> {
  const match = code.match(
    /export const collectionDefinitions = (\{[\s\S]*?\n\});/,
  );
  if (!match) {
    throw new Error('collectionDefinitions literal not found in emitted code');
  }
  return JSON.parse(match[1]) as Record<string, unknown>;
}

/** Parse the canonical `webMcpToolDefinitions` array literal. */
function extractWebMcpToolDefinitions(
  code: string,
): Array<Record<string, unknown>> {
  const match = code.match(
    /export const webMcpToolDefinitions = (\[[\s\S]*?\n\]);/,
  );
  if (!match) {
    throw new Error('webMcpToolDefinitions literal not found in emitted code');
  }
  return JSON.parse(match[1]) as Array<Record<string, unknown>>;
}
