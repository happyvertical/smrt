import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

for (const entry of ['catalog', 'catalogs']) {
  test(`Education ${entry} exposes assembled, owned and canonically ordered records`, () => {
    const source = new URL(`../src/i18n/${entry}.ts`, import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { registerHooks } from 'node:module';
      import { existsSync } from 'node:fs';
      import assert from 'node:assert/strict';
      registerHooks({ resolve(specifier, context, nextResolve) {
        if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL) {
          const source = new URL(specifier.slice(0, -3) + '.ts', context.parentURL);
          if (source.pathname.includes('/src/') && existsSync(source)) return nextResolve(source.href, context);
        }
        return nextResolve(specifier, context);
      }});
      const exported = await import(${JSON.stringify(source)});
      const catalog = exported.messageCatalog ?? exported.packageCatalogs.find(c => c.packageName === '@happyvertical/smrt-education');
      assert(catalog);
      assert.equal(catalog.packageName, '@happyvertical/smrt-education');
      assert.equal(catalog.messages.length, 2416);
      for (const message of catalog.messages) {
        assert.equal(message.packageName, '@happyvertical/smrt-education');
        assert.equal(typeof message.template, 'string');
      }
      const identities = catalog.messages.map(m => JSON.stringify([m.key, m.locale]));
      assert.deepEqual(identities, [...identities].sort());
      assert.equal(new Set(identities).size, identities.length);
      if (exported.packageCatalogs) {
        const leaf = await import(${JSON.stringify(new URL('../src/i18n/catalog.ts', import.meta.url).href)});
        assert.deepEqual(catalog, leaf.messageCatalog);
      }
      const { assembleApplicationCatalog } = await import('@happyvertical/smrt-ui/i18n/catalog-tools');
      const foreign = {packageName:'@host/foreign', messages:[{packageName:'@host/explicit-owner',key:'host.authored',locale:'en',template:'education.fields.Course.title.label {raw}'}]};
      const input = JSON.stringify(foreign);
      for (const inputs of [[catalog, foreign], [foreign, catalog]]) {
        const composed = assembleApplicationCatalog(inputs, '@host/app');
        assert.deepEqual(composed.messages.find(m => m.key === 'host.authored'), foreign.messages[0]);
        assert.deepEqual(composed.messages.filter(m => m.packageName === catalog.packageName), catalog.messages);
      }
      assert.equal(JSON.stringify(foreign), input);
    `], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });
}
