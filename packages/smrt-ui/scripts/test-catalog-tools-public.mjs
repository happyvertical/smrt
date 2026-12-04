/** Published-export regression: run after the normal owning package build. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtemp,
  mkdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const consumer = await mkdtemp(path.join(tmpdir(), 'smrt-catalog-tools-'));
const evidence = {
  runtime: { version: process.version, execPath: process.execPath },
  bundles: [],
};
try {
  await mkdir(path.join(consumer, 'node_modules/@happyvertical'), {
    recursive: true,
  });
  await symlink(
    root,
    path.join(consumer, 'node_modules/@happyvertical/smrt-ui'),
  );
  await writeFile(path.join(consumer, 'package.json'), '{"type":"module"}');
  const probe = `
import assert from 'node:assert/strict';
import * as tools from '@happyvertical/smrt-ui/i18n/catalog-tools';
import * as legacy from '@happyvertical/smrt-ui/i18n/catalog';
for (const key of Object.keys(tools)) assert.equal(tools[key], legacy[key]);
assert.equal('messageCatalog' in tools, false);
for (const locale of ['en', 'es']) assert.equal(legacy.messageCatalog.messages.filter(m => m.locale === locale).length, 588);
const catalog = {packageName:'app',messages:[{key:'app.hello',locale:'en',template:'Hello {name}'},{key:'app.hello',locale:'es',template:'Hola {name}'}]};
const before = JSON.stringify(catalog);
assert.deepEqual(tools.assembleApplicationCatalog([catalog,catalog]).messages, legacy.assembleApplicationCatalog([catalog]).messages);
assert.equal(JSON.stringify(catalog), before);
assert.equal(tools.assembleApplicationCatalog([catalog]).messages[0].packageName, 'app');
assert.throws(() => tools.assembleApplicationCatalog([catalog,{packageName:'other',messages:[{key:'app.hello',locale:'es',template:'Different {name}'}]}]), /Conflicting/);
assert.throws(() => tools.assembleApplicationCatalog([{packageName:'app',messages:[{key:'app.hello',locale:'en',template:'Hello {name}'},{key:'app.hello',locale:'es',template:'Hola {other}'}]}]), /Placeholder mismatch/);
assert.deepEqual(tools.getMessagePlaceholders('{name} {count} {name}'), ['count','name']);
assert.equal(tools.validateMessagePlaceholders('{name}', '{name}'), true);
assert.equal(tools.pluralMessageKey('items', 2, 'en'), 'items_other');
assert.equal(tools.selectMessageKey('state', 'foreign', ['ready']), 'state_other');
console.log(JSON.stringify({exports:Object.keys(tools),counts:{en:588,es:588}}));`;
  await writeFile(path.join(consumer, 'probe.mjs'), probe);
  evidence.publicNode = JSON.parse(
    execFileSync(process.execPath, ['probe.mjs'], {
      cwd: consumer,
      encoding: 'utf8',
    }),
  );
  for (const ssr of [false, true]) {
    for (const leaf of ['catalog', 'catalog-tools']) {
      const entry = path.join(consumer, `${leaf}-${ssr}.mjs`);
      await writeFile(
        entry,
        `import {assembleApplicationCatalog} from '@happyvertical/smrt-ui/i18n/${leaf}'; export function compose(catalogs){return assembleApplicationCatalog(catalogs);}`,
      );
      const result = await build({
        configFile: false,
        root: consumer,
        logLevel: 'error',
        ssr: { noExternal: ['@happyvertical/smrt-ui'] },
        build: {
          write: false,
          minify: false,
          ssr: ssr ? entry : false,
          lib: ssr
            ? undefined
            : { entry, formats: ['es'], fileName: 'consumer' },
          rollupOptions: { input: entry },
        },
      });
      const outputs = Array.isArray(result)
        ? result.flatMap((r) => r.output)
        : result.output;
      const chunks = outputs.filter((o) => o.type === 'chunk');
      const modules = chunks.flatMap((c) => Object.keys(c.modules)).sort();
      const code = chunks.map((c) => c.code).join('\n');
      const catalogData = modules.filter((m) =>
        /catalog\.(?:generated|es|playground\.es)\.js$/.test(m),
      );
      if (leaf === 'catalog-tools') {
        assert.deepEqual(catalogData, []);
        assert.equal(modules.filter((m) => m.includes('/smrt-ui/')).length, 1);
        assert.ok(modules.some((m) => m.endsWith('/i18n/catalog-tools.js')));
        assert.ok(!modules.some((m) => /registry|context|\.svelte/.test(m)));
      } else {
        assert.equal(
          catalogData.length,
          3,
          'positive control must reproduce default-data retention',
        );
      }
      evidence.bundles.push({
        target: ssr ? 'ssr' : 'browser',
        leaf,
        bytes: Buffer.byteLength(code),
        modules,
      });
    }
  }
  // Published declarations resolve in both Node and browser TypeScript consumers.
  await writeFile(
    path.join(consumer, 'types.ts'),
    `import {assembleApplicationCatalog, type ApplicationMessage, type ApplicationMessageCatalog} from '@happyvertical/smrt-ui/i18n/catalog-tools'; import type {ApplicationMessageCatalog as Legacy} from '@happyvertical/smrt-ui/i18n/catalog'; const message:ApplicationMessage={key:'app.key',locale:'en',template:'Hello'}; const catalog:ApplicationMessageCatalog={packageName:'app',messages:[message]}; const legacy:Legacy=assembleApplicationCatalog([catalog]); void legacy;`,
  );
  for (const [module, moduleResolution] of [
    ['NodeNext', 'NodeNext'],
    ['ESNext', 'Bundler'],
  ]) {
    const config = path.join(consumer, 'tsconfig.json');
    await writeFile(
      config,
      JSON.stringify({
        compilerOptions: {
          module,
          moduleResolution,
          target: 'ES2022',
          strict: true,
          noEmit: true,
          types: [],
        },
        files: ['types.ts'],
      }),
    );
    // An explicit project consumes the package's public declaration export.
    execFileSync(
      process.execPath,
      [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', config],
      { cwd: consumer, stdio: 'pipe' },
    );
  }
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await rm(consumer, { recursive: true, force: true });
}
