import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import templateConfig from '../template.config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(
  readFileSync(join(__dirname, '..', 'template', 'package.json'), 'utf8'),
) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
};
const publishedPackageJson = JSON.parse(
  readFileSync(join(__dirname, '..', 'package.json'), 'utf8'),
) as {
  devDependencies: Record<string, string>;
  files: string[];
  peerDependencies: Record<string, string>;
};
const itemSource = readFileSync(
  join(__dirname, '..', 'examples', 'notes', 'src', 'lib', 'objects', 'Note.ts'),
  'utf8',
);

describe('generated project metadata', () => {
  it('keeps every directly used s-m-r-t package on one release line', () => {
    const smrtDependencies = {
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
    };
    const smrtVersions = Object.entries(smrtDependencies).filter(([name]) =>
      name.startsWith('@happyvertical/smrt-'),
    );
    const releaseRange = smrtVersions[0]?.[1];

    expect(releaseRange).toMatch(/^\^0\.\d+\.\d+$/);
    for (const [name, version] of smrtVersions) {
      expect(version, name).toBe(releaseRange);
    }
  });

  it('ships the CLI directly and wires the browser WebMCP runtime', () => {
    expect(packageJson.devDependencies).toHaveProperty(
      '@happyvertical/smrt-cli',
    );
    expect(packageJson.dependencies['@happyvertical/smrt-cli']).toBeUndefined();
    expect(packageJson.dependencies['@happyvertical/smrt-web']).toBe(
      packageJson.dependencies['@happyvertical/smrt-core'],
    );
  });

  it('keeps gnode metadata aligned with the generated package', () => {
    expect(templateConfig.dependencies).toEqual(packageJson.dependencies);
    expect(templateConfig.devDependencies).toEqual(packageJson.devDependencies);
  });

  it('declares SQL as a published range in the app and uses the catalog in the wrapper', () => {
    const sql = '@happyvertical/sql';
    const workspace = parse(
      readFileSync(new URL('../../../pnpm-workspace.yaml', import.meta.url), 'utf8'),
    );
    expect(workspace.catalog[sql]).toEqual(expect.any(String));
    expect(packageJson.dependencies[sql]).toBe(workspace.catalog[sql]);
    expect(publishedPackageJson.peerDependencies[sql]).toBe('catalog:');
    expect(publishedPackageJson.devDependencies[sql]).toBe('catalog:');
  });

  it('publishes the gnode configuration needed by installed consumers', () => {
    expect(publishedPackageJson.files).toContain('template.config.js');
    expect(publishedPackageJson.files).toContain('mcp-apps-template');
  });

  it('uses the current migration command rather than deprecated db:setup', () => {
    expect(packageJson.scripts['db:migrate']).toBe(
      'vite build && smrt app migrate',
    );
    expect(JSON.stringify(packageJson)).not.toContain('db:setup');
  });

  it('ships typecheck as a TypeScript pass plus svelte-check (standards §10)', () => {
    expect(packageJson.scripts.typecheck).toBe(
      'svelte-kit sync && tsc --noEmit -p tsconfig.json && svelte-check --tsconfig ./tsconfig.json',
    );
  });

  it('ships starter test, lint, and format-check scripts with pinned tooling', () => {
    expect(packageJson.scripts.test).toBe('vitest run');
    expect(packageJson.scripts.lint).toBe('biome check .');
    expect(packageJson.scripts['format-check']).toBe('biome format .');
    expect(packageJson.devDependencies['@happyvertical/smrt-vitest']).toBe(
      packageJson.dependencies['@happyvertical/smrt-core'],
    );
    expect(packageJson.devDependencies.vitest).toBe('4.1.12');
    expect(packageJson.devDependencies['@biomejs/biome']).toBe('2.5.3');

    const vitestConfig = readFileSync(
      join(__dirname, '..', 'template', 'vitest.config.ts'),
      'utf8',
    );
    expect(vitestConfig).toContain('smrtVitestPlugin()');
    expect(vitestConfig).toContain("'src/**/*.test.ts'");
    expect(vitestConfig).toContain("'src/**/*.spec.ts'");
    expect(vitestConfig).toContain('testTimeout: 30000');
    expect(vitestConfig).toContain('hookTimeout: 30000');

    const biomeConfig = JSON.parse(
      readFileSync(join(__dirname, '..', 'template', 'biome.json'), 'utf8'),
    ) as {
      $schema: string;
      linter: {
        rules: {
          suspicious: { noExplicitAny: string };
          correctness: { noUnusedVariables: string };
        };
      };
      overrides: Array<{
        includes: string[];
        linter?: { rules?: Record<string, Record<string, string>> };
      }>;
    };
    expect(biomeConfig.$schema).toBe(
      'https://biomejs.dev/schemas/2.5.3/schema.json',
    );
    expect(biomeConfig.linter.rules.suspicious.noExplicitAny).toBe('error');
    expect(biomeConfig.linter.rules.correctness.noUnusedVariables).toBe(
      'error',
    );
    expect(
      biomeConfig.overrides.some((entry) =>
        entry.includes.includes('**/*.svelte'),
      ),
    ).toBe(true);
    expect(
      biomeConfig.overrides.some(
        (entry) =>
          entry.includes.includes('**/*.test.ts') &&
          entry.linter?.rules?.suspicious?.noConsole === 'off',
      ),
    ).toBe(true);
  });

  it('keeps scanner-visible CRUD actions literal in the decorator', () => {
    expect(itemSource.match(/include: \['list', 'get', 'create', 'update', 'delete'\]/g)).toHaveLength(3);
    expect(itemSource).not.toContain('...CRUD_ACTIONS');
  });

  it('ships no example object: the Note example is opt-in and outside the template', () => {
    const objects = join(__dirname, '..', 'template', 'src', 'lib', 'objects');
    expect(existsSync(join(objects, 'Note.ts'))).toBe(false);
    expect(readFileSync(join(objects, 'index.ts'), 'utf8')).not.toMatch(
      /^export .*\bNote\b/m,
    );
    expect(existsSync(join(__dirname, '..', 'template', 'src', 'routes', 'notes'))).toBe(
      false,
    );
    expect(publishedPackageJson.files).toContain('examples');
  });

  it('registers an explicit Note collection for generated CLI commands', () => {
    expect(itemSource).toContain(
      'export class NoteCollection extends SmrtCollection<Note>',
    );
    expect(itemSource).toContain(
      "ObjectRegistry.registerCollection('Note', NoteCollection)",
    );
  });
});


