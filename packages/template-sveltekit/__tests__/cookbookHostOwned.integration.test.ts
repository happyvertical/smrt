// smrt-ingestion is installed in every cookbook app (the host imports it for
// document intake) but must add no recipe or generic surface: the host owns it
// and never mounts the package's own recipes.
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

/** An app whose dependencies are the workspace closure. */
async function prepare(name: string) {
  const sourceRoot = join(root, name);
  const workspace = readWorkspacePackages(
    resolve(import.meta.dirname, '../../..'),
  );
  const project = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const packages = workspaceClosure(workspace, project);
  expect(packages).toContain(INGESTION);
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
  // The stored originals are Asset rows: no assets or tags recipe is offered.
  expect(HOST_OWNED_PACKAGES).toContain('@happyvertical/smrt-assets');
  expect(HOST_OWNED_PACKAGES).toContain('@happyvertical/smrt-tags');
  expect(
    withoutHostOwned([{ packageName: INGESTION }, { packageName: '@x/y' }]),
  ).toEqual([{ packageName: '@x/y' }]);
});

it('adds no ingestion recipe to the catalog', async () => {
  const withPackage = await prepare('with');
  const ids = (app: typeof withPackage.prepared.app) =>
    app.catalog.recipes.map((recipe: { id: string }) => recipe.id);
  expect(
    ids(withPackage.prepared.app).filter((id: string) =>
      id.startsWith('ingestion.'),
    ),
  ).toEqual([]);
  expect(
    ids(withPackage.prepared.app).filter((id: string) =>
      /^(assets|tags)\./.test(id),
    ),
  ).toEqual([]);
  // The catalog is still the host's own: recipes from packages it does not own remain.
  expect(ids(withPackage.prepared.app).length).toBeGreaterThan(0);
  // A cookbook that names a recipe of a host-owned package is refused, as for any unknown one.
  for (const recipe of ['ingestion.inbox', 'assets.library', 'tags.taxonomy']) {
    await writeFile(
      join(withPackage.sourceRoot, 'smrt.cookbook.json'),
      JSON.stringify({
        $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
        version: 1,
        recipes: [recipe],
        policies: [],
      }),
    );
    await expect(
      generateCookbookSubclasses({ root: withPackage.sourceRoot }),
    ).rejects.toThrow(recipe);
  }
});
