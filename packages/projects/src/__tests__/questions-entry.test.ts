/**
 * The questions-only entry, proven against the built package in clean Node
 * processes (the Vitest harness registers the whole package, so nothing here
 * can be asserted in-process). Needs `pnpm build`.
 */
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error build script without type declarations
import { questionsManifest } from '../../scripts/questions-manifest.mjs';

const packageDir = fileURLToPath(new URL('../../', import.meta.url));
const repoRoot = join(packageDir, '../../');
const read = (path: string) =>
  JSON.parse(readFileSync(join(packageDir, path), 'utf8'));
const TABLES = [
  'project_decisions',
  'project_governance_events',
  'project_question_effects',
  'project_questions',
  'project_waiting_items',
];

function node(code: string, cwd: string): string {
  const env = { ...process.env };
  delete env.VITEST;
  delete env.__SMRT_VITEST_SETUP_OPTIONS__;
  return execFileSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', code],
    { cwd, env, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
  );
}

const result = (output: string) =>
  JSON.parse(output.split('RESULT ').at(-1) as string);

const CLAIMS_DEPENDENCIES = [
  '@happyvertical/smrt-profiles',
  '@happyvertical/smrt-users',
];

describe('questions-only entry', () => {
  const roots: string[] = [];
  const consumer = (packages: string[], link = { projects: true }) => {
    const root = mkdtempSync(join(tmpdir(), 'smrt-questions-'));
    roots.push(root);
    mkdirSync(join(root, 'node_modules/@happyvertical'), { recursive: true });
    if (link.projects)
      symlinkSync(
        packageDir,
        join(root, 'node_modules/@happyvertical/smrt-projects'),
      );
    // An app depends on core too; the generated register imports it.
    symlinkSync(
      join(repoRoot, 'packages/core'),
      join(root, 'node_modules/@happyvertical/smrt-core'),
    );
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    writeFileSync(
      join(root, 'smrt.config.js'),
      `export default ${JSON.stringify({
        consumer: { packages },
        packages: {
          cli: { database: { type: 'sqlite', url: join(root, 'app.db') } },
        },
      })};`,
    );
    return root;
  };
  let selected: string;

  beforeAll(() => {
    selected = consumer(['@happyvertical/smrt-projects/questions']);
  });

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  const core = JSON.stringify(join(repoRoot, 'packages/core/dist/index.js'));
  const discovery = JSON.stringify(
    join(repoRoot, 'packages/cli/src/discovery/manifest-discovery.ts'),
  );
  const tables = `Object.values(ObjectRegistry.getAllSchemasAsDefinitions()).map((s) => s.tableName).sort()`;

  it('keeps the subset shape stable and emits the installed package version', () => {
    const shape = read('src/manifest/questions.manifest.json');
    const full = read('dist/manifest.json');
    expect(full.smrtDependencies).toEqual(
      expect.arrayContaining(CLAIMS_DEPENDENCIES),
    );
    for (const dependency of CLAIMS_DEPENDENCIES)
      expect(shape.smrtDependencies).not.toContain(dependency);
    expect(shape).toEqual(questionsManifest(full));
    expect(shape).not.toHaveProperty('packageVersion');
    expect(read('dist/questions.manifest.json')).toEqual({
      ...shape,
      packageVersion: read('package.json').version,
    });
  });

  it('registers only the question tables when imported', () => {
    const output = node(
      `
      const { ObjectRegistry } = await import(${core});
      let questionsManifest;
      const registeredPackages = new Set();
      const register = ObjectRegistry.registerPackageManifest;
      ObjectRegistry.registerPackageManifest = (manifest) => {
        if (typeof manifest.packageName === 'string') registeredPackages.add(manifest.packageName);
        if (manifest.packageName === '@happyvertical/smrt-projects') {
          questionsManifest = manifest;
        }
        return register.call(ObjectRegistry, manifest);
      };
      await import('./dist/questions.js');
      console.log('RESULT ' + JSON.stringify({
        tables: ${tables},
        questionsManifest,
        registeredPackages: [...registeredPackages],
      }));
    `,
      packageDir,
    );
    // Tenancy brings its own framework (`_smrt_`) table.
    const registration = result(output);
    expect(registration.questionsManifest).toEqual(
      read('dist/questions.manifest.json'),
    );
    for (const dependency of CLAIMS_DEPENDENCIES)
      expect(registration.registeredPackages).not.toContain(dependency);
    expect(
      registration.tables.filter((name: string) => !name.startsWith('_smrt_')),
    ).toEqual(TABLES);
  });

  it('discovers every table only when the whole package is selected', () => {
    const discover = (root: string) =>
      result(
        node(
          `
        const { ObjectRegistry } = await import(${core});
        const { autoDiscoverAndLoad } = await import(${discovery});
        await autoDiscoverAndLoad(${JSON.stringify(root)});
        console.log('RESULT ' + JSON.stringify(${tables}));
      `,
          packageDir,
        ),
      ) as string[];
    expect(discover(selected)).toEqual(TABLES);
    expect(
      discover(consumer(['@happyvertical/smrt-projects'])).length,
    ).toBeGreaterThan(TABLES.length);
    expect(() =>
      discover(consumer(['@happyvertical/smrt-projects/nope'])),
    ).toThrow(/No manifest for/);
  });

  it('boots and migrates the aggregate without exposing its repository discussion superclass', () => {
    const model = '@happyvertical/smrt-projects:RepositoryDiscussion';
    for (const manifestFile of [
      'src/manifest/manifest.json',
      'dist/manifest.json',
    ]) {
      const { objects } = read(manifestFile);
      expect(objects[model].decoratorConfig).toMatchObject({
        abstract: true,
        visibility: 'internal',
        api: false,
        cli: false,
        mcp: false,
      });
      expect(objects[model]).not.toHaveProperty('schema');
      for (const concrete of ['WorkItem', 'PullRequest']) {
        expect(
          objects[`@happyvertical/smrt-projects:${concrete}`].schema.columns,
        ).toHaveProperty('repository_id');
      }
    }
    const root = consumer(['@happyvertical/smrt-projects']);
    const outcome = result(
      node(
        `
      const { ObjectRegistry, APIGenerator, MCPGenerator } = await import(${core});
      const { CLIGenerator } = await import(${JSON.stringify(join(repoRoot, 'packages/cli/src/cli-generator.ts'))});
      const { autoDiscoverAndLoad } = await import(${discovery});
      const { migrateSmrtSchemas } = await import(${JSON.stringify(join(repoRoot, 'packages/core/dist/migrations.js'))});
      const { getDatabase } = await import('@happyvertical/sql');
      const { enableTenancy, withTenant } = await import('@happyvertical/smrt-tenancy');
      const { WorkItemCollection, PullRequestCollection, RepositoryDiscussion } = await import('./dist/index.js');
      process.chdir(${JSON.stringify(root)});
      await autoDiscoverAndLoad(${JSON.stringify(root)});
      const db = await getDatabase({ type: 'sqlite', url: ':memory:' });
      try {
        await migrateSmrtSchemas({
          db, engineHint: 'sqlite', packageName: '@test/projects-consumer',
          tables: ['repository_discussions', 'work_items', 'pull_requests'],
        });
        enableTenancy();
        const titles = await withTenant({ tenantId: '11111111-1111-4111-8111-111111111111' }, async () => {
          const items = await WorkItemCollection.create({ db });
          const prs = await PullRequestCollection.create({ db });
          const issue = await items.create({ title: 'Work item', body: 'Work item body' });
          const pr = await prs.create({ title: 'Pull request', body: 'Pull request body' });
          return [(await items.get({ id: issue.id })).body, (await prs.get({ id: pr.id })).body];
        });
        const { rows } = await db.query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('repository_discussions', 'work_items', 'pull_requests') ORDER BY name",
        );
        const fetch = new APIGenerator({}, { db }).generateHandler();
        const rest = await fetch(new Request('http://localhost/api/v1/repositorydiscussions'));
        const mcp = (await new MCPGenerator().generateTools()).map((tool) => tool.name);
        const cli = new CLIGenerator();
        let commands = [];
        cli.showHelp = async (all) => { commands = all.map((command) => command.name); };
        await cli.executeCommand({ args: [], options: {} }, []);
        console.log('RESULT ' + JSON.stringify({
          constructor: ObjectRegistry.getClass(${JSON.stringify(model)}).constructor === RepositoryDiscussion,
          tables: rows.map((row) => row.name), titles, rest: rest.status,
          mcp: mcp.filter((name) => /repositorydiscussion|workitem_list|pullrequest_list/.test(name)),
          cli: commands.filter((name) => /repositorydiscussion|workitem:list|pullrequest:list/i.test(name)),
        }));
      } finally {
        await db.close?.();
      }
      `,
        packageDir,
      ),
    );
    expect(outcome).toMatchObject({
      constructor: true,
      tables: ['pull_requests', 'work_items'],
      titles: ['Work item body', 'Pull request body'],
      rest: 404,
    });
    expect(outcome.mcp.sort()).toEqual(['pullrequest_list', 'workitem_list']);
    expect(
      outcome.cli.map((name: string) => name.toLowerCase()).sort(),
    ).toEqual(['pullrequest:list', 'workitem:list']);
  });

  it('adds only its tables and columns to a populated PostgreSQL (PGlite)', () => {
    const output = node(
      `
      const { ObjectRegistry } = await import(${core});
      const { autoDiscoverAndLoad } = await import(${discovery});
      const { migrateSmrtSchemas } = await import(${JSON.stringify(join(repoRoot, 'packages/core/dist/migrations.js'))});
      const { getDatabase } = await import('@happyvertical/sql');
      const { withTenant } = await import('@happyvertical/smrt-tenancy');
      // Schema planning reads the build in the working directory.
      process.chdir(${JSON.stringify(selected)});
      await autoDiscoverAndLoad(${JSON.stringify(selected)});
      const db = await getDatabase({ type: 'pglite', url: ':memory:' });
      const rows = async (sql) => (await db.query(sql)).rows;
      const names = async () => (await rows(
        "SELECT table_name AS n FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
      )).map((r) => r.n).filter((n) => !n.startsWith('_smrt'));
      const migrate = () => migrateSmrtSchemas({ db, engineHint: 'postgres' });

      // A database of the previous release, plus host tables that share names
      // with models this entry must leave alone.
      await migrate();
      await db.query('ALTER TABLE project_questions DROP COLUMN answer_media');
      await db.query('DROP TABLE project_question_effects');
      await db.query('DROP TABLE project_waiting_items');
      await db.query('CREATE TABLE projects (legacy TEXT)');
      await db.query("INSERT INTO projects VALUES ('keep')");
      await db.query('CREATE TABLE issues (legacy TEXT)');
      await db.query("INSERT INTO issues VALUES ('keep')");
      const tenant = '11111111-1111-4111-8111-111111111111';
      const old = '22222222-2222-4222-8222-222222222222';
      await db.query(
        "INSERT INTO project_questions (id, slug, tenant_id, meta_type, meta_id, role, prompt, answer, status, owner_type, owner_id, visibility, context_references, revision) VALUES ('" +
          old + "', 'old', '" + tenant + "', '@acme/app:Thing', 'thing', 'question', 'Old?', '', 'open', '', '', 'internal', '[]', 1)",
      );
      const before = await names();
      // Migration ids are second-resolution timestamps.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await migrate();
      const after = await names();

      const { ProjectQuestionsService } = await import(${JSON.stringify(join(packageDir, 'dist/questions.js'))});
      const service = await ProjectQuestionsService.create({ db }, { authorize: () => true });
      const context = { tenantId: tenant, actor: { type: 'user', id: 'u' } };
      const kept = await service.get(context, old);
      await service.answer(context, { questionId: old, expectedRevision: 1, answer: 'Yes' });
      console.log('RESULT ' + JSON.stringify({
        before,
        after,
        kept: kept.prompt,
        legacy: [...await rows('SELECT * FROM projects'), ...await rows('SELECT * FROM issues')],
        counts: await service.count(context),
        registered: ${tables},
      }));
      await db.close?.();
    `,
      packageDir,
    );
    const outcome = result(output);
    expect(outcome.before).toEqual([
      'issues',
      'project_decisions',
      'project_governance_events',
      'project_questions',
      'projects',
    ]);
    expect(outcome.after).toEqual([...TABLES, 'issues', 'projects'].sort());
    expect(outcome.kept).toBe('Old?');
    expect(outcome.legacy).toEqual([{ legacy: 'keep' }, { legacy: 'keep' }]);
    expect(outcome.counts).toEqual({ questions: 0, waiting: 0 });
    expect(
      outcome.registered.filter((name: string) => !name.startsWith('_smrt_')),
    ).toEqual(TABLES);
  });

  it('adds exactly these tables to what `smrt db:migrate` already creates', () => {
    const spec = '@happyvertical/smrt-projects/questions';
    // The app's build (consumer plugin), then the real CLI. The CLI itself
    // brings framework tables, so compare with an app consuming nothing.
    const migrate = (root: string, packages: string[]) => {
      const database = JSON.stringify(join(root, 'app.db'));
      const query = (statements: string) =>
        node(
          `
          const { getDatabase } = await import('@happyvertical/sql');
          const db = await getDatabase({ type: 'sqlite', url: ${database} });
          ${statements}
          await db.close?.();
        `,
          packageDir,
        );
      // A host table sharing its name with a model of the whole package.
      query(`
        await db.query('CREATE TABLE issues (legacy TEXT)');
        await db.query("INSERT INTO issues VALUES ('keep')");
      `);
      node(
        `
        const { smrtConsumer } = await import(${JSON.stringify(join(repoRoot, 'packages/core/dist/consumer-plugin.js'))});
        const plugin = smrtConsumer({
          packages: ${JSON.stringify(packages)},
          disableScanning: true,
          projectRoot: ${JSON.stringify(root)},
          generateTypes: false,
        });
        const hook = plugin.buildStart;
        await (typeof hook === 'function' ? hook : hook.handler).call({});
      `,
        packageDir,
      );
      if (packages.includes(spec)) {
        expect(
          readFileSync(join(root, '.smrt/register.js'), 'utf8'),
        ).not.toMatch(/from ['"]@happyvertical\/smrt-projects['"]/);
      }
      execFileSync(
        process.execPath,
        [join(repoRoot, 'packages/cli/dist/index.js'), 'db:migrate'],
        { cwd: root, encoding: 'utf8', stdio: 'pipe' },
      );
      return result(
        query(`
        const names = (await db.query("SELECT name FROM sqlite_master WHERE type = 'table'")).rows.map((r) => r.name);
        console.log('RESULT ' + JSON.stringify({ names, legacy: (await db.query('SELECT * FROM issues')).rows }));
      `),
      ) as { names: string[]; legacy: unknown[] };
    };
    const coreOnly = ['@happyvertical/smrt-core'];
    const baseline = migrate(consumer(coreOnly, { projects: false }), coreOnly);
    const outcome = migrate(consumer([spec]), [spec]);
    expect(
      outcome.names.filter((name) => !baseline.names.includes(name)).sort(),
    ).toEqual(TABLES);
    expect(outcome.legacy).toEqual([{ legacy: 'keep' }]);
  });
});