describe('SvelteKit 3 scaffold contract', () => {
  it('declares compatible Kit and adapter versions in the consumer', () => {
    expect(packageJson.devDependencies['@sveltejs/kit']).toBe('3.4.1');
    expect(packageJson.devDependencies['@sveltejs/adapter-node']).toBe('^6.0.6');
  });

  it('ships plugin configuration rather than a rejected legacy config', () => {
    for (const directory of ['template', 'cookbook-template']) {
      const root = join(__dirname, '..', directory);
      expect(existsSync(join(root, 'svelte.config.js'))).toBe(false);
      const vite = readFileSync(join(root, 'vite.config.ts'), 'utf8');
      expect(vite).toMatch(
        /sveltekit\(\{\s*adapter:\s*adapter\(\),\s*preprocess:\s*vitePreprocess\(\),?\s*\}\)/,
      );
    }
  });

  it('provides native subpath imports and the Kit 3 tooling base', () => {
    const root = join(__dirname, '..', 'template');
    const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(metadata.imports['#lib/*']).toBe('./src/lib/*');
    const config = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
    expect(config.extends).toBe('$app/tsconfig');
    expect(config.include).toContain('src');
    expect(config.exclude).toContain('src/service-worker');
  });

  it('keeps the static template on the same Kit 3 baseline', async () => {
    const root = join(__dirname, '..', '..', 'template-site-static-json');
    const { default: config } = await import('../../template-site-static-json/template.config.js');
    expect(config.devDependencies['@sveltejs/kit']).toBe('^3.4.1');
    expect(config.devDependencies['@sveltejs/adapter-static']).toBe('^4.0.1');
    expect(config.devDependencies.vite).toBe('^8.3.7');
    expect(existsSync(join(root, 'template', 'svelte.config.js'))).toBe(false);
    expect(readFileSync(join(root, 'template', 'vite.config.ts'), 'utf8')).toContain('strict: true');
  });
});
