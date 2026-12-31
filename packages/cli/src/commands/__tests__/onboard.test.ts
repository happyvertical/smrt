import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../../../package.json' with { type: 'json' };
import { requireCommandHandler } from '../../__tests__/command-handler.js';
import { APP_START_GUIDE_URL } from '../app-start-guide.js';
import { DEFAULT_TEMPLATE } from '../cookbook/apply.js';
import { onboardCommands } from '../onboard.js';
import { packageInstall } from '../onboard-catalog.js';

const { version } = packageJson;
const mocks = vi.hoisted(() => ({
  index: vi.fn(),
  intents: vi.fn(),
  sdk: vi.fn(),
  packageRoot: vi.fn(),
}));

vi.mock('@happyvertical/smrt-dev-mcp/knowledge', async (load) => ({
  ...(await load<typeof import('@happyvertical/smrt-dev-mcp/knowledge')>()),
  buildKnowledgeIndex: mocks.index,
  discoverIntents: mocks.intents,
  resolveCapabilityDiscovery: mocks.sdk,
}));
vi.mock('../kitchen/mcp/catalog.js', async (load) => ({
  ...(await load<typeof import('../kitchen/mcp/catalog.js')>()),
  packageRoot: mocks.packageRoot,
}));

const installed = {
  name: '@happyvertical/smrt-jobs',
  version: '1.2.3',
  kind: 'smrt',
  agentDoc: '# Jobs\n\n## Recurring retry rules',
  docSource: 'AGENTS.md',
  isInstalledDependency: true,
  moduleDocs: [],
  exportKeys: ['.'],
  mcpTools: [],
  objects: [{ className: 'Job' }],
  domainKnowledge: {
    objects: [{ name: 'Job', description: 'Background work item' }],
    summary: 'Workers and schedules',
    recipes: [
      {
        id: 'jobs.queue',
        label: 'Queue work',
        summary: 'Run durable batches',
        synonyms: ['task queue'],
      },
    ],
    surfaces: [{ kind: 'cli', name: 'jobs:list', operation: 'list' }],
  },
};

const releaseEntries = ['package', 'component', 'recipe', 'surface'].map(
  (category) => ({
    category,
    layer: 'smrt',
    id: category === 'package' ? installed.name : `release-${category}`,
    packageName: installed.name,
    version: '2.0.0',
    origin: 'release-catalog',
    source: 'packages/jobs/dist/smrt-knowledge.json',
    summary: 'Workers and schedules',
    guide: category === 'package' ? 'packages/jobs/AGENTS.md' : undefined,
  }),
);

function run(
  name: string,
  args: string[] = [],
  options: Record<string, unknown> = {},
) {
  return requireCommandHandler(onboardCommands[name])(args, options);
}

