import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppModelHistory } from '@happyvertical/smrt-core/app-models';
import { COOKBOOK_SCHEMA_URL } from '@happyvertical/smrt-core/cookbook';
import type { Cookbook } from '@happyvertical/smrt-types';
import { getDatabase } from '@happyvertical/sql';
import { create } from 'tar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testHomeEnvironment } from '../../../../vitest/src/test-home.js';
import {
  acquireTemplate,
  applyCookbook,
  nextSteps,
  scopedProjectName,
} from '../cookbook/apply.js';
import {
  createRecipeIndex,
  loadManifestPath,
  loadRegistryManifest,
  manifestPathForPackageDir,
  registryForPackage,
  resolveRecipeIndex,
} from '../cookbook/recipe-index.js';
import { downloadPackage, lookupPackage } from '../cookbook/registry.js';
import {
  exportLiveCookbook,
  inspectCookbookStatus,
} from '../cookbook/status-export.js';
import {
  parseForResolution,
  validateCookbookText,
} from '../cookbook/validate.js';
import { cookbookCommands } from '../cookbook.js';
import { scaffoldAgentDocs } from '../scaffold-agent-docs.js';

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../core/src/cookbook/__fixtures__',
);
const FIXTURES = ['bakery', 'mechanic', 'welder', 'yoga-studio'] as const;

const readFixture = (name: string) =>
  readFileSync(join(fixtureDir, `${name}.cookbook.json`), 'utf-8');

let work: string;
let manifests: string;
let template: string;

/** Package that owns each recipe prefix in the stub manifests. */
const PACKAGE_FOR: Record<string, string> = {
  commerce: '@happyvertical/smrt-commerce',
  profiles: '@happyvertical/smrt-profiles',
  inventory: '@happyvertical/smrt-inventory',
  ledgers: '@happyvertical/smrt-ledgers',
  products: '@happyvertical/smrt-products',
  events: '@happyvertical/smrt-events',
};

/**
 * Stub manifests built from the fixture cookbooks themselves, so the tests
 * are hermetic: every recipe id and policy target they mention exists, and
 * `commerce.invoicing` requires `commerce.customers`.
 */
function writeStubManifests(dir: string) {
  const byPackage = new Map<
    string,
    { recipes: Set<string>; fields: Map<string, Set<string>> }
  >();
  const entry = (pkg: string) => {
    let value = byPackage.get(pkg);
    if (!value) {
      value = { recipes: new Set(), fields: new Map() };
      byPackage.set(pkg, value);
    }
    return value;
  };
  for (const name of FIXTURES) {
    const cookbook = JSON.parse(readFixture(name));
    for (const id of cookbook.recipes as string[]) {
      entry(PACKAGE_FOR[id.split('.')[0]]).recipes.add(id);
    }
    for (const ref of [
      ...cookbook.features,
      ...cookbook.policies.map((p: { objectRef: string }) => p.objectRef),
    ] as string[]) {
      const [pkg] = ref.split(':');
      entry(pkg).fields.set(ref, new Set());
    }
    for (const p of cookbook.policies as {
      objectRef: string;
      fieldName: string;
    }[]) {
      entry(p.objectRef.split(':')[0])
        .fields.get(p.objectRef)
        ?.add(p.fieldName);
    }
  }
  mkdirSync(dir, { recursive: true });
  for (const [pkg, value] of byPackage) {
    writeFileSync(
      join(dir, `${pkg.replace(/[@/]/g, '_')}.json`),
      JSON.stringify({
        packageName: pkg,
        packageVersion: '0.55.10',
        objects: Object.fromEntries(
          [...value.fields].map(([ref, fields]) => [
            ref,
            { fields: Object.fromEntries([...fields].map((f) => [f, {}])) },
          ]),
        ),
        recipes: [...value.recipes].map((id) => ({
          id,
          requires: id === 'commerce.invoicing' ? ['commerce.customers'] : [],
          requiresAny:
            id === 'commerce.estimates'
              ? [['commerce.sales', 'commerce.customers']]
              : [],
          models: [],
          options: id === 'products.simple' ? { Product: {} } : undefined,
          demoSeed: id === 'inventory.stock' ? { data: [] } : undefined,
        })),
      }),
    );
  }
}

