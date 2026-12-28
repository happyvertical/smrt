import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

/**
 * `./core` must run in plain Node: packaged by svelte-package and bundled by
 * `scripts/bundle-core.ts` (as `pnpm build` does) and imported by a bare
 * `node` process, with no Vite and no Svelte compiler. `smrt kitchen` imports
 * it from an extracted tarball without installing dependencies (#4238), so
 * `node_modules` is linked beside the output only while bundling and removed
 * before anything is imported.
 */
const root = resolve(import.meta.dirname, '..');
let unpacked = '';
let out = '';

beforeAll(() => {
  unpacked = mkdtempSync(join(tmpdir(), 'planner-core-'));
  out = join(unpacked, 'dist');
  copyFileSync(join(root, 'package.json'), join(unpacked, 'package.json'));
  execFileSync(
    'pnpm',
    [
      'exec',
      'svelte-package',
      '-i',
      'src/lib',
      '-o',
      out,
      '--tsconfig',
      'tsconfig.package.json',
    ],
    { cwd: root, stdio: 'pipe' },
  );
  // After packaging, which clears the directory.
  const linked = join(out, 'node_modules');
  symlinkSync(join(root, 'node_modules'), linked, 'dir');
  execFileSync(process.execPath, ['scripts/bundle-core.ts', out], {
    cwd: root,
    stdio: 'pipe',
  });
  rmSync(linked);
}, 180_000);

afterAll(() => rmSync(unpacked, { recursive: true, force: true }));

it('maps ./core and ./app in the package exports', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  expect(pkg.exports['./core'].default).toBe('./dist/core/index.js');
  expect(pkg.exports['./app'].default).toBe('./dist/core/app.js');
  expect(pkg.exports['./app/*']).toBe('./app/*');
  expect(pkg.files).toEqual(expect.arrayContaining(['dist', 'app']));
});

it('bundles ./core into one module that imports no installed package (#4238)', async () => {
  const { moduleImports } = (await import(
    pathToFileURL(resolve(root, '../../scripts/verify-packed-planner.mjs')).href
  )) as { moduleImports: (source: string) => string[] };
  const imports = moduleImports(
    readFileSync(join(out, 'core', 'index.js'), 'utf8'),
  );
  expect(imports.filter((specifier) => !specifier.startsWith('node:'))).toEqual(
    [],
  );
  expect(existsSync(join(out, 'node_modules'))).toBe(false);
});

it('imports and runs under plain Node', () => {
  const entry = pathToFileURL(join(out, 'core', 'index.js')).href;
  const script = `
    const core = await import(${JSON.stringify(entry)});
    const snapshot = {
      version: 1, revision: 1, app: { name: 'my-app', cookbook: null },
      recipes: [], features: [], unavailable: [],
      settings: { currency: 'USD', taxRate: 0, paymentTerms: '' },
      theme: { text: 'smrt', preset: null, primary: null, colorScheme: 'system' },
      sections: [], focus: { tab: null, section: null }, policies: 0, undo: [],
    };
    const prompt = core.buildHostPrompt({ message: 'I run a bakery', snapshot });
    const parsed = core.parseHostReply('{"reply":"ok","add":["commerce.invoicing"]}');
    console.log(JSON.stringify({
      tools: core.commandTools.length,
      schemas: Object.keys(core.commandSchemas).length,
      recipes: core.recipes.length,
      cookbooks: core.libraryCookbooks.length,
      system: prompt.system.includes('You help assemble a small business app'),
      last: prompt.messages.at(-1),
      add: parsed.reply.add,
      schema: core.replySchema.type,
    }));
  `;
  const stdout = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', script],
    { cwd: out, encoding: 'utf8' },
  );
  const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}');
  expect(result.tools).toBe(21);
  expect(result.schemas).toBe(21);
  expect(result.recipes).toBeGreaterThan(10);
  expect(result.cookbooks).toBeGreaterThan(0);
  expect(result.system).toBe(true);
  expect(result.last).toEqual({ role: 'user', content: 'I run a bakery' });
  expect(result.add).toEqual(['commerce.invoicing']);
  expect(result.schema).toBe('object');
});

it('runs the headless planner under plain Node', () => {
  const entry = pathToFileURL(join(out, 'core', 'index.js')).href;
  const script = `
    const core = await import(${JSON.stringify(entry)});
    const a = core.createHeadlessPlanner();
    const b = core.createHeadlessPlanner();
    const added = a.run({ name: 'add_cookbook', input: { id: 'bakery' } });
    const bad = a.run({ name: 'add_recipes', input: { ids: ['nope'] } });
    const tax = a.run({ name: 'set_settings', input: { taxRate: 13 } });
    const undone = a.undo();
    const exported = a.run({ name: 'export_cookbook', input: {} });
    console.log(JSON.stringify({
      added: added.ok && added.receipt.changed,
      bad: bad.ok ? 'ok' : bad.error.code,
      tax: tax.ok && tax.snapshot.settings.taxRate,
      undone: undone.ok && undone.snapshot.settings.taxRate,
      recipes: a.snapshot().recipes.length,
      other: b.snapshot().recipes.length,
      doc: a.cookbook().recipes.length,
      file: exported.ok && exported.data.fileName,
      same: exported.ok && exported.data.text === JSON.stringify(a.cookbook(), null, 2) + '\\n',
    }));
  `;
  const stdout = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', script],
    { cwd: out, encoding: 'utf8' },
  );
  const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}');
  expect(result.added).toBe(true);
  expect(result.bad).toBe('invalid_input');
  expect(result.tax).toBe(13);
  expect(result.undone).toBe(0);
  expect(result.recipes).toBeGreaterThan(0);
  expect(result.other).toBe(0);
  expect(result.doc).toBe(result.recipes);
  expect(result.file).toBe('my-app.cookbook.json');
  expect(result.same).toBe(true);
});

it('locates the packaged app directory', async () => {
  const mod = await import(pathToFileURL(join(out, 'core', 'app.js')).href);
  const app = join(realpathSync(unpacked), 'app');
  expect(existsSync(app)).toBe(false);
  expect(mod.appDir).toBe(app + sep);
  expect(mod.appFile('index.html')).toBe(join(app, 'index.html'));
  expect(mod.appFile('asset%20name.js?version=1')).toBe(
    join(app, 'asset name.js'),
  );
});

it('runs the canonical cookbook coding-agent prompt under plain Node', () => {
  const entry = pathToFileURL(join(out, 'core', 'index.js')).href;
  const script = `
    const core = await import(${JSON.stringify(entry)});
    const cookbook = core.getLibraryCookbook('bakery').document;
    const prompt = core.buildAgentPrompt(cookbook, { fallbackName: 'Node bakery' });
    if (!prompt.text.includes(JSON.stringify(cookbook))) throw new Error('cookbook bytes changed');
    if (prompt.bytes !== Buffer.byteLength(prompt.text, 'utf8')) throw new Error('incorrect UTF-8 size');
    if (!prompt.version || !prompt.appName || !prompt.delimiter) throw new Error('prompt metadata missing');
    console.log('canonical agent prompt Node consumer passed');
  `;
  expect(
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
    }),
  ).toContain('Node consumer passed');
});
