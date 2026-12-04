import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { importPlaygroundModule } from '../discovery.js';
import { localizePlaygroundModules } from '../runtime.js';

async function importFixture(source: string) {
  const dir = mkdtempSync(join(tmpdir(), 'playground-namespace-'));
  try {
    const path = join(dir, 'playground.mjs');
    writeFileSync(path, source);
    return await importPlaygroundModule(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it('loads a named module namespace and keeps its optional localization factory', async () => {
  const modules = await importFixture(`
    export const packageName = 'named-module';
    export const displayName = 'Named module';
    export const entries = [{ id: 'example', title: 'Example' }];
    export function getLocalizedPlayground(t) {
      return { packageName, displayName: t('named.module'), entries };
    }
  `);
  expect(modules).toMatchObject([
    {
      packageName: 'named-module',
      displayName: 'Named module',
      entries: [{ id: 'example', title: 'Example' }],
    },
  ]);
  expect(
    localizePlaygroundModules(modules, () => 'Módulo')[0].displayName,
  ).toBe('Módulo');
});

it('preserves order for a named modules array and accepts the empty legacy shape', async () => {
  const modules = await importFixture(`
    export const modules = [
      { packageName: 'first', entries: [] },
      { packageName: 'second', entries: [] }
    ];
  `);
  expect(modules.map((module) => module.packageName)).toEqual([
    'first',
    'second',
  ]);
  expect(await importFixture('export const modules = [];')).toEqual([]);
});

it('rejects invalid namespaces and preserves explicit export precedence', async () => {
  expect(
    await importFixture("export const packageName = 'missing-entries';"),
  ).toEqual([]);
  expect(
    await importFixture(`
    export default false;
    export const playground = {packageName: 'named-legacy', entries: []};
    export const modules = [{packageName: 'hidden-by-default', entries: []}];
  `),
  ).toEqual([]);
  const explicit = await importFixture(`
    export default {packageName: 'default', entries: []};
    export const playground = {packageName: 'named-legacy', entries: []};
    export const modules = [{packageName: 'hidden-by-default', entries: []}];
  `);
  expect(explicit.map((module) => module.packageName)).toEqual(['default']);
  const named = await importFixture(`
    export const playground = {packageName: 'named-legacy', entries: []};
    export const modules = [{packageName: 'hidden-by-playground', entries: []}];
  `);
  expect(named.map((module) => module.packageName)).toEqual(['named-legacy']);
});
