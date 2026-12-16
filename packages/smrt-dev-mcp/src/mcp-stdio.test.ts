import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(__dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..');
const tsxBin = join(repoRoot, 'node_modules', '.bin', 'tsx');

let activeClient: Client | undefined;
let activeTransport: StdioClientTransport | undefined;
let fixtureRoot: string;
let installedRoot: string;

async function writeFixturePackage(options: {
  directory: string;
  name: string;
  className: string;
  collection: string;
}) {
  const directory = join(fixtureRoot, 'packages', options.directory);
  await mkdir(join(directory, 'src', 'manifest'), { recursive: true });
  await mkdir(join(directory, 'src', 'models'), { recursive: true });
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({
      name: options.name,
      version: '1.0.0',
      type: 'module',
      private: true,
    }),
  );
  await writeFile(
    join(directory, 'AGENTS.md'),
    `# ${options.className}\n\nFixture package guidance.\n`,
  );
  await writeFile(join(directory, 'CLAUDE.md'), '@AGENTS.md\n');
  await writeFile(
    join(directory, 'src', 'models', `${options.className}.ts`),
    `export class ${options.className} {}\n`,
  );
  await writeFile(
    join(directory, 'src', 'manifest', 'manifest.json'),
    JSON.stringify({
      version: '1',
      packageName: options.name,
      objects: {
        [`${options.name}:${options.className}`]: {
          className: options.className,
          qualifiedName: `${options.name}:${options.className}`,
          extends: 'SmrtObject',
          collection: options.collection,
          fields: {
            title: { type: 'text', required: true },
          },
        },
      },
    }),
  );
}

async function createFixtureWorkspace() {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'smrt-dev-mcp-stdio-'));
  await writeFile(
    join(fixtureRoot, 'package.json'),
    JSON.stringify({
      name: 'mcp-stdio-fixture',
      private: true,
      dependencies: { '@happyvertical/smrt-jobs': '1.0.0' },
    }),
  );
  await writeFile(
    join(fixtureRoot, 'pnpm-workspace.yaml'),
    "packages:\n  - 'packages/*'\n",
  );
  await writeFixturePackage({
    directory: 'content',
    name: '@happyvertical/smrt-content',
    className: 'Article',
    collection: 'articles',
  });
  await writeFixturePackage({
    directory: 'profiles',
    name: '@happyvertical/smrt-profiles',
    className: 'Profile',
    collection: 'profiles',
  });

  installedRoot = await mkdtemp(join(tmpdir(), 'smrt-dev-mcp-installed-'));
  const installedPackage = join(installedRoot, 'smrt-jobs');
  await mkdir(join(installedPackage, 'dist'), { recursive: true });
  await mkdir(join(fixtureRoot, 'node_modules', '@happyvertical'), {
    recursive: true,
  });
  await writeFile(
    join(installedPackage, 'package.json'),
    JSON.stringify({
      name: '@happyvertical/smrt-jobs',
      version: '1.0.0',
      files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
      exports: {
        './smrt-knowledge.json': './dist/smrt-knowledge.json',
      },
    }),
  );
  await writeFile(join(installedPackage, 'AGENTS.md'), '# Jobs\n');
  await writeFile(join(installedPackage, 'CLAUDE.md'), '@AGENTS.md\n');
  await writeFile(
    join(installedPackage, 'dist', 'smrt-knowledge.json'),
    JSON.stringify({
      schemaVersion: 1,
      sensitiveFieldsExcluded: true,
      generatedAt: new Date().toISOString(),
      packageName: '@happyvertical/smrt-jobs',
      packageVersion: '1.0.0',
      sourceHashes: {},
      exports: ['./smrt-knowledge.json'],
      dependencies: {},
      smrtDependencies: [],
      sdkDependencies: [],
      tags: [],
      risks: [],
      objects: [],
      surfaces: [],
      prompts: [],
      relationshipsV2: {
        foreignKeyFields: 0,
        crossPackageRefFields: 0,
        junctionCollections: 0,
        hierarchicalObjects: 0,
        polymorphicAssociations: 0,
        uuidColumns: 0,
      },
    }),
  );
  await symlink(
    installedPackage,
    join(fixtureRoot, 'node_modules', '@happyvertical', 'smrt-jobs'),
  );
}

