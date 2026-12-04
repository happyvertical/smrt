/**
 * Tests for the smrtPlugin Vite hooks that generate virtual modules
 * (src/vite-plugin/index.ts).
 *
 * The per-virtual-module code generators (generateClientModule,
 * generateManifestModule, generateRoutesModule, generateMCPModule,
 * generateTypesModule, the default-UI
 * loaders) are module-private. We reach them the way Vite does: through the
 * plugin's `resolveId` and `load` hooks. A small real project (two @smrt
 * classes) is scanned once via `configResolved` to seed a genuine manifest, and
 * then every `load` branch is invoked and its emitted source asserted. No dev
 * server is started and no Vite build runs.
 *
 * Hooks that require a live ViteDevServer / file watcher (configureServer,
 * transformIndexHtml) and the closeBundle library-build path are exercised only
 * where they have a pure, server-independent branch; the rest is flagged
 * infeasible in the report.
 */

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'oxc-transform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeManifestSchemaFingerprint } from '../migrations/schema-fingerprint.js';
import { smrtPlugin } from './index.js';

function getHook(plugin: any, name: string) {
  const hook = plugin[name];
  return typeof hook === 'function' ? hook : hook.handler;
}

describe('smrtPlugin resolveId', () => {
  it('resolves each known virtual module to its \\0-prefixed id', () => {
    const plugin: any = smrtPlugin();
    const resolveId = getHook(plugin, 'resolveId');

    expect(resolveId.call(plugin, '@happyvertical/smrt-virt-routes')).toBe(
      '\0smrt:routes',
    );
    expect(resolveId.call(plugin, '@happyvertical/smrt-virt-client')).toBe(
      '\0smrt:client',
    );
    expect(resolveId.call(plugin, '@happyvertical/smrt-virt-manifest')).toBe(
      '\0smrt:manifest',
    );
  });

  it('returns null for /index.html when no dev server is attached', () => {
    const plugin: any = smrtPlugin();
    const resolveId = getHook(plugin, 'resolveId');
    expect(resolveId.call(plugin, '/index.html')).toBeNull();
  });

  it('returns null for unknown ids', () => {
    const plugin: any = smrtPlugin();
    const resolveId = getHook(plugin, 'resolveId');
    expect(resolveId.call(plugin, './local-module.ts')).toBeNull();
  });
});

describe('smrtPlugin api.options', () => {
  it('exposes the resolved scan options for external manifest generation', () => {
    const plugin: any = smrtPlugin({
      include: ['lib/**/*.ts'],
      exclude: ['**/*.spec.ts'],
      baseClasses: ['SmrtObject', 'CustomBase'],
      followImports: false,
    });
    expect(plugin.api.options).not.toHaveProperty('projectRoot');
    expect(plugin.api.options).toEqual({
      include: ['lib/**/*.ts'],
      exclude: ['**/*.spec.ts'],
      baseClasses: ['SmrtObject', 'CustomBase'],
      followImports: false,
    });
  });

  it('exposes an explicitly configured project root', () => {
    const plugin: any = smrtPlugin({ projectRoot: '/tmp/smrt-app' });

    expect(plugin.api.options).toHaveProperty('projectRoot', '/tmp/smrt-app');
  });
});