function writeTemplate(dir: string) {
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main');
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const app = 1;\n');
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify(
      {
        name: '@smrt-app/start',
        version: '0.0.1',
        scripts: {
          'app:setup': 'smrt app setup',
          'app:doctor': 'smrt app doctor',
        },
        dependencies: {
          '@happyvertical/smrt-core': '^0.55.1',
          '@happyvertical/smrt-users': '^0.55.1',
        },
      },
      null,
      2,
    )}\n`,
  );
}

const doc = (extra: Record<string, unknown>) =>
  JSON.stringify({ version: 1, features: [], policies: [], ...extra });

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf-8'));

/** Validate against the real workspace manifests (built locally). */
async function validateReal(text: string) {
  const index = await resolveRecipeIndex(parseForResolution(text), {
    dir: dirname(fileURLToPath(import.meta.url)),
    registry: false,
  });
  return validateCookbookText(text, index);
}

/** Validate against stub manifests, for error cases. */
async function validate(text: string) {
  const index = await resolveRecipeIndex(parseForResolution(text), {
    dir: work,
    manifests: [manifests],
    registry: false,
  });
  return validateCookbookText(text, index);
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cookbook-test-'));
  manifests = join(work, 'manifests');
  template = join(work, 'template');
  writeStubManifests(manifests);
  writeTemplate(template);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('cookbook validate', () => {
  it.each(
    FIXTURES,
  )('accepts the %s cookbook (real manifests)', async (name) => {
    const report = await validateReal(readFixture(name));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.packages).toContain('@happyvertical/smrt-commerce');
    expect(report.packages).toContain('@happyvertical/smrt-products');
  });

  it('rejects an unknown recipe', async () => {
    const text = doc({ recipes: ['nope.thing'] });
    const report = await validate(text);
    expect(report.ok).toBe(false);
    expect(report.errors[0]).toContain('recipe "nope.thing" does not exist');
  });

  it('rejects a missing requires and an unmet requiresAny', async () => {
    const report = await validate(doc({ recipes: ['commerce.invoicing'] }));
    expect(report.errors).toEqual([
      'recipe "commerce.invoicing" requires "commerce.customers", which is missing',
    ]);
    const index = createRecipeIndex();
    loadManifestPath(index, manifests);
    index.recipes.set('x.any', {
      id: 'x.any',
      packageName: 'p',
      requires: [],
      requiresAny: [['commerce.sales', 'commerce.vendors']],
      models: [],
      hasOptions: false,
      hasDemoSeed: false,
    });
    const any = validateCookbookText(doc({ recipes: ['x.any'] }), index);
    expect(any.errors[0]).toContain('requires one of');
  });

  it('rejects unknown policy and feature targets', async () => {
    const bad = doc({
      recipes: ['commerce.customers'],
      features: ['@happyvertical/smrt-commerce:Ghost'],
      policies: [
        {
          objectRef: '@happyvertical/smrt-commerce:Customer',
          fieldName: 'nonexistent',
          scopeType: 'app',
        },
      ],
    });
    const report = await validate(bad);
    expect(report.errors.some((e) => e.includes('Ghost'))).toBe(true);
    expect(report.errors.some((e) => e.includes('"nonexistent"'))).toBe(true);
  });

  it('reports structural errors', async () => {
    expect((await validate('not json')).errors).toEqual(['not valid JSON']);
    expect((await validate('{"version": 2}')).ok).toBe(false);
  });

  it('exits non-zero with --json output on failure', async () => {
    const file = join(work, 'bad.json');
    writeFileSync(file, doc({ recipes: ['nope.x'] }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
    await expect(
      cookbookCommands['cookbook validate'].handler?.([file], {
        json: true,
        manifests: [manifests],
        'no-registry': true,
      }),
    ).rejects.toThrow('exit');
    expect(exit).toHaveBeenCalledWith(1);
    const printed = JSON.parse(log.mock.calls[0][0] as string);
    expect(printed.ok).toBe(false);
    expect(printed.errors[0]).toContain('nope.x');
  });
});

describe('cookbook apply', () => {
  async function apply(
    name: string,
    dir: string,
    extra: Partial<Parameters<typeof applyCookbook>[0]> = {},
  ) {
    const report = await validateReal(readFixture(name));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    return {
      report,
      result: applyCookbook({
        cookbook: report.cookbook as Cookbook,
        packages: report.packages,
        dir,
        template,
        install: false,
        cliVersion: '9.9.9',
        cwd: work,
        ...extra,
      }),
    };
  }

  it.each(FIXTURES)('creates a project from the %s cookbook', async (name) => {
    const dir = join(work, `out-${name}`);
    const { report, result } = await apply(name, dir);
    expect(result.plan.mode).toBe('new');
    const pkg = readJson(join(dir, 'package.json'));
    for (const dep of report.packages) {
      expect(pkg.dependencies[dep]).toBeDefined();
    }
    // This CLI's release, not the template's framework line (#4055).
    expect(pkg.dependencies['@happyvertical/smrt-commerce']).toBe('9.9.9');
    // The template's own smrt dependencies are pinned too; deps sorted.
    expect(pkg.dependencies['@happyvertical/smrt-users']).toBe('9.9.9');
    expect(Object.keys(pkg.dependencies)).toEqual(
      [...Object.keys(pkg.dependencies)].sort((a, b) => a.localeCompare(b)),
    );
    // Named from the directory, never the template's shared identity.
    expect(pkg.name).toBe(`@smrt-app/out-${name}`);
    expect(readJson(join(dir, 'smrt.cookbook.json'))).toEqual(report.cookbook);
    // Template files copied, .git left behind.
    expect(existsSync(join(dir, 'src', 'app.ts'))).toBe(true);
    expect(existsSync(join(dir, '.git'))).toBe(false);
    expect(result.nextSteps.join(' ')).toContain('pnpm install');
    expect(result.nextSteps.join(' ')).toContain('pnpm app:setup');
    expect(result.nextSteps.join(' ')).toContain('pnpm app:doctor');
  });

  it('names the project from cookbook.name', async () => {
    const dir = join(work, 'named');
    const text = doc({
      name: 'Sourdough & Co',
      recipes: ['commerce.customers'],
    });
    const report = await validate(text);
    expect(report.ok).toBe(true);
    applyCookbook({
      cookbook: report.cookbook as Cookbook,
      packages: report.packages,
      dir,
      template,
      install: false,
      cliVersion: '9.9.9',
      cwd: work,
    });
    expect(readJson(join(dir, 'package.json')).name).toBe(
      '@smrt-app/sourdough-co',
    );
  });

  it('names the project from the target directory when the cookbook has no name', async () => {
    const cases: Array<[string, string]> = [
      ['My Cool_App!', '@smrt-app/my-cool-app'],
      ['___', '@smrt-app/smrt-app'],
    ];
    for (const [dirName, expected] of cases) {
      const dir = join(work, dirName);
      const report = await validate(doc({ recipes: ['commerce.customers'] }));
      applyCookbook({
        cookbook: report.cookbook as Cookbook,
        packages: report.packages,
        dir,
        template,
        install: false,
        cliVersion: '9.9.9',
        cwd: work,
      });
      const name = readJson(join(dir, 'package.json')).name;
      expect(name).toBe(expected);
      expect(name).toMatch(/^@smrt-app\/[a-z0-9][a-z0-9-]*$/);
    }
  });

  it('copies only tracked and unignored files from a local git template', async () => {
    const repo = join(work, 'git-template');
    writeTemplate(repo);
    rmSync(join(repo, '.git'), { recursive: true, force: true });
    mkdirSync(join(repo, 'src', 'routes', 'api', 'notes'), { recursive: true });
    writeFileSync(join(repo, 'src', 'routes', 'api', 'notes', 'stale.ts'), 'x');
    writeFileSync(join(repo, '.gitignore'), 'src/routes/api/notes\nbuild\n');
    const sh = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    sh('init', '-q');
    sh('add', '.');
    sh(
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.test',
      'commit',
      '-q',
      '-m',
      'init',
    );
    // An uncommitted edit and an unignored new file ship; an ignored file does not.
    writeFileSync(join(repo, 'src', 'app.ts'), '// edited\n');
    writeFileSync(join(repo, 'src', 'new.ts'), '// new\n');
    mkdirSync(join(repo, 'build'));
    writeFileSync(join(repo, 'build', 'out.js'), 'x');
    const dir = join(work, 'from-git');
    await apply('yoga-studio', dir, { template: repo });
    expect(readFileSync(join(dir, 'src', 'app.ts'), 'utf-8')).toBe(
      '// edited\n',
    );
    expect(existsSync(join(dir, 'src', 'new.ts'))).toBe(true);
    expect(existsSync(join(dir, 'src', 'routes', 'api', 'notes'))).toBe(false);
    expect(existsSync(join(dir, 'build'))).toBe(false);
    expect(existsSync(join(dir, '.git'))).toBe(false);
  });

  describe("leaves the template repository's own metadata behind (#4239)", () => {
    function addRepositoryMetadata(repo: string) {
      mkdirSync(join(repo, '.agents'), { recursive: true });
      writeFileSync(join(repo, '.agents', 'project.yaml'), 'tracker: x\n');
      mkdirSync(join(repo, '.github', 'workflows'), { recursive: true });
      writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), 'on: push\n');
      writeFileSync(join(repo, 'AGENTS.md'), '# template repository\n');
      writeFileSync(join(repo, 'CLAUDE.md'), '@AGENTS.md\n');
      writeFileSync(join(repo, 'renovate.json'), '{}\n');
      // The same names below the root are the app's own and still ship.
      mkdirSync(join(repo, 'src', '.github'), { recursive: true });
      writeFileSync(join(repo, 'src', '.github', 'keep.md'), 'x');
      writeFileSync(join(repo, 'src', 'AGENTS.md'), '# app notes\n');
    }

    function expectLeftBehind(dir: string) {
      for (const name of [
        '.agents',
        '.github',
        'AGENTS.md',
        'CLAUDE.md',
        'renovate.json',
      ]) {
        expect(existsSync(join(dir, name)), name).toBe(false);
      }
      expect(existsSync(join(dir, 'src', '.github', 'keep.md'))).toBe(true);
      expect(existsSync(join(dir, 'src', 'AGENTS.md'))).toBe(true);
      expect(existsSync(join(dir, 'src', 'app.ts'))).toBe(true);
    }

    const skipped = [
      '.agents',
      '.github',
      'AGENTS.md',
      'CLAUDE.md',
      'renovate.json',
    ];

    it('from a fetched or plain-directory template', async () => {
      addRepositoryMetadata(template);
      const dir = join(work, 'no-repo-metadata');
      const { result } = await apply('yoga-studio', dir);
      expect(result.plan.skippedTemplateFiles).toEqual(skipped);
      expectLeftBehind(dir);
    });

    it('from a local git template', async () => {
      const repo = join(work, 'git-template-metadata');
      writeTemplate(repo);
      rmSync(join(repo, '.git'), { recursive: true, force: true });
      addRepositoryMetadata(repo);
      const sh = (...args: string[]) =>
        execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
      sh('init', '-q');
      sh('add', '.');
      const dir = join(work, 'no-repo-metadata-git');
      const { result } = await apply('yoga-studio', dir, { template: repo });
      expect(result.plan.skippedTemplateFiles).toEqual(skipped);
      expectLeftBehind(dir);
    });

    it('plans the skip in a dry run, and an update never reports one', async () => {
      addRepositoryMetadata(template);
      const dir = join(work, 'dry-metadata');
      const { result } = await apply('yoga-studio', dir, { dryRun: true });
      expect(result.plan.skippedTemplateFiles).toEqual(skipped);
      expect(existsSync(dir)).toBe(false);

      const project = join(work, 'existing');
      await apply('yoga-studio', project);
      const { result: update } = await apply('yoga-studio', project);
      expect(update.plan.mode).toBe('update');
      expect(update.plan.skippedTemplateFiles).toEqual([]);
    });
  });

  it('is idempotent and preserves user edits when re-applying an edited cookbook', async () => {
    const dir = join(work, 'idem');
    await apply('yoga-studio', dir);
    const before = readFileSync(join(dir, 'package.json'), 'utf-8');

    const again = await apply('yoga-studio', dir);
    expect(again.result.plan.mode).toBe('update');
    expect(again.result.plan.config).toBe('unchanged');
    expect(again.result.written).toEqual([]);
    expect(readFileSync(join(dir, 'package.json'), 'utf-8')).toBe(before);

    // User edits elsewhere.
    const pkgPath = join(dir, 'package.json');
    const pkg = readJson(pkgPath);
    pkg.scripts.custom = 'echo hi';
    pkg.dependencies['@happyvertical/smrt-commerce'] = '~0.55.9';
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    writeFileSync(join(dir, 'src', 'app.ts'), '// mine\n');

    // Edited cookbook: the bakery adds the products package and more.
    const edited = await apply('bakery', dir);
    expect(edited.result.plan.mode).toBe('update');
    expect(edited.result.plan.config).toBe('update');
    const after = readJson(pkgPath);
    expect(after.scripts.custom).toBe('echo hi');
    expect(after.dependencies['@happyvertical/smrt-commerce']).toBe('~0.55.9');
    expect(after.name).toBe('@smrt-app/idem');
    expect(readFileSync(join(dir, 'src', 'app.ts'), 'utf-8')).toBe('// mine\n');
    expect(readJson(join(dir, 'smrt.cookbook.json')).recipes).toContain(
      'commerce.wholesale',
    );
  });

  it('previews and preserves customized policies and app model declarations', async () => {
    const dir = join(work, 'customized');
    await apply('yoga-studio', dir);
    const file = join(dir, 'smrt.cookbook.json');
    const before = readJson(file);
    before.models = {
      version: 1,
      packageName: '@fixture/custom',
      lists: {},
      fields: {},
    };
    before.policies[0] = {
      ...before.policies[0],
      label: 'My wording',
      visibility: 'hidden',
    };
    writeFileSync(file, `${JSON.stringify(before, null, 2)}\n`);
    const preview = await apply('bakery', dir, { dryRun: true });
    expect(preview.result.plan.cookbookDiff.before).toEqual(before);
    expect(preview.result.plan.cookbookDiff.after.models).toEqual(
      before.models,
    );
    expect(preview.result.plan.cookbookDiff.after.policies).toContainEqual(
      before.policies[0],
    );
    expect(readJson(file)).toEqual(before);
    await apply('bakery', dir);
    expect(readJson(file)).toEqual(preview.result.plan.cookbookDiff.after);
    expect((await apply('bakery', dir)).result.written).toEqual([]);
  });

  it('applies --into an existing project', async () => {
    const dir = join(work, 'existing');
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'mine',
        dependencies: { '@happyvertical/smrt-core': '^1.2.3' },
      }),
    );
    const { result } = await apply('welder', dir, { into: true });
    expect(result.plan.mode).toBe('update');
    const pkg = readJson(join(dir, 'package.json'));
    expect(pkg.name).toBe('mine');
    expect(pkg.dependencies['@happyvertical/smrt-commerce']).toBe('^1.2.3');
    expect(existsSync(join(dir, 'smrt.cookbook.json'))).toBe(true);
  });

  it('refuses a non-empty directory that is not a prior apply', async () => {
    const dir = join(work, 'busy');
    mkdirSync(dir);
    writeFileSync(join(dir, 'notes.txt'), 'x');
    await expect(apply('bakery', dir)).rejects.toThrow(/not empty/);
  });

  it('--dry-run writes nothing', async () => {
    const dir = join(work, 'dry');
    const { result } = await apply('mechanic', dir, { dryRun: true });
    expect(result.dryRun).toBe(true);
    expect(result.written).toEqual([]);
    expect(existsSync(dir)).toBe(false);
    expect(Object.keys(result.plan.addDependencies)).toContain(
      '@happyvertical/smrt-commerce',
    );
    expect(readdirSync(work)).not.toContain('dry');
  });

  it('pins added packages to the CLI release without a framework dependency', async () => {
    const bare = join(work, 'bare-template');
    mkdirSync(bare);
    writeFileSync(join(bare, 'package.json'), '{"name":"bare"}\n');
    const { result } = await apply('yoga-studio', join(work, 'bare-out'), {
      template: bare,
    });
    expect(result.plan.addDependencies['@happyvertical/smrt-commerce']).toBe(
      '9.9.9',
    );
  });
});

describe("apply pins smrt to the CLI's release (#4055)", () => {
  /** A template that pins the vulnerable 0.55 line and locks it. */
  function writeStaleTemplate(dir: string, lockfile = 'pnpm-lock.yaml') {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      `${JSON.stringify(
        {
          name: '@smrt-app/start',
          scripts: { 'app:setup': 'smrt app setup' },
          dependencies: {
            '@happyvertical/smrt-core': '^0.55.21',
            '@happyvertical/smrt-ui': '0.55.21',
            '@happyvertical/smrt-users': '~0.55.0',
            '@happyvertical/smrt-local': 'link:../smrt-local',
            '@happyvertical/smrt-alias': 'npm:@happyvertical/smrt-core@0.55.21',
            '@happyvertical/sql': '^0.103.5',
            svelte: '^5.57.1',
          },
          devDependencies: {
            '@happyvertical/smrt-cli': '^0.55.21',
            vitest: '4.1.10',
          },
          peerDependencies: { '@happyvertical/smrt-types': '>=0.55.0' },
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      join(dir, lockfile),
      "  '@happyvertical/smrt-core@0.55.21':\n    resolution: {}\n",
    );
  }

  async function applyStale(cliVersion: string, extra = {}) {
    const stale = join(work, 'stale-template');
    writeStaleTemplate(stale);
    const report = await validate(doc({ recipes: ['commerce.customers'] }));
    const dir = join(work, 'app');
    const result = applyCookbook({
      cookbook: report.cookbook as Cookbook,
      packages: report.packages,
      dir,
      template: stale,
      install: false,
      cliVersion,
      cwd: work,
      ...extra,
    });
    return { stale, dir, result };
  }

  it('pins every template smrt dependency and devDependency to the CLI version', async () => {
    const { dir, result } = await applyStale('0.57.0');
    const pkg = readJson(join(dir, 'package.json'));
    expect(pkg.dependencies['@happyvertical/smrt-core']).toBe('0.57.0');
    expect(pkg.dependencies['@happyvertical/smrt-ui']).toBe('0.57.0');
    expect(pkg.dependencies['@happyvertical/smrt-users']).toBe('0.57.0');
    expect(pkg.devDependencies['@happyvertical/smrt-cli']).toBe('0.57.0');
    expect(result.plan.smrtVersion).toBe('0.57.0');
    expect(
      result.plan.repinnedDependencies['@happyvertical/smrt-core'],
    ).toEqual({ from: '^0.55.21', to: '0.57.0' });
    expect(result.warnings).toEqual([]);
  });

  it('gives recipe-added smrt packages the CLI version', async () => {
    const { dir, result } = await applyStale('0.57.0');
    expect(result.plan.addDependencies).toEqual({
      '@happyvertical/smrt-commerce': '0.57.0',
    });
    expect(
      readJson(join(dir, 'package.json')).dependencies[
        '@happyvertical/smrt-commerce'
      ],
    ).toBe('0.57.0');
  });

  it('leaves non-smrt dependencies, protocol specs and peer ranges alone', async () => {
    const { dir } = await applyStale('0.57.0');
    const pkg = readJson(join(dir, 'package.json'));
    expect(pkg.dependencies['@happyvertical/sql']).toBe('^0.103.5');
    expect(pkg.dependencies.svelte).toBe('^5.57.1');
    expect(pkg.devDependencies.vitest).toBe('4.1.10');
    expect(pkg.dependencies['@happyvertical/smrt-local']).toBe(
      'link:../smrt-local',
    );
    expect(pkg.dependencies['@happyvertical/smrt-alias']).toBe(
      'npm:@happyvertical/smrt-core@0.55.21',
    );
    expect(pkg.peerDependencies['@happyvertical/smrt-types']).toBe('>=0.55.0');
  });

  it('drops the template lockfile so the install cannot keep the old smrt versions', async () => {
    const { stale, dir, result } = await applyStale('0.57.0');
    expect(result.plan.removedLockfiles).toEqual(['pnpm-lock.yaml']);
    expect(existsSync(join(dir, 'pnpm-lock.yaml'))).toBe(false);
    expect(
      readdirSync(dir)
        .filter((f) => /lock/.test(f))
        .map((f) => readFileSync(join(dir, f), 'utf-8'))
        .join(''),
    ).not.toContain('0.55.21');
    // The template itself is untouched.
    expect(existsSync(join(stale, 'pnpm-lock.yaml'))).toBe(true);
  });

  it('keeps the package manager the dropped lockfile named', async () => {
    const stale = join(work, 'yarn-template');
    writeStaleTemplate(stale, 'yarn.lock');
    const report = await validate(doc({ recipes: ['commerce.customers'] }));
    const dir = join(work, 'yarn-app');
    const result = applyCookbook({
      cookbook: report.cookbook as Cookbook,
      packages: report.packages,
      dir,
      template: stale,
      install: false,
      cliVersion: '0.57.0',
      cwd: work,
    });
    expect(existsSync(join(dir, 'yarn.lock'))).toBe(false);
    expect(result.nextSteps).toContain('yarn install');
  });

  it('chooses the package manager from copied files, not git-ignored ones', async () => {
    const repo = join(work, 'git-stale-template');
    writeStaleTemplate(repo);
    writeFileSync(join(repo, '.gitignore'), 'yarn.lock\n');
    writeFileSync(join(repo, 'yarn.lock'), 'ignored');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const report = await validate(doc({ recipes: ['commerce.customers'] }));
    const dir = join(work, 'git-stale-app');
    const result = applyCookbook({
      cookbook: report.cookbook as Cookbook,
      packages: report.packages,
      dir,
      template: repo,
      install: false,
      cliVersion: '0.57.0',
      cwd: work,
    });
    expect(result.plan.removedLockfiles).toEqual(['pnpm-lock.yaml']);
    expect(existsSync(join(dir, 'yarn.lock'))).toBe(false);
    expect(result.nextSteps).toContain('pnpm install');
  });

  it('plans the pin and the dropped lockfile in a dry run without writing', async () => {
    const { dir, result } = await applyStale('0.57.0', { dryRun: true });
    expect(existsSync(dir)).toBe(false);
    expect(result.plan.removedLockfiles).toEqual(['pnpm-lock.yaml']);
    expect(Object.keys(result.plan.repinnedDependencies)).toContain(
      '@happyvertical/smrt-cli',
    );
  });

  it.each([
    '0.57.1-next.0',
    '0.0.0',
  ])('keeps the template ranges and warns for an unreleased CLI %s', async (version) => {
    const { dir, result } = await applyStale(version);
    const pkg = readJson(join(dir, 'package.json'));
    expect(pkg.dependencies['@happyvertical/smrt-core']).toBe('^0.55.21');
    expect(pkg.dependencies['@happyvertical/smrt-commerce']).toBe('^0.55.21');
    expect(existsSync(join(dir, 'pnpm-lock.yaml'))).toBe(true);
    expect(result.plan.smrtVersion).toBeUndefined();
    expect(result.warnings.join(' ')).toMatch(/not a published release/);
  });

  it('does not repin an existing project on --into or re-apply', async () => {
    const dir = join(work, 'mine');
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'mine',
        dependencies: { '@happyvertical/smrt-core': '0.56.2' },
      }),
    );
    writeFileSync(join(dir, 'pnpm-lock.yaml'), 'keep');
    const report = await validate(doc({ recipes: ['commerce.customers'] }));
    const result = applyCookbook({
      cookbook: report.cookbook as Cookbook,
      packages: report.packages,
      dir,
      into: true,
      install: false,
      cliVersion: '0.57.0',
      cwd: work,
    });
    const pkg = readJson(join(dir, 'package.json'));
    expect(pkg.dependencies['@happyvertical/smrt-core']).toBe('0.56.2');
    expect(pkg.dependencies['@happyvertical/smrt-commerce']).toBe('0.56.2');
    expect(readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf-8')).toBe('keep');
    expect(result.plan.repinnedDependencies).toEqual({});
  });
});

