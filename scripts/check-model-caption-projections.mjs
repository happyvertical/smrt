#!/usr/bin/env node
/** Public generated web and Planner surfaces: exact plural, child and package captions. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { workspaceRoot as root } from './message-catalogs.mjs';
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const read = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const { catalog, hasScreen } = await load(
  'packages/planner/dist/catalog/index.js',
);
const { childModels, childLinks, lineageNames } = await load(
  'packages/planner/dist/recipes/plumbing.js',
);
const { recipes } = await load('packages/planner/dist/recipes/index.js');
const {
  presentModelLabel,
  presentModelDescription,
  presentChildCaptions,
  childCaptionMessageKey,
} = await load('packages/planner/dist/i18n/models.js');
const { presentPackageLabel, presentPackageDescription } = await load(
  'packages/planner/dist/i18n/packages.js',
);
const { screenTitles, deriveScreenFields } = await load(
  'packages/smrt-svelte/dist/components/screens/fields.js',
);
const { modelPluralLabelMessageKey, fieldLabelMessageKey } = await load(
  'packages/core/dist/ui-metadata.js',
);
const { packageCatalogs } = await load(
  'packages/planner/dist/i18n/catalogs.js',
);
const {
  serializeSmrtGenerationSnapshot,
  sha256SmrtGenerationSnapshot,
  smrtPlugin,
} = await load('packages/core/dist/vite-plugin.js');
const { smrtConsumer } = await load('packages/core/dist/consumer-plugin.js');
const dictionaries = new Map(['en', 'es'].map((locale) => [locale, new Map()]));
for (const owner of packageCatalogs)
  for (const m of owner.messages) {
    const d = dictionaries.get(m.locale);
    if (!d) continue;
    assert.ok(
      !d.has(m.key) || d.get(m.key) === m.template,
      `Conflicting caption ${m.key}`,
    );
    d.set(m.key, m.template);
  }
const translator = (locale) => ({
  t: (key) => dictionaries.get(locale).get(key) ?? key,
  hasMessage: (key) => dictionaries.get(locale).has(key),
});
const known = (key, locale = 'es') => {
  assert.ok(
    key && dictionaries.get(locale).has(key),
    `Missing actual reachable caption ${key}`,
  );
  return dictionaries.get(locale).get(key);
};
const manifests = [];
const packageRoots = new Map();
const sourceHashes = {};
for (const dir of readdirSync(path.join(root, 'packages')).sort()) {
  let pkg;
  try {
    pkg = read(`packages/${dir}/package.json`);
  } catch {
    continue;
  }
  packageRoots.set(pkg.name, path.join(root, 'packages', dir));
  if (pkg.private) continue;
  const ex = pkg.exports?.['./manifest.json'];
  const target = typeof ex === 'string' ? ex : (ex?.import ?? ex?.default);
  if (!target) continue;
  const file = path.posix.join('packages', dir, target);
  sourceHashes[file] = createHash('sha256')
    .update(readFileSync(path.join(root, file)))
    .digest('hex');
  manifests.push({ dir, pkg, manifest: read(file) });
}
const temp = mkdtempSync(path.join(tmpdir(), 'smrt-public-model-captions-'));
const web = new Map();
const webFieldRows = [];
const reviewedFieldIds = new Set([
  ...read("scripts/interface-field-localization.json").fields.filter(row => row.package !== "mcp-conformance-fixture"),
  ...read("scripts/interface-live-field-localization.json").fields,
  ...read("scripts/interface-planner-field-localization.json").fields,
  ...read("scripts/interface-screen-field-localization.json").fields,
].map(row => `${row.objectRef}.${row.field}`));
try {
  for (const { dir, pkg, manifest: raw } of manifests) {
    const manifest = structuredClone(raw);
    for (const obj of Object.values(manifest.objects ?? {}))
      if (obj.filePath && !path.isAbsolute(obj.filePath))
        obj.filePath = path.resolve(
          packageRoots.get(obj.packageName) ?? path.join(root, 'packages', dir),
          obj.filePath,
        );
    const provenance = 'public-built-model-caption-proof';
    const bytes = serializeSmrtGenerationSnapshot(manifest, provenance, {
      sourceRoot: root,
    });
    const snapshot = path.join(temp, 'snapshot.json');
    writeFileSync(snapshot, bytes);
    writeFileSync(
      path.join(temp, 'package.json'),
      JSON.stringify({ name: pkg.name, type: 'module', version: '0.0.0' }),
    );
    const options = {
      projectRoot: temp,
      generationSnapshot: {
        path: snapshot,
        sha256: sha256SmrtGenerationSnapshot(bytes),
        provenance,
        sourceRoot: root,
      },
    };
    const server = await createServer({
      root: temp,
      configFile: false,
      logLevel: 'error',
      appType: 'custom',
      plugins: [
        smrtConsumer(options),
        smrtPlugin({
          ...options,
          generateTypes: false,
          watch: false,
          hmr: false,
          knowledge: false,
          mode: 'server',
        }),
      ],
      server: { middlewareMode: true },
    });
    try {
      const { collectionDefinitions } = await server.ssrLoadModule(
        '@happyvertical/smrt-virt-web',
      );
      for (const definition of Object.values(collectionDefinitions)) {
        if (!definition.objectRef?.startsWith(pkg.name + ':')) continue;
        web.set(definition.objectRef, definition);
        const englishFields = deriveScreenFields(definition, undefined, {mode: 'view',translate:translator('en').t,hasMessage:translator('en').hasMessage});
        const spanishFields = deriveScreenFields(definition, undefined, {mode: 'view',translate:translator('es').t,hasMessage:translator('es').hasMessage});
        for (const field of spanishFields) {
          const id = `${definition.objectRef}.${field.name}`;
          assert.equal(field.group,null,`${id}: newly reachable authored field group needs explicit owning localization`);
          const synthetic = field.name === definition.displayLabelField && Boolean(definition.displayLabelProjection);
          assert.ok(synthetic || reviewedFieldIds.has(id), `Unreviewed actual public web field ${id}`);
          const raw = definition.fields[field.name];
          const key = synthetic ? 'ui.screens.name' : raw.labelKey === undefined ? fieldLabelMessageKey(definition.objectRef,field.name) : raw.labelKey;
          if (typeof raw.label === 'string') assert.equal(field.label,raw.label,`${id}: supplied literal field label`);
          else assert.equal(field.label,known(key),`${id}: known actual web field caption`);
          assert.ok(englishFields.some(row=>row.name===field.name),`${id}: locale preserves selection`);
          webFieldRows.push({objectRef:definition.objectRef,field:field.name,labelKey:key??null,synthetic});
        }

        for (const locale of ['en', 'es', 'en']) {
          const tr = translator(locale);
          const titles = screenTitles(definition, {
            translate: tr.t,
            hasMessage: tr.hasMessage,
          });
          assert.equal(
            titles.plural,
            known(modelPluralLabelMessageKey(definition.objectRef), locale),
          );
        }
        const literal = screenTitles(
          {
            ...definition,
            label: 'Host label',
            singularLabel: 'Host singular',
          },
          {
            translate: translator('es').t,
            hasMessage: translator('es').hasMessage,
          },
        );
        assert.deepEqual(literal, {
          singular: 'Host singular',
          plural: 'Host label',
        });
        assert.deepEqual(
          screenTitles(
            { ...definition, objectRef: '@host/private:Unknown' },
            {
              translate: translator('es').t,
              hasMessage: translator('es').hasMessage,
            },
          ),
          screenTitles({ ...definition, objectRef: '@host/private:Unknown' }),
        );
      }
    } finally {
      await server.close();
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
const allModels = new Map(
  catalog.packages.flatMap((pkg) =>
    pkg.models.map((model) => [model.id, model]),
  ),
);
const parents = catalog.packages.flatMap((pkg) => pkg.models.filter(hasScreen));
const union = new Set([...web.keys(), ...parents.map((model) => model.id)]);
const contexts = new Map();
for (const parent of parents)
  for (const child of [
    ...childModels(catalog, parent.id),
    ...childLinks(catalog, recipes, parent.id).map((link) => link.model),
  ]) {
    union.add(child.id);
    const singular = childCaptionMessageKey(child.id, parent.id);
    const plural = childCaptionMessageKey(child.id, parent.id, true);
    // Only actual shortened titles use context dictionaries; the public presenter is authoritative.
    if (
      lineageNames(catalog, parent.id).some(
        (name) =>
          child.name.length > name.length && child.name.startsWith(name),
      )
    ) {
      known(singular);
      known(plural);
      const shown = presentChildCaptions(
        catalog,
        child,
        parent.id,
        translator('es'),
      );
      assert.equal(shown.title, known(plural));
      assert.equal(shown.noun, known(singular).toLowerCase());
      contexts.set(`${parent.id}|${child.id}`, {
        parent: parent.id,
        child: child.id,
        singular,
        plural,
      });
    }
  }
for (const id of union) {
  const model = allModels.get(id);
  const key = modelPluralLabelMessageKey(id);
  known(key);
  if (model) {
    assert.equal(
      presentModelLabel(model, translator('es'), undefined, true),
      known(key),
    );
    assert.equal(
      presentModelLabel(model, translator('es'), 'Host plural', true),
      'Host plural',
    );
    if (model.description && model.descriptionKey)
      assert.equal(
        presentModelDescription(model, translator('es')),
        known(model.descriptionKey),
      );
  }
}
for (const pkg of catalog.packages) {
  assert.equal(presentPackageLabel(pkg, translator('es')), known(pkg.labelKey));
  assert.equal(
    presentPackageDescription(pkg, translator('es')),
    known(pkg.descriptionKey),
  );
  assert.equal(
    presentPackageLabel(pkg, translator('es'), 'Host package'),
    'Host package',
  );
}
const result = {
  schemaVersion: 1,
  webModelIds: [...web.keys()].sort(),
  webFieldRows: webFieldRows.sort((a,b)=>`${a.objectRef}.${a.field}`.localeCompare(`${b.objectRef}.${b.field}`)),
  plannerModelIds: parents.map((model) => model.id).sort(),
  pluralUnion: [...union].sort(),
  childContexts: [...contexts.values()].sort((a, b) =>
    `${a.parent}|${a.child}`.localeCompare(`${b.parent}|${b.child}`),
  ),
  packages: catalog.packages
    .map((pkg) => ({
      id: pkg.id,
      packageName: pkg.packageName,
      labelKey: pkg.labelKey,
      descriptionKey: pkg.descriptionKey,
    }))
    .sort((a, b) => a.packageName.localeCompare(b.packageName)),
};
const scope = 'scripts/interface-model-caption-projections.json';
if (process.argv.includes('--write-scope'))
  writeFileSync(path.join(root, scope), JSON.stringify(result, null, 2) + '\n');
else
  assert.deepEqual(
    result,
    read(scope),
    'Actual generic caption surface union changed',
  );
const at = process.argv.indexOf('--evidence');
if (at !== -1)
  writeFileSync(
    process.argv[at + 1],
    JSON.stringify({ sourceHashes, result }, null, 2) + '\n',
  );
console.log(
  `Generic captions: ${web.size} public web models; ${parents.length} Planner models; ${union.size} plural identities; ${contexts.size} child contexts; ${catalog.packages.length} packages`,
);
