[WARN] Unsupported engine: wanted: {"node":">=26.0.0"} (current: {"node":"v24.19.0","pnpm":"11.25.0"})
packages/app-cli                         | [WARN] Unsupported engine: wanted: {"node":">=26.0.0"} (current: {"node":"v24.19.0","pnpm":"11.25.0"})
packages/app-runtime                     | [WARN] Unsupported engine: wanted: {"node":">=26.0.0"} (current: {"node":"v24.19.0","pnpm":"11.25.0"})
packages/app-shell                       | [WARN] Unsupported engine: wanted: {"node":">=26.0.0"} (current: {"node":"v24.19.0","pnpm":"11.25.0"})
packages/core                            | [WARN] Unsupported engine: wanted: {"node":">=26.0.0"} (current: {"node":"v24.19.0","pnpm":"11.25.0"})
packages/smrt-dev-mcp                    | [WARN] Unsupported engine: wanted: {"node":">=26.0.0"} (current: {"node":"v24.19.0","pnpm":"11.25.0"})
Scope: all 92 workspace projects
✓ Lockfile passes supply-chain policies (verified 17h ago)
Lockfile is up to date, resolution step is skipped
Already up to date
[WARN] Failed to create bin at /Users/will/.codex/worktrees/component-localization-shared/smrt/packages/template-sveltekit/node_modules/.bin/smrt-app. ENOENT: no such file or directory, open '/Users/will/.codex/worktrees/component-localization-shared/smrt/packages/app-cli/dist/bin/smrt-app.js'
[WARN] Failed to create bin at /Users/will/.codex/worktrees/component-localization-shared/smrt/packages/template-sveltekit/node_modules/.bin/smrt-mcp-bridge. ENOENT: no such file or directory, open '/Users/will/.codex/worktrees/component-localization-shared/smrt/packages/app-cli/dist/bin/smrt-mcp-bridge.js'