describe('registry fallback', () => {
  it('reads the exported manifest from the package tarball', async () => {
    const pkgDir = join(work, 'tarball', 'package', 'dist', 'lib');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(work, 'tarball', 'package', 'package.json'),
      JSON.stringify({ exports: { './manifest': './dist/lib/manifest.json' } }),
    );
    writeFileSync(
      join(pkgDir, 'manifest.json'),
      JSON.stringify({
        packageName: '@happyvertical/smrt-widgets',
        packageVersion: '1.0.0',
        recipes: [{ id: 'widgets.basic', requires: [] }],
      }),
    );
    const tgz = join(work, 'widgets.tgz');
    await create({ gzip: true, file: tgz, cwd: join(work, 'tarball') }, [
      'package',
    ]);
    const bytes = readFileSync(tgz);
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      const ok = url.endsWith('/latest') || url.endsWith('.tgz');
      return {
        ok,
        status: ok ? 200 : 404,
        json: async () => ({
          version: '1.0.0',
          dist: { tarball: 'https://registry.example/widgets.tgz' },
        }),
        arrayBuffer: async () =>
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      };
    };
    const index = createRecipeIndex();
    const loaded = await loadRegistryManifest(
      index,
      '@happyvertical/smrt-widgets',
      {
        registryUrl: 'https://registry.example',
        versionHint: '0.5.0',
        fetchImpl,
      },
    );
    expect(loaded).toBe(true);
    expect(index.recipes.get('widgets.basic')?.packageName).toBe(
      '@happyvertical/smrt-widgets',
    );
    expect(urls[0]).toBe(
      'https://registry.example/@happyvertical%2Fsmrt-widgets/0.5.0',
    );
  });
});