async function createMcpClient() {
  expect(existsSync(tsxBin)).toBe(true);

  const transport = new StdioClientTransport({
    env: {
      ...testHomeEnvironment(),
      SMRT_SDK_CATALOG_PATH: join(
        packageRoot,
        'src',
        'knowledge',
        'fixtures',
        'sdk-capability-catalog-v1.fixture.json',
      ),
    },
    command: tsxBin,
    args: [join(packageRoot, 'src', 'index.ts')],
    cwd: fixtureRoot,
    // Keep the child stream drained and preserve fatal diagnostics in CI.
    stderr: 'inherit',
  });
  const client = new Client(
    { name: 'smrt-dev-mcp-smoke-test', version: '1.0.0' },
    {
      capabilities: {},
      versionNegotiation: { mode: { pin: '2026-07-28' } },
    },
  );

  activeClient = client;
  activeTransport = transport;
  await client.connect(transport);
  return client;
}

function textContent(result: Awaited<ReturnType<Client['callTool']>>): string {
  if (!('content' in result)) return JSON.stringify(result.toolResult);
  const first = result.content[0];
  if (first?.type !== 'text') {
    throw new Error('Expected text MCP response');
  }
  return first.text;
}

beforeEach(async () => {
  await createFixtureWorkspace();
});

afterEach(async () => {
  await activeClient?.close();
  await activeTransport?.close();
  activeClient = undefined;
  activeTransport = undefined;
  await rm(fixtureRoot, { recursive: true, force: true });
  await rm(installedRoot, { recursive: true, force: true });
});

