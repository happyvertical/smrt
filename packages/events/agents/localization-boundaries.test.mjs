import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

// Separate processes prevent a previous import from hiding an unwanted dependency.
for (const file of [
  'i18n/catalog.ts',
  'i18n/metadata.ts',
  'i18n/recipe-messages.ts',
  'svelte/strings.ts',
]) {
  test(`${file} evaluates without Svelte or the shared UI default inventory`, () => {
    const entry = new URL(`../src/${file}`, import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { registerHooks } from 'node:module';
      import { existsSync } from 'node:fs';
      import assert from 'node:assert/strict';
      registerHooks({ resolve(specifier, context, nextResolve) {
        if (specifier === '@happyvertical/smrt-ui/i18n' ||
            specifier === '@happyvertical/smrt-ui/i18n/catalog' ||
            specifier === 'svelte' || specifier.startsWith('svelte/') ||
            specifier.endsWith('.svelte')) {
          throw new Error('Declaration loaded UI runtime/default inventory: ' + specifier);
        }
        if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL) {
          const source = new URL(specifier.slice(0, -3) + '.ts', context.parentURL);
          if (source.pathname.includes('/src/') && existsSync(source)) {
            return nextResolve(source.href, context);
          }
        }
        const resolved = nextResolve(specifier, context);
        assert(!/smrt-ui\\/.*i18n\\/(?:catalog|en|es|playground-messages)\\.js$/.test(resolved.url),
          'Unexpected shared default inventory: ' + resolved.url);
        return resolved;
      }});
      const declarations = await import(${JSON.stringify(entry)});
      assert(Object.keys(declarations).length > 0);
    `], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });
}