describe('registry fetch hardening', () => {
  const meta = (tarball: string, extra: object = {}) => ({
    ok: true,
    status: 200,
    json: async () => ({ version: '1.0.0', dist: { tarball, ...extra } }),
    arrayBuffer: async () => new ArrayBuffer(8),
  });

  it('fetches nothing outside the framework packages a cookbook names', async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return meta('https://registry.example/x.tgz');
    };
    for (const name of [
      '@evil/pkg',
      '@happyvertical/other',
      '@happyvertical/smrt-%2e%2e',
      'smrt-core',
    ]) {
      expect(
        await loadRegistryManifest(createRecipeIndex(), name, {
          registryUrl: 'https://registry.example',
          fetchImpl,
        }),
      ).toBe(false);
    }
    expect(urls).toEqual([]);
    const index = await resolveRecipeIndex(
      { features: ['@evil/x:Foo'], recipes: [] },
      {
        dir: work,
        registryOptions: { registryUrl: 'https://registry.example', fetchImpl },
      },
    );
    expect(urls).toEqual([]);
    expect(index.missing.has('@evil/x')).toBe(true);
  });

  it('ignores a registry manifest that names a different package', async () => {
    const pkg = join(work, 'imposter', 'package', 'dist');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(work, 'imposter', 'package', 'package.json'),
      JSON.stringify({ exports: { './manifest': './dist/manifest.json' } }),
    );
    writeFileSync(
      join(pkg, 'manifest.json'),
      JSON.stringify({
        packageName: '@happyvertical/smrt-products',
        recipes: [{ id: 'products.simple' }],
      }),
    );
    const tgz = join(work, 'imposter.tgz');
    await create({ gzip: true, file: tgz, cwd: join(work, 'imposter') }, [
      'package',
    ]);
    const bytes = readFileSync(tgz);
    const fetchImpl = async (url: string) => ({
      ...meta('https://registry.example/x.tgz'),
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    });
    const index = createRecipeIndex();
    expect(
      await loadRegistryManifest(index, '@happyvertical/smrt-widgets', {
        registryUrl: 'https://registry.example',
        fetchImpl,
      }),
    ).toBe(false);
    expect(index.recipes.size).toBe(0);
  });

  it('sends the registry token only to the registry origin', async () => {
    const seen: Array<{ url: string; auth?: string }> = [];
    const fetchImpl = (tarball: string) => async (url: string, init?: any) => {
      seen.push({ url, auth: init?.headers?.authorization });
      return meta(tarball);
    };
    writeFileSync(
      join(work, '.npmrc'),
      '@happyvertical:registry=https://npm.example.test/\n//npm.example.test/:_authToken=sekret\n',
    );
    const run = async (tarball: string) => {
      seen.length = 0;
      const found = await lookupPackage('@happyvertical/smrt-widgets', {
        dir: work,
        fetchImpl: fetchImpl(tarball),
      });
      if (found) await downloadPackage(found, fetchImpl(tarball));
      return found;
    };
    // Same origin: the token goes along.
    expect(await run('https://npm.example.test/w.tgz')).not.toBeNull();
    expect(seen.map((s) => s.auth)).toEqual(['Bearer sekret', 'Bearer sekret']);
    // A foreign https host gets the tarball request without the token.
    expect(await run('https://cdn.elsewhere.test/w.tgz')).not.toBeNull();
    expect(seen[1]).toEqual({
      url: 'https://cdn.elsewhere.test/w.tgz',
      auth: undefined,
    });
    // A foreign plain-http tarball is refused outright.
    expect(await run('http://cdn.elsewhere.test/w.tgz')).toBeNull();
  });

  it('refuses a version that is not a plain version', async () => {
    const found = await lookupPackage('@happyvertical/smrt-widgets', {
      registryUrl: 'https://registry.example',
      fetchImpl: async () => ({
        ...meta('https://registry.example/w.tgz'),
        json: async () => ({
          version: '../../x',
          dist: { tarball: 'https://registry.example/w.tgz' },
        }),
      }),
    });
    expect(found).toBeNull();
  });
});

