// Exercises the real CLI copy/dependency-injection/placeholder pipeline.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { generate } from '../../cli/src/utils/generator.ts';
import config from '../template.config.js';
const source = resolve(import.meta.dirname, '..');
const outputDir = resolve(process.argv[2]);
await generate({ type: 'local', resolved: source }, config, {
  template: 'site-static-json', name: 'fixture-news', outputDir,
  site: { location: 'Edmonton', latitude: 53.5, longitude: -113.5, timezone: 'America/Edmonton' },
});
const files = [
  'src/lib/i18n/catalog.js', 'src/lib/i18n/catalogs.js', 'src/lib/i18n/site-locale.js',
  'src/lib/i18n/SiteLocaleProvider.svelte', 'src/lib/components/WeatherHeader.svelte',
  'src/routes/+layout.server.ts', 'src/routes/+layout.svelte', 'src/routes/+page.svelte', 'src/hooks.server.ts',
  'src/app.html', 'pnpm-workspace.yaml',
];
const hashes = {};
for (const path of files) {
  const original = await readFile(resolve(source, 'template', path));
  assert.deepEqual(await readFile(resolve(outputDir, path)), original, path);
  hashes[path] = createHash('sha256').update(original).digest('hex');
}
const pkg = JSON.parse(await readFile(resolve(outputDir, 'package.json'), 'utf8'));
assert.deepEqual(pkg.dependencies, config.dependencies);
for (const [key, value] of Object.entries(config.devDependencies)) assert.equal(pkg.devDependencies[key], value);
await writeFile(resolve(outputDir, 'scaffold-source-equality.json'), `${JSON.stringify(hashes, null, 2)}\n`);
console.log('PASS actual CLI generation; exact locale/UI/pnpm-policy source equality; declared dependency injection');