describe('smrt-dev-mcp stdio server', () => {
  // This smoke validates the real stdio process boundary against a controlled
  // workspace. Whole-monorepo discovery belongs in the knowledge integration
  // suites; repeating it for every protocol call made this process test depend
  // on runner memory, checkout artifacts, and repository size.
  it('discovers the XLSX binding through the offline build-context tool', async () => {
    const client = await createMcpClient();
    const result = await client.callTool({
      name: 'build-context',
      arguments: { task: 'architecture', idea: 'Can we read xlsx?' },
    });
    const context = JSON.parse(textContent(result));
    expect(context.capabilityDiscovery.matches[0]).toMatchObject({
      capability: {
        binding: {
          importPath: '@happyvertical/spreadsheets',
          symbol: 'getSpreadsheets',
          member: 'read',
        },
      },
      local: { status: 'missing' },
      exposure: 'unknown',
    });
    expect(context.promptBundle.contextMarkdown).toContain(
      '(await getSpreadsheets(...)).read(...)',
    );
    for (const [idea, verifiedAbsenceCount] of [
      ['Can the SDK read legacy XLS?', 0],
      ['Does @happyvertical/spreadsheets read legacy XLS?', 1],
    ] as const) {
      const legacy = await client.callTool({
        name: 'build-context',
        arguments: { task: 'architecture', idea },
      });
      const legacyContext = JSON.parse(textContent(legacy));
      expect(legacyContext.capabilityDiscovery.matches).toEqual([]);
      expect(legacyContext.capabilityDiscovery.verifiedAbsences).toHaveLength(
        verifiedAbsenceCount,
      );
      expect(legacyContext.intentMatches).toEqual([]);
      expect(legacyContext.promptBundle.contextMarkdown).not.toContain(
        'runImport',
      );
    }
  });

  it('lists and calls knowledge tools over MCP stdio', {
    timeout: 60_000,
  }, async () => {
    const client = await createMcpClient();

    const listResult = await client.listTools();
    const toolNames = listResult.tools.map((tool) => tool.name);

    expect(toolNames).toEqual(
      expect.arrayContaining([
        'reflect-knowledge',
        'reflect-domain-knowledge',
        'check-knowledge-freshness',
        'build-package-specialist-context',
        'build-context',
        'smrt-review',
        'smrt-architecture',
        'review-smrt-project',
        'list-agent-skills',
        'get-agent-skill',
      ]),
    );

    const reflectResult = await client.callTool({
      name: 'reflect-knowledge',
      arguments: { rootDir: fixtureRoot },
    });
    const reflect = JSON.parse(textContent(reflectResult));
    expect(reflect.smrtPackageCount).toBeGreaterThan(0);
    expect(reflect.sdkCatalog).toMatchObject({
      status: 'available',
      packageCount: 34,
      coverage: { inventory: 'complete', intents: 'partial' },
    });
    expect(reflect.freshness.ok).toBe(true);
    expect(reflectResult).toMatchObject({
      structuredContent: {
        ok: true,
        coverage: expect.any(Object),
        diagnostics: expect.any(Array),
        data: expect.objectContaining({ smrtPackageCount: expect.any(Number) }),
      },
    });

    const domainReflectResult = await client.callTool({
      name: 'reflect-domain-knowledge',
      arguments: { rootDir: fixtureRoot },
    });
    const domainReflect = JSON.parse(textContent(domainReflectResult));
    expect(domainReflect.domainKnowledgePackageCount).toBeGreaterThanOrEqual(0);

    const reviewResult = await client.callTool({
      name: 'build-context',
      arguments: {
        task: 'review',
        rootDir: fixtureRoot,
        changedFiles: ['packages/content/src/models/Article.ts'],
      },
    });
    const review = JSON.parse(textContent(reviewResult));
    expect(
      review.selectedPackages.map((pkg: { name: string }) => pkg.name),
    ).toContain('@happyvertical/smrt-content');
    expect(review.promptBundle.contextMarkdown).toContain('SMRT code review');

    // #2143: the default MCP response is the budgeted summary — authored prose
    // and full domain manifests are referenced by path, not inlined.
    expect(review.detail).toBe('summary');
    const summaryPackage = review.selectedPackages.find(
      (pkg: { name: string }) => pkg.name === '@happyvertical/smrt-content',
    );
    expect(summaryPackage.agentDoc).toBeUndefined();
    expect(summaryPackage.domainKnowledge).toBeUndefined();
    expect(summaryPackage.objectCount).toBeGreaterThan(0);
    expect(summaryPackage.docs).toEqual(
      expect.arrayContaining(['packages/content/AGENTS.md']),
    );

    const fullReviewResult = await client.callTool({
      name: 'build-context',
      arguments: {
        task: 'review',
        rootDir: fixtureRoot,
        changedFiles: ['packages/content/src/models/Article.ts'],
        detail: 'full',
      },
    });
    const fullReview = JSON.parse(textContent(fullReviewResult));
    const fullPackage = fullReview.selectedPackages.find(
      (pkg: { name: string }) => pkg.name === '@happyvertical/smrt-content',
    );
    expect(fullPackage.agentDoc).toBeUndefined();
    expect(fullPackage.domainKnowledge).toBeUndefined();
    expect(fullReview.detail).toBe('full');
    const completeReviewResult = await client.callTool({
      name: 'build-context',
      arguments: {
        task: 'review',
        rootDir: fixtureRoot,
        changedFiles: ['packages/content/src/models/Article.ts'],
        detail: 'complete',
      },
    });
    const completeReview = JSON.parse(textContent(completeReviewResult));
    expect(
      completeReview.selectedPackages.find(
        (pkg: { name: string }) => pkg.name === '@happyvertical/smrt-content',
      ).agentDoc,
    ).toBeTruthy();
    expect(textContent(completeReviewResult).length).toBeGreaterThan(
      textContent(reviewResult).length,
    );

    const domainReviewResult = await client.callTool({
      name: 'build-context',
      arguments: {
        task: 'review',
        rootDir: fixtureRoot,
        changedFiles: ['packages/content/src/models/Article.ts'],
        scope: 'package',
        package: 'content',
      },
    });
    const domainReview = JSON.parse(textContent(domainReviewResult));
    expect(
      domainReview.selectedPackages.map((pkg: { name: string }) => pkg.name),
    ).toContain('@happyvertical/smrt-content');

    const architectureResult = await client.callTool({
      name: 'build-context',
      arguments: {
        task: 'architecture',
        rootDir: fixtureRoot,
        idea: 'Publishing workflow with profiles and scheduled social posts',
      },
    });
    const architecture = JSON.parse(textContent(architectureResult));
    expect(
      architecture.selectedPackages.map((pkg: { name: string }) => pkg.name),
    ).toEqual(expect.arrayContaining(['@happyvertical/smrt-profiles']));
    expect(architecture.promptBundle.contextMarkdown).toContain(
      'SMRT architecture planning',
    );

    const domainArchitectureResult = await client.callTool({
      name: 'build-context',
      arguments: {
        task: 'architecture',
        rootDir: fixtureRoot,
        idea: 'Publishing workflow with profiles and scheduled social posts',
        scope: 'package',
        package: 'profiles',
      },
    });
    const domainArchitecture = JSON.parse(
      textContent(domainArchitectureResult),
    );
    expect(
      domainArchitecture.selectedPackages.map(
        (pkg: { name: string }) => pkg.name,
      ),
    ).toContain('@happyvertical/smrt-profiles');

    const specialistResult = await client.callTool({
      name: 'build-package-specialist-context',
      arguments: {
        rootDir: repoRoot,
        package: 'content',
      },
    });
    const specialist = JSON.parse(textContent(specialistResult));
    expect(specialist.promptBundle.contextMarkdown).toContain(
      'Baseline root: .',
    );
    expect(specialist.promptBundle.contextMarkdown).not.toContain(repoRoot);

    const skillsResult = await client.callTool({
      name: 'list-agent-skills',
      arguments: {},
    });
    const skills = JSON.parse(textContent(skillsResult));
    expect(
      skills.skills.map((skill: { name: string }) => skill.name),
    ).toContain('smrt-code-review');

    const skillResult = await client.callTool({
      name: 'get-agent-skill',
      arguments: { name: 'smrt-code-review' },
    });
    const skill = JSON.parse(textContent(skillResult));
    expect(skill.skillMarkdown).toContain('name: smrt-code-review');
    expect(skill.skillMarkdown).toContain('Call MCP tool `build-context`');
    expect(skill.referenceFiles[0].content).toContain('SMRT Review Output');

    const promptsResult = await client.listPrompts();
    expect(promptsResult.prompts.map((prompt) => prompt.name)).toEqual(
      expect.arrayContaining([
        'smrt-code-review',
        'domain-code-review',
        'domain-architecture',
      ]),
    );
    expect(
      promptsResult.prompts
        .find((prompt) => prompt.name === 'domain-code-review')
        ?.arguments?.map((argument) => argument.name),
    ).toContain('changedFiles');
    const promptResult = await client.getPrompt({ name: 'smrt-code-review' });
    expect(promptResult.messages[0]?.content.type).toBe('text');
    expect(
      promptResult.messages[0]?.content.type === 'text'
        ? promptResult.messages[0].content.text
        : '',
    ).toContain('name: smrt-code-review');

    const domainPromptResult = await client.getPrompt({
      name: 'domain-code-review',
      arguments: {
        rootDir: fixtureRoot,
        changedFiles: 'packages/content/src/models/Article.ts',
        scope: 'package',
        package: 'content',
      },
    });
    expect(
      domainPromptResult.messages[0]?.content.type === 'text'
        ? domainPromptResult.messages[0].content.text
        : '',
    ).toContain('SMRT code review');

    const architecturePromptResult = await client.getPrompt({
      name: 'domain-architecture',
      arguments: {
        rootDir: fixtureRoot,
        idea: 'Publishing workflow with profiles and scheduled social posts',
        scope: 'package',
        package: 'profiles',
      },
    });
    expect(
      architecturePromptResult.messages[0]?.content.type === 'text'
        ? architecturePromptResult.messages[0].content.text
        : '',
    ).toContain('SMRT architecture planning');

    const resourcesResult = await client.listResources();
    const resourceUris = resourcesResult.resources.map(
      (resource) => resource.uri,
    );
    expect(resourceUris).toEqual(
      expect.arrayContaining([
        'smrt-dev-mcp://agent-skills/smrt-code-review',
        'smrt://knowledge/project',
        'smrt://workbench/project',
      ]),
    );
    const resourceResult = await client.readResource({
      uri: 'smrt-dev-mcp://agent-skills/smrt-code-review',
    });
    const resourceContent = resourceResult.contents[0];
    expect(
      resourceContent && 'text' in resourceContent ? resourceContent.text : '',
    ).toContain('name: smrt-code-review');

    const projectKnowledgeResult = await client.readResource({
      uri: 'smrt://knowledge/project',
    });
    const projectKnowledgeContent = projectKnowledgeResult.contents[0];
    const projectKnowledge = JSON.parse(
      projectKnowledgeContent && 'text' in projectKnowledgeContent
        ? projectKnowledgeContent.text
        : '{}',
    );
    expect(projectKnowledge.rootDir).toBe('.');
    expect(projectKnowledge.packages[0]).not.toHaveProperty('directory');
    // Installed dependencies are the packages whose paths are absolute and
    // outside the root, so this list is the one that leaks host paths if it is
    // carried over by a spread instead of rebuilt from sanitized entries
    // (#2275).
    expect(Array.isArray(projectKnowledge.installedPackages)).toBe(true);
    expect(projectKnowledge.installedPackages).toHaveLength(1);
    for (const pkg of projectKnowledge.installedPackages) {
      expect(pkg).not.toHaveProperty('directory');
    }
    expect(JSON.stringify(projectKnowledge)).not.toContain(tmpdir());

    const packageUri = resourceUris.find((uri) =>
      uri.startsWith('smrt://knowledge/package/'),
    );
    if (!packageUri) {
      throw new Error('Expected package knowledge resource URI');
    }
    const packageKnowledgeResult = await client.readResource({
      uri: packageUri,
    });
    const packageKnowledgeContent = packageKnowledgeResult.contents[0];
    const packageKnowledge = JSON.parse(
      packageKnowledgeContent && 'text' in packageKnowledgeContent
        ? packageKnowledgeContent.text
        : '{}',
    );
    expect(packageKnowledge).not.toHaveProperty('directory');

    const specialistUri = resourceUris.find(
      (uri) =>
        uri.startsWith('smrt://workbench/package/') &&
        uri.endsWith('/specialist') &&
        uri.includes(encodeURIComponent('@happyvertical/smrt-content')),
    );
    if (!specialistUri) {
      throw new Error('Expected content specialist resource URI');
    }
    const specialistResourceResult = await client.readResource({
      uri: specialistUri,
    });
    const specialistResourceContent = specialistResourceResult.contents[0];
    const specialistResourceText =
      specialistResourceContent && 'text' in specialistResourceContent
        ? specialistResourceContent.text
        : '';
    expect(specialistResourceText).not.toContain(repoRoot);
    expect(
      JSON.parse(specialistResourceText).promptBundle.contextMarkdown,
    ).toContain('Baseline root: .');

    await expect(
      client.readResource({
        uri: 'smrt://knowledge/package/not-a-package',
      }),
    ).rejects.toThrow(/Unknown knowledge package/);
  });
});