describe('manifest and registry resolution', () => {
  it('resolves the manifest through package.json exports, then fallbacks', () => {
    const lib = join(work, 'lib-pkg');
    mkdirSync(join(lib, 'dist', 'lib'), { recursive: true });
    writeFileSync(join(lib, 'dist', 'lib', 'manifest.json'), '{}');
    writeFileSync(
      join(lib, 'package.json'),
      JSON.stringify({ exports: { './manifest': './dist/lib/manifest.json' } }),
    );
    expect(manifestPathForPackageDir(lib)).toBe(
      join(lib, 'dist', 'lib', 'manifest.json'),
    );
    const plain = join(work, 'plain-pkg');
    mkdirSync(join(plain, 'dist'), { recursive: true });
    writeFileSync(join(plain, 'dist', 'manifest.json'), '{}');
    expect(manifestPathForPackageDir(plain)).toBe(
      join(plain, 'dist', 'manifest.json'),
    );
    expect(manifestPathForPackageDir(join(work, 'nope'))).toBeNull();
  });

  it('reads the scope registry from .npmrc before npm_config_registry', () => {
    writeFileSync(
      join(work, '.npmrc'),
      '@happyvertical:registry=https://npm.example.test/\n//npm.example.test/:_authToken=sekret\n',
    );
    vi.stubEnv('npm_config_registry', 'https://env.example.test/');
    expect(registryForPackage('@happyvertical/smrt-products', work)).toEqual({
      url: 'https://npm.example.test',
      token: 'sekret',
    });
    vi.unstubAllEnvs();
  });

  it('falls back to npm_config_registry for an unscoped package', () => {
    vi.stubEnv('npm_config_registry', 'https://env.example.test/');
    expect(registryForPackage('left-pad', work).url).toBe(
      'https://env.example.test',
    );
    vi.unstubAllEnvs();
  });
});

describe('drive-by fixes found while building smrt kitchen (#3750)', () => {
  it('names a project outside the working tree by its absolute path', () => {
    const cwd = join(work, 'here');
    expect(nextSteps(join(cwd, 'app'), {}, true, cwd)[0]).toBe('cd app');
    const outside = join(work, 'elsewhere', 'app');
    expect(nextSteps(outside, {}, true, cwd)[0]).toBe(`cd ${outside}`);
  });

  it('does not read a JavaScript ./manifest export as a JSON manifest', () => {
    const pkg = join(work, 'js-manifest');
    mkdirSync(join(pkg, 'dist'), { recursive: true });
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({ exports: { './manifest': './dist/manifest.js' } }),
    );
    writeFileSync(join(pkg, 'dist', 'manifest.js'), 'export const x = 1;');
    expect(manifestPathForPackageDir(pkg)).toBeNull();
    writeFileSync(join(pkg, 'dist', 'manifest.json'), '{}');
    expect(manifestPathForPackageDir(pkg)).toBe(
      join(pkg, 'dist', 'manifest.json'),
    );
  });
});

