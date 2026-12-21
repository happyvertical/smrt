// Installing smrt-ingestion must not change what the cookbook offers: the
// catalog (recipes, models, search) is the one an app without it gets, because
// the host owns document intake and never mounts the package's own recipes.
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  readWorkspacePackages,
  workspaceClosure,
} from '../../smrt-desktop/wrapper/scripts/build-desktop-app.mjs';
import {
  generateCookbookSubclasses,
  prepareCookbookHost,
} from '../host/generate.js';
import { HOST_OWNED_PACKAGES, withoutHostOwned } from '../host/host-owned.js';

const INGESTION = '@happyvertical/smrt-ingestion';
const fixture = new URL('../fixtures/native-stock-market/', import.meta.url);
let root: string;

/** An app whose dependencies are the workspace closure, with or without intake. */
async function prepare(name: string, withIngestion: boolean) {
  const sourceRoot = join(root, name);
  const workspace = readWorkspacePackages(
    resolve(import.meta.dirname, '../../..'),
  );
  const project = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const packages = workspaceClosure(workspace, project).filter(
    (pkg) => withIngestion || pkg !== INGESTION,
  );
  expect(workspace.has(INGESTION)).toBe(true);
  await mkdir(join(sourceRoot, 'node_modules/@happyvertical'), {
    recursive: true,
  });
  for (const pkg of packages)
    await symlink(
      workspace.get(pkg)!.dir,
      join(sourceRoot, 'node_modules', pkg),
    );
  await symlink(
    dirname(fileURLToPath(import.meta.resolve('vite/package.json'))),
    join(sourceRoot, 'node_modules/vite'),
  );
  await writeFile(
    join(sourceRoot, 'package.json'),
    JSON.stringify({
      name: '@fixture/host-owned',
      type: 'module',
      smrtNativeProfile: 'stock-market',
      dependencies: Object.fromEntries(
        packages.map((pkg) => [pkg, 'workspace:*']),
      ),
    }),
  );
  await writeFile(
    join(sourceRoot, 'smrt.cookbook.json'),
    await readFile(new URL('smrt.cookbook.json', fixture)),
  );
  return {
    sourceRoot,
    prepared: await prepareCookbookHost({ root: sourceRoot }),
  };
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-host-owned-')));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

it('lists smrt-ingestion among the packages the host owns', () => {
  expect(HOST_OWNED_PACKAGES).toContain(INGESTION);
  expect(
    withoutHostOwned([{ packageName: INGESTION }, { packageName: '@x/y' }]),
  ).toEqual([{ packageName: '@x/y' }]);
});

it('adds no ingestion recipe to the catalog and changes nothing else', async () => {
  const without = await prepare('without', false);
  const withPackage = await prepare('with', true);
  const ids = (app: typeof without.prepared.app) =>
    app.catalog.recipes.map((recipe: { id: string }) => recipe.id);
  expect(
    ids(withPackage.prepared.app).filter((id: string) =>
      id.startsWith('ingestion.'),
    ),
  ).toEqual([]);
  expect(withPackage.prepared.app).toEqual(without.prepared.app);
  expect(withPackage.prepared.nativeProfile).toEqual(
    without.prepared.nativeProfile,
  );
  // A cookbook that names an ingestion recipe is refused, as for any unknown one.
  await writeFile(
    join(withPackage.sourceRoot, 'smrt.cookbook.json'),
    JSON.stringify({
      $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
      version: 1,
      recipes: ['ingestion.inbox'],
      policies: [],
    }),
  );
  await expect(
    generateCookbookSubclasses({ root: withPackage.sourceRoot }),
  ).rejects.toThrow(/ingestion\.inbox/);
});
