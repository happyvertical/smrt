import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it('generates a real manifest through the native workspace source fallback', async () => {
  const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
  const root = mkdtempSync(join(packageRoot, '.source-loader-fixture-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: '@test/source-loader', type: 'module' }),
    );
    writeFileSync(
      join(root, 'src/model.ts'),
      `import { smrt, SmrtObject } from '@happyvertical/smrt-core';
      @smrt() export class SourceLoaderModel extends SmrtObject {
        title: string = '';
      }`,
    );
    writeFileSync(join(root, 'loader-custody.ts'), 'export const value = 1;');
    // Use a native process: Vite's transform pipeline would keep resolving
    // lazy .js imports to .ts and hide the orchestrator's loader lifetime bug.
    const script = join(root, 'startup.mjs');
    writeFileSync(
      script,
      `import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      import { registerHooks } from 'node:module';
      import { register } from 'tsx/esm/api';
      const unregister = register({ tsconfig: false });
      const { smrtVitestPlugin, resolveTestRunManifestPath } = await import(
        ${JSON.stringify(new URL('../index.ts', import.meta.url).href)}
      );
      await unregister();
      // Model an unavailable published build without renaming shared dist
      // outputs. All workspace source imports still use the real loader.
      registerHooks({ resolve(specifier, context, nextResolve) {
        if (specifier === '@happyvertical/smrt-core' ||
            specifier.startsWith('@happyvertical/smrt-core/')) {
          throw Object.assign(new Error('Built export unavailable'), {
            code: 'ERR_MODULE_NOT_FOUND'
          });
        }
        return nextResolve(specifier, context);
      } });
      const root = ${JSON.stringify(root)};
      const plugin = smrtVitestPlugin({ root, packages: [] });
      const hook = plugin.configResolved;
      await (typeof hook === 'function' ? hook : hook.handler)({ plugins: [] });
      const manifest = JSON.parse(readFileSync(resolveTestRunManifestPath(root), 'utf8'));
      const model = Object.values(manifest.objects).find(
        object => object.className === 'SourceLoaderModel'
      );
      assert.ok(model, 'source model must actually be scanned');
      assert.equal(model.fields.title.type, 'text');
      assert.equal(manifest.artifactPurpose, 'test');
      // The fallback must return loader ownership after generation completes.
      await assert.rejects(import(new URL('./loader-custody.js', import.meta.url).href),
        { code: 'ERR_MODULE_NOT_FOUND' });`,
    );
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [script],
      {
        cwd: packageRoot,
        timeout: 60000,
        maxBuffer: 2 * 1024 * 1024,
      },
    );
    expect(stdout).toContain('Generated manifest with 1 object(s)');
    expect(stderr).not.toContain('Failed to generate manifest');
    expect(stderr).not.toContain('ERR_MODULE_NOT_FOUND');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 65000);