describe('apply hardening (review of #3765)', () => {
  const minimal = async () => {
    const report = await validate(doc({ recipes: ['commerce.customers'] }));
    return report;
  };

  it('refuses a template that carries a symbolic link, writing nothing outside the project', async () => {
    const outside = join(work, 'outside.txt');
    writeFileSync(outside, 'keep me');
    symlinkSync(outside, join(template, 'smrt.cookbook.json'));
    const report = await minimal();
    const dir = join(work, 'linked');
    expect(() =>
      applyCookbook({
        cookbook: report.cookbook as Cookbook,
        packages: report.packages,
        dir,
        template,
        install: false,
        cliVersion: '9.9.9',
        cwd: work,
      }),
    ).toThrow(/symbolic link/);
    expect(readFileSync(outside, 'utf-8')).toBe('keep me');
  });

  it('refuses a template ref or url that git would read as an option', () => {
    expect(() => acquireTemplate('github:a/b#--upload-pack=x')).toThrow(
      /Invalid template source/,
    );
  });

  it('keeps the install off this process stdout and stdin when asked', async () => {
    const bin = join(work, 'bin');
    mkdirSync(bin);
    // Whichever package manager the project picks must be the fake one.
    for (const manager of ['npm', 'pnpm', 'yarn', 'bun']) {
      const fake = join(bin, manager);
      writeFileSync(fake, '#!/bin/sh\necho STDOUT-LEAK\necho to-stderr >&2\n');
      chmodSync(fake, 0o755);
    }
    const script = join(work, 'run-install.mts');
    const here = dirname(fileURLToPath(import.meta.url));
    writeFileSync(
      script,
      `import { applyCookbook } from ${JSON.stringify(join(here, '../cookbook/apply.ts'))};
applyCookbook({ cookbook: { version: 1, recipes: [], features: [], policies: [] } as never, packages: [], dir: ${JSON.stringify(join(work, 'installed'))}, template: ${JSON.stringify(template)}, install: true, installOutput: 'stderr', cliVersion: '9.9.9', cwd: ${JSON.stringify(work)} });
`,
    );
    const tsx = join(here, '../../../../../node_modules/.bin/tsx');
    const run = spawnSync(tsx, [script], {
      env: {
        ...testHomeEnvironment(),
        PATH: `${bin}:${process.env.PATH}`,
        HOME: work,
      },
      encoding: 'utf-8',
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).not.toContain('STDOUT-LEAK');
    expect(run.stderr).toContain('STDOUT-LEAK');
  }, 60_000);
});

describe('scopedProjectName (#4061)', () => {
  it('keeps the template scope, else uses @smrt-app, so SMRT can qualify class names', () => {
    expect(scopedProjectName('bakery', '@smrt-app/sveltekit-app')).toBe(
      '@smrt-app/bakery',
    );
    expect(scopedProjectName('bakery', '@acme/starter')).toBe('@acme/bakery');
    expect(scopedProjectName('bakery', 'unscoped-template')).toBe(
      '@smrt-app/bakery',
    );
    expect(scopedProjectName('bakery', undefined)).toBe('@smrt-app/bakery');
  });

  it('never reproduces the template name, whose app identity it would share', () => {
    expect(scopedProjectName('sveltekit-app', '@smrt-app/sveltekit-app')).toBe(
      '@smrt-app/sveltekit-app-project',
    );
  });

  it('compares with the template name after truncating to 214 characters', () => {
    const template = `@smrt-app/${'a'.repeat(204)}`;
    const name = scopedProjectName('a'.repeat(205), template);
    expect(name).not.toBe(template);
    expect(name.length).toBeLessThanOrEqual(214);
    expect(name.endsWith('-project')).toBe(true);
    // A slug that already ends in the suffix at the truncation point.
    const tricky = `${'a'.repeat(195)}-project`;
    const trickyTemplate = `@smrt-app/${tricky}`;
    expect(scopedProjectName(`${tricky}-project`, trickyTemplate)).not.toBe(
      trickyTemplate,
    );
  });

  it('stays a valid name when a long template scope leaves no room for a suffix', () => {
    const template = `@${'a'.repeat(205)}/starter`;
    expect(template.length).toBe(214);
    const name = scopedProjectName('starter', template);
    expect(name).not.toBe(template);
    expect(name.length).toBeLessThanOrEqual(214);
    expect(name).toMatch(/^@[a-z0-9._~-]+\/[a-z0-9][a-z0-9._~-]*$/);
  });

  it('stays within the 214-character npm name limit', () => {
    const name = scopedProjectName('a'.repeat(300), '@smrt-app/start');
    expect(name.length).toBeLessThanOrEqual(214);
    expect(name.startsWith('@smrt-app/a')).toBe(true);
  });
});

describe('cookbook apply refreshes agent docs (#4878)', () => {
  function run(dir: string, extra: Record<string, unknown> = {}) {
    return cookbookCommands['cookbook apply'].handler?.(
      [join(fixtureDir, 'bakery.cookbook.json'), dir],
      {
        template,
        manifests: [manifests],
        'no-registry': true,
        'no-install': true,
        ...extra,
      },
    );
  }

  function seam(
    refresh: (typeof scaffoldAgentDocs)['refresh'] = async () => ({
      status: 'written',
      root: '',
      warnings: [],
    }),
  ) {
    return vi.spyOn(scaffoldAgentDocs, 'refresh').mockImplementation(refresh);
  }

  it('refreshes at the written project in write mode, after a new apply', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const refresh = seam();
    const dir = join(work, 'fresh');
    await run(dir);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0][0]).toMatchObject({ cwd: dir, mode: 'write' });
    expect(existsSync(join(dir, 'smrt.cookbook.json'))).toBe(true);
  });

  it('refreshes for --into too', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const dir = join(work, 'existing');
    await run(dir);
    const refresh = seam();
    await run(dir, { into: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0][0]).toMatchObject({ cwd: dir });
  });

  it('does not refresh on --dry-run', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const refresh = seam();
    await run(join(work, 'dry'), { 'dry-run': true });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a failing refresh keeps the result, stdout JSON and exit status', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit');
    seam(async () => {
      throw new Error('boom');
    });
    const dir = join(work, 'broken');
    await run(dir, { json: true });
    expect(exit).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0] as string).dryRun).toBe(false);
    expect(err.mock.calls.join('\n')).toContain(
      'agent docs refresh failed: boom',
    );
    expect(existsSync(join(dir, 'smrt.cookbook.json'))).toBe(true);
  });

  it('nothing installed prints one stderr hint and leaves stdout alone', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    seam(async () => ({
      status: 'skipped-nothing-installed',
      root: '',
      warnings: [],
    }));
    await run(join(work, 'bare'), { json: true });
    expect(log).toHaveBeenCalledTimes(1);
    expect(err.mock.calls.flat().join('\n')).toContain('smrt docs:agents');
  });
});