let root: string;
let catalogPath: string;
let log: ReturnType<typeof vi.spyOn>;
function json() {
  return JSON.parse(String(log.mock.lastCall?.[0]));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'smrt-onboard-'));
  const mcp = join(root, 'node_modules', '@happyvertical', 'smrt-dev-mcp');
  const dist = join(mcp, 'dist', 'knowledge');
  catalogPath = join(dist, 'catalog.json');
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    join(mcp, 'package.json'),
    JSON.stringify({ name: '@happyvertical/smrt-dev-mcp', version }),
  );
  writeFileSync(
    catalogPath,
    JSON.stringify({
      schemaVersion: 1,
      cliVersion: version,
      entries: releaseEntries,
      diagnostics: [],
    }),
  );
  mocks.packageRoot.mockReturnValue(root);
  mocks.index.mockResolvedValue({
    rootDir: root,
    packages: [{ ...installed, directory: root }],
    diagnostics: [],
  });
  mocks.intents.mockResolvedValue([]);
  mocks.sdk.mockResolvedValue({
    catalogStatus: 'missing',
    matches: [],
    verifiedAbsences: [],
    diagnostic: 'SDK catalog is unavailable.',
  });
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('smrt onboarding and catalog commands', () => {
  it('prints concise Markdown and size-bounded versioned JSON with project guide paths', async () => {
    await run('onboard');
    expect(log.mock.lastCall?.[0]).toContain('## Core concepts');
    expect(log.mock.lastCall?.[0]).toContain(join(root, 'AGENTS.md'));
    expect(log.mock.lastCall?.[0]).toContain(`](${APP_START_GUIDE_URL})`);
    mocks.index.mockResolvedValue({
      packages: Array.from({ length: 12 }, (_, i) => ({
        ...installed,
        name: `pkg-${i}`,
        directory: root,
      })),
    });
    await run('onboard', [], { format: 'json' });
    expect(json()).toMatchObject({
      schemaVersion: 1,
      cliVersion: version,
      appStartGuide: APP_START_GUIDE_URL,
      omittedPackageGuides: 4,
    });
    expect(json().concepts.join(' ')).toContain('one platform shell per app');
    expect(json().concepts.join(' ')).toContain('design-time inputs only');
    expect(json().gettingStarted[0]).toContain(DEFAULT_TEMPLATE);
    expect(json().gettingStarted.at(-1)).toContain(
      'production-shaped reference',
    );
    expect(json().packageGuides).toHaveLength(8);
    expect(String(log.mock.lastCall?.[0]).length).toBeLessThan(5000);
  });

  it('browses installed versions and declared surfaces with unknown runtime exposure', async () => {
    await run('catalog:browse', [], { format: 'json', layer: 'smrt' });
    expect(
      json().sections.flatMap(
        (section: { entries: unknown[] }) => section.entries,
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: 'package',
          id: installed.name,
          origin: 'installed',
          version: '1.2.3',
        }),
        expect.objectContaining({
          category: 'cookbook',
          id: 'bakery',
          origin: 'cli-release',
        }),
        expect.objectContaining({ category: 'recipe', id: 'jobs.queue' }),
        expect.objectContaining({ category: 'component', id: 'Job' }),
        expect.objectContaining({
          category: 'surface',
          id: 'cli:jobs:list',
          exposure: 'unknown',
        }),
      ]),
    );
    expect(JSON.stringify(json())).not.toContain('release-component');
    expect(mocks.intents).toHaveBeenCalledWith(
      expect.objectContaining({ rootDir: root, query: '', browse: true }),
    );
    expect(mocks.sdk).toHaveBeenCalledWith(
      expect.objectContaining({ browse: true }),
    );
  });

  it('browses, searches and suggests the pinned release outside a project', async () => {
    mocks.index.mockResolvedValue({
      rootDir: root,
      packages: [],
      diagnostics: [],
    });
    await run('onboard', [], { format: 'json' });
    expect(json()).toMatchObject({
      appStartGuide: APP_START_GUIDE_URL,
      packageGuides: [{ name: installed.name, version: '2.0.0' }],
    });
    await run('catalog:browse', [], {
      format: 'json',
      category: 'recipe',
      limit: 1,
    });
    expect(json().scope).toBe('release');
    expect(json().projectRoot).toBeUndefined();
    expect(json().smrtCatalog).toEqual({
      coverage: 'available',
      release: version,
    });
    expect(json().sections).toEqual([
      expect.objectContaining({
        category: 'recipe',
        total: 1,
        entries: [expect.objectContaining({ id: 'release-recipe' })],
      }),
    ]);
    await run('catalog:search', ['workers'], {
      format: 'json',
      category: 'component',
    });
    expect(json().sections[0].entries[0]).toMatchObject({
      id: 'release-component',
      origin: 'release-catalog',
    });
    await run('catalog:suggest', ['workers'], {
      format: 'json',
      category: 'package',
    });
    expect(json().sections[0].entries[0].next).toBe(
      'pnpm add --save-exact @happyvertical/smrt-jobs@2.0.0',
    );
  });

  it('reports a mismatched release catalog and continues with project evidence', async () => {
    writeFileSync(
      catalogPath,
      JSON.stringify({
        schemaVersion: 1,
        cliVersion: '0.0.0',
        entries: releaseEntries,
        diagnostics: [],
      }),
    );
    await run('catalog:browse', [], { format: 'json', category: 'package' });
    expect(json().smrtCatalog.coverage).toBe('unavailable');
    expect(json().sections[0].entries[0]).toMatchObject({
      id: installed.name,
      version: installed.version,
    });
    expect(json().diagnostics).toContain(
      'Shipped SMRT catalog version does not match this CLI.',
    );
  });

  it.each([
    ['version', 123],
    ['guide', []],
    ['keywords', { unexpected: true }],
    ['exposure', 'exposed'],
  ])('reports invalid release %s data in onboarding and catalog output', async (key, value) => {
    mocks.index.mockResolvedValue({
      rootDir: root,
      packages: [],
      diagnostics: [],
    });
    writeFileSync(
      catalogPath,
      JSON.stringify({
        schemaVersion: 1,
        cliVersion: version,
        entries: [{ ...releaseEntries[0], [key]: value }],
        diagnostics: [],
      }),
    );
    const diagnostic = 'Shipped SMRT catalog contains invalid entries.';
    await run('onboard', [], { format: 'json' });
    expect(json()).toMatchObject({
      packageGuides: [],
      diagnostics: [diagnostic],
    });
    await run('onboard');
    expect(log.mock.lastCall?.[0]).toContain(diagnostic);
    await run('catalog:browse', [], { format: 'json', category: 'package' });
    expect(json().smrtCatalog.coverage).toBe('unavailable');
    expect(json().diagnostics).toContain(diagnostic);
  });

  it('searches local AGENTS headings, component descriptions, and recipe metadata', async () => {
    await run('catalog:search', ['recurring', 'retry'], {
      format: 'json',
      category: 'package',
    });
    expect(json().sections[0].entries[0].id).toBe(installed.name);
    await run('catalog:search', ['background work item'], {
      format: 'json',
      category: 'component',
    });
    expect(json().sections[0].entries[0].id).toBe('Job');
    await run('catalog:search', ['task queue'], {
      format: 'json',
      category: 'recipe',
    });
    expect(json().sections[0].entries[0].id).toBe('jobs.queue');
    expect(json().diagnostics).toContain('SDK catalog is unavailable.');
  });

  it('suggests shared resolver matches while preserving SDK binding and local evidence', async () => {
    mocks.intents.mockResolvedValue([
      {
        intent: 'Run jobs',
        intentPage: '/intents/jobs.md',
        entryPoint: 'jobs',
        provenance: {
          source: 'packaged-index',
          indexPath: 'dist/knowledge/intents/index.md',
          release: version,
          contentHash: 'sha256:test',
        },
        homePackages: [
          {
            name: installed.name,
            installation: 'installed',
            version: installed.version,
          },
        ],
      },
    ]);
    mocks.sdk.mockResolvedValue({
      catalogStatus: 'available',
      digest: 'sha256:sdk',
      verifiedAbsences: [],
      matches: [
        {
          capability: {
            id: 'tasks.create',
            title: 'Create task',
            effects: ['write'],
            binding: {
              packageName: '@happyvertical/tasks',
              importPath: '@happyvertical/tasks',
              symbol: 'createTask',
              member: 'save',
              memberAccess: 'awaited-factory-result',
            },
          },
          catalogVersion: '3.4.5',
          docsUrl: 'https://example.com/tasks',
          local: { status: 'missing' },
          exposure: 'unknown',
        },
      ],
    });
    await run('catalog:suggest', ['I need to run asynchronous tasks'], {
      format: 'json',
    });
    expect(
      json().sections.flatMap(
        (section: { entries: unknown[] }) => section.entries,
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: 'package',
          id: installed.name,
          reason: 'Owns a matching SMRT intent.',
        }),
        expect.objectContaining({
          category: 'intent',
          exposure: 'unknown',
          localStatus: 'installed',
          contentHash: 'sha256:test',
        }),
        expect.objectContaining({
          category: 'capability',
          importPath: '@happyvertical/tasks',
          symbol: 'createTask',
          invocation: '(await createTask(...)).save(...)',
          localStatus: 'missing',
          exposure: 'unknown',
          next: 'pnpm add --save-exact @happyvertical/tasks@3.4.5',
        }),
      ]),
    );
    expect(mocks.sdk).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'I need to run asynchronous tasks',
        browse: false,
      }),
    );
    await run('catalog:suggest', ['I need to run asynchronous tasks']);
    const markdown = String(log.mock.lastCall?.[0]);
    expect(markdown).toContain('(await createTask(...)).save(...)');
    expect(markdown).not.toContain('createTask.save');
    expect(
      packageInstall('@happyvertical/tasks', 'malformed;cmd'),
    ).toBeUndefined();
  });

  it('rejects malformed options before reading project or release data', async () => {
    await expect(run('onboard', [], { format: 'text' })).rejects.toThrow(
      '--format',
    );
    await expect(run('catalog:browse', [], { limit: 999 })).rejects.toThrow(
      '--limit',
    );
    await expect(
      run('catalog:browse', [], { category: 'wrong' }),
    ).rejects.toThrow('--category');
    await expect(run('catalog:browse', [], { layer: 'wrong' })).rejects.toThrow(
      '--layer',
    );
    await expect(run('catalog:search')).rejects.toThrow('Enter a query');
    expect(mocks.index).not.toHaveBeenCalled();
  });
});