describe('smrtPlugin load (virtual module generation)', () => {
  let projectRoot: string;
  let plugin: any;
  let load: (id: string) => Promise<string | null>;

  beforeAll(async () => {
    // Real mini-project with two @smrt classes that share no collisions plus a
    // custom method, so the generators exercise CRUD + custom-method emission.
    projectRoot = mkdtempSync(join(tmpdir(), 'smrt-vite-load-'));
    mkdirSync(join(projectRoot, 'src'), { recursive: true });
    writeFileSync(
      join(projectRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/mini-app',
        version: '0.0.1',
        type: 'module',
      }),
    );
    writeFileSync(
      join(projectRoot, 'src', 'objects.ts'),
      `import { SmrtObject } from '@happyvertical/smrt-core';

@smrt({ cli: true, api: true })
export class Widget extends SmrtObject {
  name: string = '';
  price: number = 0.0;

  async refresh(): Promise<void> {}

  // #2638: a locally overridden framework lifecycle method (mirroring
  // User.save()) must never be emitted as a custom action. Retained as a
  // manifest fixture (MCP still exercises this scanning path) even though
  // the CLI-specific assertions this once fed were retired with
  // generateCLIModule (#2664).
  override async initialize(): Promise<this> {
    return super.initialize();
  }

  // #2638 final review (F1): the scanner records isPublic: true
  // unconditionally (no reliable private/protected signal survives into the
  // manifest), so an underscore-prefixed method is the one convention
  // available to filter on. Must never be advertised as a custom action
  // either.
  async _internalHelper(): Promise<void> {}
}

@smrt({ cli: { exclude: ['delete'] } })
export class Gizmo extends SmrtObject {
  label: string = '';
}
`,
    );

    plugin = smrtPlugin({
      // Keep type-declaration writing off (it only runs with a dev server).
      generateTypes: false,
      include: ['src/**/*.ts'],
    });

    // Drive configResolved with a minimal resolved-config stand-in. This scans
    // the project and seeds the closure manifest used by the load hook.
    await plugin.configResolved?.call(plugin, {
      root: projectRoot,
      mode: 'production',
      plugins: [],
      build: {},
    } as any);

    load = getHook(plugin, 'load').bind(plugin);
  }, 60_000);

  afterAll(() => {
    if (existsSync(projectRoot)) {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('seeds a manifest containing the scanned objects', () => {
    // configResolved writes the local manifest to .smrt/manifest.json.
    const path = join(projectRoot, '.smrt', 'manifest.json');
    expect(existsSync(path)).toBe(true);
    const emitted = JSON.parse(readFileSync(path, 'utf8'));
    expect(emitted.schemaFingerprint).toBe(
      computeManifestSchemaFingerprint(emitted),
    );
  });

  it('generates the routes module', async () => {
    const code = await load('\0smrt:routes');
    expect(code).toContain('export function setupRoutes');
    expect(code).toContain('export { setupRoutes as default }');
  });

  it('generates a client module with per-object CRUD methods', async () => {
    const code = await load('\0smrt:client');
    expect(code).toContain('export function createClient');
    // CRUD verbs are emitted for the scanned collections.
    expect(code).toContain('list:');
    expect(code).toContain('create:');
    expect(code).toContain('delete:');
    expect(code).toContain('search:');
  });

  it('generates the MCP module wired to SmrtMCPServer', async () => {
    const code = await load('\0smrt:mcp');
    expect(code).toContain('SmrtMCPServer');
    expect(code).toContain('export function createMCPServer');
  });

  it('generates the types module with Request/Response interfaces', async () => {
    const code = await load('\0smrt:types');
    expect(code).toContain('export interface Request');
    expect(code).toContain('export interface Response');
  });

  it('generates the manifest module embedding the manifest JSON', async () => {
    const code = await load('\0smrt:manifest');
    expect(code).toContain('export const manifest =');
    expect(code).toContain('export { manifest as default }');
    expect(code).toContain('Widget');
  });

  it('loads the default UI module source', async () => {
    const code = await load('\0smrt:ui');
    expect(typeof code).toBe('string');
    expect(code).toContain('function renderDashboard');
    expect(code).not.toContain("smrtDevelopmentUiHtml('template_failure')");
    expect(transformSync('default-ui.js', code as string).errors).toEqual([]);
  });

  it('loads the default index.html', async () => {
    const html = await load('\0smrt:index-html');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('SMRT Development UI');
  });

  it('returns null for an unknown virtual id', async () => {
    expect(await load('\0smrt:does-not-exist')).toBeNull();
  });

  // #2631: the CLI and MCP virtual modules emitted source that no JavaScript
  // parser accepts (a qualified manifest key as a bare object key, and a
  // newline-joined tool-name list in an expression position), so any consumer
  // that actually imported them failed. Parse and evaluate the emitted text.
  describe('emitted virtual modules are valid, importable JavaScript', () => {
    /** node --check the emitted source exactly as the plugin emits it. */
    function expectParses(code: string, label: string) {
      const file = join(projectRoot, `${label}.check.mjs`);
      writeFileSync(file, code);
      expect(() =>
        execFileSync(process.execPath, ['--check', file], {
          stdio: 'pipe',
        }),
      ).not.toThrow();
    }

    /**
     * Evaluate the emitted module. The bare `@happyvertical/smrt-core/*`
     * imports are not resolvable from the temp project, so they are dropped —
     * everything under test is the generated literal, not the import.
     */
    async function evaluate(code: string, label: string) {
      const file = join(projectRoot, `${label}.eval.mjs`);
      writeFileSync(file, code.replace(/^import .*?;$/gm, ''));
      return await import(pathToFileURL(file).href);
    }

    it('emits a parseable MCP module whose tools are objects with names', async () => {
      const code = (await load('\0smrt:mcp')) as string;
      expectParses(code, 'mcp');

      const mod = await evaluate(code, 'mcp');
      expect(Array.isArray(mod.tools)).toBe(true);
      expect(mod.tools.length).toBeGreaterThan(0);
      for (const tool of mod.tools) {
        expect(typeof tool.name).toBe('string');
        expect(tool.name.length).toBeGreaterThan(0);
        expect(tool.inputSchema).toBeTypeOf('object');
      }
      const names = mod.tools.map((tool: { name: string }) => tool.name);
      expect(names).toContain('list_widgets');
      expect(names).toContain('delete_widgets');
      // Duplicate tool names would let a name-indexing MCP client resolve an
      // arbitrary definition (#2631 review).
      expect(names).toEqual([...new Set(names)]);
    });

    it('keeps a handler supplied through createMCPServer({ handlers })', async () => {
      const code = (await load('\0smrt:mcp')) as string;
      // Stub the runtime server so the registration loop can be observed
      // without resolving the bare workspace import.
      const stubbed = code.replace(
        /^import .*?;$/gm,
        `class SmrtMCPServer {
          constructor(options) { this.options = options; this.registered = new Map(); }
          addTool(tool, handler) { this.registered.set(tool.name, handler); }
        }`,
      );
      const file = join(projectRoot, 'mcp.handlers.mjs');
      writeFileSync(file, stubbed);
      const mod = await import(pathToFileURL(file).href);

      const configured = async () => 'configured result';
      const server = mod.createMCPServer({
        handlers: { list_widgets: configured },
      });

      // The configured handler survives registration ...
      expect(server.registered.get('list_widgets')).toBe(configured);
      await expect(server.registered.get('list_widgets')()).resolves.toBe(
        'configured result',
      );
      // ... while an unwired tool still gets the explanatory placeholder.
      await expect(server.registered.get('delete_widgets')()).rejects.toThrow(
        /handler must be provided by application/,
      );
    });
  });
});