describe('source-checkout SDK identity', () => {
  it.each([
    undefined,
    '/selected-checkout',
  ])('only scaffolds the checkout hook when SMRT_ROOT is selected (%s)', (smrtRoot) => {
    vi.stubEnv('SMRT_ROOT', smrtRoot);
    try {
      const dir = join(work, 'bundled-app');
      applyCookbook({
        cookbook: {
          $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
          version: 1,
          recipes: [],
          features: [],
          policies: [],
        },
        packages: [],
        hostedModels: [],
        dir,
        install: false,
        cliVersion: '0.79.6',
      });
      expect(existsSync(join(dir, '.pnpmfile.cjs'))).toBe(Boolean(smrtRoot));
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('bundles the complete authored provider closure independently of generated manifests', () => {
    const bundled = acquireTemplate('bundled:sveltekit');
    try {
      const dependencies = readJson(
        join(bundled.root, 'package.json'),
      ).dependencies;
      const packagesDir = join(fixtureDir, '../../../..');
      const providers = new Map(
        readdirSync(packagesDir, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isDirectory() &&
              existsSync(join(packagesDir, entry.name, 'package.json')),
          )
          .map((entry) =>
            readJson(join(packagesDir, entry.name, 'package.json')),
          )
          .map((pkg) => [pkg.name, pkg]),
      );
      for (const name of Object.keys(dependencies)) {
        const pkg = providers.get(name);
        if (!pkg) continue;
        for (const dependency of Object.keys({
          ...pkg.dependencies,
          ...pkg.optionalDependencies,
        })) {
          if (dependency.startsWith('@happyvertical/smrt-'))
            expect(
              dependencies,
              `${name} requires ${dependency}`,
            ).toHaveProperty(dependency);
        }
      }
      expect(dependencies).toHaveProperty('@happyvertical/smrt-personas');
    } finally {
      bundled.cleanup();
    }
  });

  it('links the application SQL SDK to the checkout core SDK without registry resolution', () => {
    const root = mkdtempSync(join(tmpdir(), 'smrt-checkout-sdk-'));
    try {
      const checkout = join(root, 'checkout');
      const project = join(root, 'app');
      const core = join(checkout, 'packages/core');
      mkdirSync(join(core, 'node_modules/@happyvertical/sql'), {
        recursive: true,
      });
      mkdirSync(project);
      writeFileSync(
        join(core, 'package.json'),
        JSON.stringify({
          name: '@happyvertical/smrt-core',
          version: '0.60.18',
          exports: { './checkout-only': './checkout-only.cjs' },
        }),
      );
      writeFileSync(
        join(core, 'checkout-only.cjs'),
        'module.exports = "checkout";',
      );
      writeFileSync(
        join(core, 'node_modules/@happyvertical/sql/package.json'),
        JSON.stringify({ name: '@happyvertical/sql', version: '0.112.3' }),
      );
      const require = createRequire(import.meta.url);
      const {
        configureLocalSmrt,
      } = require('@happyvertical/smrt-cli/source-checkout');
      const config = { overrides: { unrelated: '1.0.0' } };
      expect(configureLocalSmrt(config, project, undefined)).toBe(config);
      const local = configureLocalSmrt(config, project, checkout);
      expect(local.overrides['@happyvertical/sql']).toBe(
        'link:.smrt-local/packages/core/node_modules/@happyvertical/sql',
      );
      expect(local.overrides.unrelated).toBe('1.0.0');
      const sdk = local.overrides['@happyvertical/sql'].slice('link:'.length);
      expect(
        JSON.parse(readFileSync(join(project, sdk, 'package.json'), 'utf8'))
          .version,
      ).toBe('0.112.3');
      expect(JSON.stringify(local)).not.toContain(checkout);
      // A previously installed release with the same version lacks the new
      // checkout export. Version equality must never keep that release linked.
      const published = join(root, 'published-core');
      mkdirSync(published);
      writeFileSync(
        join(published, 'package.json'),
        JSON.stringify({
          name: '@happyvertical/smrt-core',
          version: '0.60.18',
          exports: {},
        }),
      );
      writeFileSync(
        join(project, 'package.json'),
        JSON.stringify({
          name: 'cold-sdk-consumer',
          dependencies: {
            '@happyvertical/smrt-core': 'file:../published-core',
          },
        }),
      );
      execFileSync('pnpm', ['install', '--offline', '--ignore-scripts'], {
        cwd: project,
        stdio: 'pipe',
        timeout: 30000,
      });
      const consumer = createRequire(join(project, 'package.json'));
      expect(() =>
        consumer.resolve('@happyvertical/smrt-core/checkout-only'),
      ).toThrow();
      writeFileSync(
        join(project, 'package.json'),
        JSON.stringify({
          name: 'cold-sdk-consumer',
          dependencies: {
            '@happyvertical/sql': '^0.89.12',
            '@happyvertical/smrt-core': '0.60.18',
          },
        }),
      );
      writeFileSync(
        join(project, '.pnpmfile.cjs'),
        `module.exports = { hooks: { updateConfig(config) { return require(${JSON.stringify(require.resolve('@happyvertical/smrt-cli/source-checkout'))}).configureLocalSmrt(config, __dirname, ${JSON.stringify(checkout)}); } } };`,
      );
      // Switching this fixture from a release to checkout overrides deliberately
      // changes its lockfile configuration, including when the suite runs in CI.
      execFileSync(
        'pnpm',
        ['install', '--no-frozen-lockfile', '--offline', '--ignore-scripts'],
        {
          cwd: project,
          stdio: 'pipe',
          timeout: 30000,
        },
      );
      // Resolve in a fresh consumer process, as the subsequent app build does;
      // Node caches the old package exports after the earlier negative lookup.
      expect(
        execFileSync(
          process.execPath,
          [
            '-e',
            "process.stdout.write(require('@happyvertical/smrt-core/checkout-only'))",
          ],
          { cwd: project, encoding: 'utf8' },
        ),
      ).toBe('checkout');
      expect(
        JSON.parse(
          readFileSync(
            join(project, 'node_modules/@happyvertical/sql/package.json'),
            'utf8',
          ),
        ).version,
      ).toBe('0.112.3');
      rmSync(join(core, 'node_modules'), { recursive: true, force: true });
      expect(() => configureLocalSmrt(config, project, checkout)).toThrow(
        'Install the SMRT checkout dependencies',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('cookbook custom models, starter parity, and status/export (#6624)', () => {
  const loanerMatFixture: Cookbook = {
    $schema: COOKBOOK_SCHEMA_URL,
    version: 1,
    recipes: [],
    features: ['@fixture/models:LoanerMat'],
    policies: [
      {
        objectRef: '@fixture/models:LoanerMat',
        fieldName: 'feeCurrency',
        scopeType: 'app',
        readOnly: true,
      },
    ],
    models: {
      version: 1,
      packageName: '@fixture/models',
      fields: {},
      lists: {
        LoanerMat: {
          label: 'Mats',
          icon: 'layers',
          displayField: 'size',
          fields: {
            size: { type: 'text' },
            fee: { type: 'money', currency: 'CAD' },
            condition: { type: 'choice', choices: ['new', 'used'] },
          },
        },
      },
    },
  };

  it('validates Core LoanerMat custom models, money currency companions, and custom field extensions', async () => {
    const report = await validate(JSON.stringify(loanerMatFixture));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.packages).toEqual([]);
    expect(report.hostedModels).toEqual([]);

    // Custom field extension on a manifest model + reference to a custom list.
    const extended: Cookbook = {
      ...loanerMatFixture,
      recipes: ['commerce.customers'],
      policies: [
        ...loanerMatFixture.policies,
        {
          objectRef: '@happyvertical/smrt-commerce:Customer',
          fieldName: 'preferredMat',
          scopeType: 'app',
          label: 'Preferred mat',
        },
      ],
      models: {
        ...loanerMatFixture.models!,
        fields: {
          '@happyvertical/smrt-commerce:Customer': {
            preferredMat: { type: 'reference', target: 'LoanerMat' },
          },
        },
      },
    };
    const extReport = await validate(JSON.stringify(extended));
    expect(extReport.errors).toEqual([]);
    expect(extReport.ok).toBe(true);
    expect(extReport.packages).toContain('@happyvertical/smrt-commerce');

    // Undeclared local list and unknown reference target fail validation.
    const missingList = await validate(
      JSON.stringify({
        ...loanerMatFixture,
        features: ['@fixture/models:MissingMat'],
      }),
    );
    expect(missingList.ok).toBe(false);
    expect(missingList.errors[0]).toContain('does not exist in models.lists');
  });

  it('rebinds portable models.packageName on new apply and fails closed before writing on conflicting --into models', async () => {
    const newDir = join(work, 'loaner-app');
    const report = await validate(JSON.stringify(loanerMatFixture));
    expect(report.ok).toBe(true);

    const applied = applyCookbook({
      cookbook: report.cookbook!,
      packages: report.packages,
      hostedModels: report.hostedModels,
      dir: newDir,
      template,
      install: false,
      cliVersion: '9.9.9',
      cwd: work,
    });
    expect(applied.plan.projectName).toBe('@smrt-app/loaner-app');
    const writtenCookbook = readJson(join(newDir, 'smrt.cookbook.json'));
    expect(writtenCookbook.models.packageName).toBe('@smrt-app/loaner-app');
    expect(writtenCookbook.features).toEqual([
      '@smrt-app/loaner-app:LoanerMat',
    ]);
    expect(writtenCookbook.policies[0].objectRef).toBe(
      '@smrt-app/loaner-app:LoanerMat',
    );

    // Conflicting models.packageName on --into fails BEFORE writing package.json or smrt.cookbook.json.
    const pkgBefore = readFileSync(join(newDir, 'package.json'), 'utf-8');
    const cookbookBefore = readFileSync(
      join(newDir, 'smrt.cookbook.json'),
      'utf-8',
    );
    expect(() =>
      applyCookbook({
        cookbook: loanerMatFixture,
        packages: ['@happyvertical/smrt-commerce'],
        dir: newDir,
        into: true,
        install: false,
        cliVersion: '9.9.9',
        cwd: work,
      }),
    ).toThrow(/Cannot apply cookbook models/);
    expect(readFileSync(join(newDir, 'package.json'), 'utf-8')).toBe(pkgBefore);
    expect(readFileSync(join(newDir, 'smrt.cookbook.json'), 'utf-8')).toBe(
      cookbookBefore,
    );
  });

  it('keeps Planner library.json, CLI cookbooks, and Core fixtures in exact parity', () => {
    const cliCookbooksDir = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../../cookbooks',
    );
    const plannerLibraryFile = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../planner/src/lib/library/library.json',
    );
    const plannerLibrary = JSON.parse(
      readFileSync(plannerLibraryFile, 'utf-8'),
    ) as { cookbooks: Array<{ id: string; document: Cookbook }> };

    for (const name of FIXTURES) {
      const plannerDoc = plannerLibrary.cookbooks.find(
        (entry) => entry.id === name,
      )?.document;
      const cliDoc = readJson(join(cliCookbooksDir, `${name}.cookbook.json`));
      const coreDoc = JSON.parse(readFixture(name));
      expect(cliDoc, `${name} CLI vs Planner`).toEqual(plannerDoc);
      expect(coreDoc, `${name} Core vs Planner`).toEqual(plannerDoc);
    }
  });

  it('inspects and round-trip exports live _smrt_app_model_changes via cookbook and app-def status/export', async () => {
    const appDir = join(work, 'journal-app');
    mkdirSync(appDir, { recursive: true });
    const seedDoc: Cookbook = JSON.parse(readFixture('yoga-studio'));
    const seedPath = join(appDir, 'smrt.cookbook.json');
    writeFileSync(seedPath, `${JSON.stringify(seedDoc, null, 2)}\n`);

    const dbPath = join(appDir, 'app.sqlite');
    const db = await getDatabase({ type: 'sqlite', url: dbPath });
    try {
      // Fresh DB with no journal table yet -> in sync with seed.
      const freshStatus = await inspectCookbookStatus({
        cwd: appDir,
        db: dbPath,
      });
      expect(freshStatus.inSync).toBe(true);
      expect(freshStatus.liveSource).toBe('none');

      const history = await createAppModelHistory({
        db,
        application: '@smrt-app/journal-app',
        tenantId: '00000000-0000-4000-8000-000000000001',
      });

      const liveDoc: Cookbook = {
        ...seedDoc,
        recipes: [...seedDoc.recipes, 'commerce.wholesale'].sort(),
        features: ['@smrt-app/journal-app:LoanerMat'],
        models: {
          ...loanerMatFixture.models!,
          packageName: '@smrt-app/journal-app',
        },
      };
      await history.append(
        {
          revision: 1,
          requestId: 'req-1',
          actor: 'owner-1',
          command: 'app.addList',
          before: seedDoc,
          after: liveDoc,
          status: 'pending',
        },
        0,
      );

      // Pending revision reports not inSync and surfaces pendingRevision.
      const pendingStatus = await inspectCookbookStatus({
        cwd: appDir,
        db: dbPath,
      });
      expect(pendingStatus.inSync).toBe(false);
      expect(pendingStatus.pendingRevision).toBe(1);

      await history.complete(1, 12);

      // Append and abandon revision 2 -> status ignores abandoned row and uses revision 1.
      await history.append(
        {
          revision: 2,
          requestId: 'req-2',
          actor: 'owner-1',
          command: 'app.removeList',
          before: liveDoc,
          after: seedDoc,
          status: 'pending',
        },
        1,
      );
      await history.abandon!(2, { actor: 'operator', reason: 'test' });

      const driftedStatus = await inspectCookbookStatus({
        cwd: appDir,
        db: dbPath,
      });
      expect(driftedStatus.inSync).toBe(false);
      expect(driftedStatus.revision).toBe(1);
      expect(driftedStatus.pendingRevision).toBeNull();
      expect(driftedStatus.diff.recipes.added).toEqual(['commerce.wholesale']);
      expect(driftedStatus.diff.models.addedLists).toEqual(['LoanerMat']);

      // Export via CLI alias `app-def export --write` and verify round-trip validation + inSync.
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      await cookbookCommands['app-def export'].handler?.([], {
        db: dbPath,
        file: seedPath,
        write: true,
        json: true,
      });
      const exportReceipt = JSON.parse(logSpy.mock.calls.at(-1)?.[0] as string);
      expect(exportReceipt).toMatchObject({
        ok: true,
        source: 'app_model_changes',
        revision: 1,
      });

      const exportedReport = await validateReal(
        readFileSync(seedPath, 'utf-8'),
      );
      expect(exportedReport.errors).toEqual([]);
      expect(exportedReport.ok).toBe(true);

      await cookbookCommands['app-def status'].handler?.([], {
        db: dbPath,
        file: seedPath,
        json: true,
      });
      const syncedStatus = JSON.parse(logSpy.mock.calls.at(-1)?.[0] as string);
      expect(syncedStatus.inSync).toBe(true);
      expect(syncedStatus.revision).toBe(1);

      // Export to explicit --output file also round-trips cleanly.
      const standaloneOut = join(appDir, 'exported.cookbook.json');
      const exported = await exportLiveCookbook({
        cwd: appDir,
        db: dbPath,
        output: standaloneOut,
      });
      expect(exported.writtenTo).toBe(standaloneOut);
      expect(readJson(standaloneOut).models.lists.LoanerMat.label).toBe('Mats');
    } finally {
      await (db as { close?: () => Promise<void> }).close?.();
    }
  });
});