. prepare$ git rev-parse --git-dir > /dev/null 2>&1 && lefthook install --force || echo 'Skipping lefthook install (not in a git repository)'
. prepare: │  core.hooksPath is set locally to '/Users/will/Work/happyvertical/repos/smrt/.git/hooks'
. prepare: │  Installing hooks anyway in '/Users/will/Work/happyvertical/repos/smrt/.git/hooks'
. prepare: sync hooks: ✔️(pre-commit, commit-msg, pre-push)
. prepare: Done
packages/products prepare$ node scripts/prepare.mjs
packages/products prepare: Deferring products build; workspace build outputs older than their sources: @happyvertical/smrt-assets. Run pnpm build after installation.
packages/products prepare: Done
[WARN] Failed to create bin at /Users/will/.codex/worktrees/component-localization-shared/smrt/packages/template-sveltekit/node_modules/.bin/smrt-app. ENOENT: no such file or directory, open '/Users/will/.codex/worktrees/component-localization-shared/smrt/packages/template-sveltekit/node_modules/@happyvertical/smrt-app-cli/dist/bin/smrt-app.js'
[WARN] Failed to create bin at /Users/will/.codex/worktrees/component-localization-shared/smrt/packages/template-sveltekit/node_modules/.bin/smrt-mcp-bridge. ENOENT: no such file or directory, open '/Users/will/.codex/worktrees/component-localization-shared/smrt/packages/template-sveltekit/node_modules/@happyvertical/smrt-app-cli/dist/bin/smrt-mcp-bridge.js'
Done in 1.2s using pnpm v11.25.0
/** Public registry-only consumer contract; run after the normal package build. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const consumer = await mkdtemp(path.join(tmpdir(), 'smrt-i18n-registry-'));
const evidence = {
  runtime: { version: process.version, execPath: process.execPath },
  bundles: [],
};
try {
  await mkdir(path.join(consumer, 'node_modules/@happyvertical'), {
    recursive: true,
  });
  await symlink(
    root,
    path.join(consumer, 'node_modules/@happyvertical/smrt-ui'),
  );
  await writeFile(path.join(consumer, 'package.json'), '{"type":"module"}');
  const probe = `
import assert from 'node:assert/strict';
import * as registry from '@happyvertical/smrt-ui/i18n/registry';
import * as server from '@happyvertical/smrt-ui/i18n/server';
for (const key of Object.keys(registry)) assert.equal(registry[key], server[key]);
assert.deepEqual(registry.getRegisteredDefaults(), {});
assert.equal(registry.getRegisteredDefault('host.absent'), undefined);
const source = Object.freeze({'host.customer.empty':'No customers','other.customer.empty':'None'});
const keys = registry.defineMessages(source);
assert.deepEqual(keys, {'host.customer.empty':'host.customer.empty','other.customer.empty':'other.customer.empty'});
assert.equal(server.getRegisteredDefault(keys['host.customer.empty']), 'No customers');
registry.defineMessages(source);
assert.throws(() => registry.defineMessages({'host.customer.empty':'Different'}), /already registered/);
assert.throws(() => registry.defineMessages({' ':'Invalid'}), /non-empty/);
const snapshot = registry.getRegisteredDefaults();snapshot['host.customer.empty']='Mutated';
assert.equal(registry.getRegisteredDefault('host.customer.empty'),'No customers');
registry.clearRegisteredMessages();assert.deepEqual(server.getRegisteredDefaults(),{});
console.log(JSON.stringify({exports:Object.keys(registry),sharedServerIdentity:true,namespaces:true,conflicts:true,snapshotCopy:true}));`;
  await writeFile(path.join(consumer, 'probe.mjs'), probe);
  evidence.publicNode = JSON.parse(
    execFileSync(process.execPath, ['probe.mjs'], {
      cwd: consumer,
      encoding: 'utf8',
    }),
  );
  for (const ssr of [false, true]) {
    const entry = path.join(consumer, `registry-${ssr}.mjs`);
    await writeFile(
      entry,
      "export * from '@happyvertical/smrt-ui/i18n/registry';",
    );
    const result = await build({
      configFile: false,
      root: consumer,
      logLevel: 'error',
      ssr: { noExternal: ['@happyvertical/smrt-ui'] },
      build: {
        write: false,
        minify: false,
        ssr: ssr ? entry : false,
        lib: ssr ? undefined : { entry, formats: ['es'], fileName: 'registry' },
        rollupOptions: { input: entry },
      },
    });
    const output = Array.isArray(result)
      ? result.flatMap((r) => r.output)
      : result.output;
    const chunks = output.filter((o) => o.type === 'chunk');
    const modules = chunks.flatMap((c) => Object.keys(c.modules)).sort();
    const ownModules = modules.filter((m) => m.includes('/smrt-ui/'));
    assert.equal(ownModules.length, 1);
    assert.ok(ownModules[0].endsWith('/i18n/registry.js'));
    assert.ok(
      !modules.some((m) =>
        /\.svelte|catalog|context|esm-env|\/svelte\//.test(m),
      ),
    );
    evidence.bundles.push({
      target: ssr ? 'ssr' : 'browser',
      modules,
      bytes: chunks.reduce((n, c) => n + Buffer.byteLength(c.code), 0),
    });
  }
  await writeFile(
    path.join(consumer, 'types.ts'),
    "import {defineMessages, getRegisteredDefault, getRegisteredDefaults, clearRegisteredMessages, type MessageCatalog} from '@happyvertical/smrt-ui/i18n/registry';const catalog:MessageCatalog={'host.key':'Hello'};const keys=defineMessages(catalog);const value:string|undefined=getRegisteredDefault(keys['host.key']);const defaults:MessageCatalog=getRegisteredDefaults();clearRegisteredMessages();void value;void defaults;",
  );
  for (const [module, moduleResolution] of [
    ['NodeNext', 'NodeNext'],
    ['ESNext', 'Bundler'],
  ]) {
    const config = path.join(consumer, 'tsconfig.json');
    await writeFile(
      config,
      JSON.stringify({
        compilerOptions: {
          module,
          moduleResolution,
          target: 'ES2022',
          strict: true,
          noEmit: true,
          types: [],
        },
        files: ['types.ts'],
      }),
    );
    execFileSync(
      process.execPath,
      [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', config],
      { cwd: consumer, stdio: 'pipe' },
    );
  }
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await rm(consumer, { recursive: true, force: true });
}
