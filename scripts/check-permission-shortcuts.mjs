#!/usr/bin/env node
/**
 * smrt's own run of the permission shortcut scan (#6470): server code in this
 * repository that decides access without `can()` or `isInstallationOwner()`.
 *
 * The scan is `packages/scanner/src/permission-shortcut-scan.ts`, the same file
 * `smrt doctor` and the `smrt()` Vite plugin run.
 *
 *   - Findings are warnings in this release and do not fail the command.
 *   - `scripts/permission-shortcuts-baseline.json` lists the known ones. It may
 *     only shrink: `--prune` drops fixed entries, nothing here adds one, and
 *     `--against <git ref>` fails when it holds more than the ref's.
 *     `--against` reads the two baselines only, so it needs no install.
 *
 * Usage: node scripts/check-permission-shortcuts.mjs [--prune | --init]
 *        [--against <ref>] [--root <repo root>]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileAtRef } from './lib/source-scan.mjs';

const BASELINE_PATH = 'scripts/permission-shortcuts-baseline.json';

/** Server code outside a package's `src/`: what apps are generated from. */
const TEMPLATE_DIRECTORIES = {
  'packages/template-sveltekit': ['src', 'host', 'template', 'cookbook-template'],
  'packages/template-site-static-json': ['src', 'template'],
};

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};
const root = resolve(
  valueOf('--root') ?? join(dirname(fileURLToPath(import.meta.url)), '..'),
);
const baselinePath = join(root, BASELINE_PATH);
const say = (message) => console.log(`check-permission-shortcuts: ${message}`);

function checkGrowth(ref) {
  const before = fileAtRef(root, ref, BASELINE_PATH);
  if (!before) return say(`no baseline at ${ref}; nothing to compare.`);
  const previous = JSON.parse(before).findings;
  const grown = Object.entries(JSON.parse(readFileSync(baselinePath, 'utf8')).findings).filter(
    ([key, count]) => count > (Object.hasOwn(previous, key) ? previous[key] : 0),
  );
  if (grown.length === 0) return say('the baseline did not grow.');
  for (const [key] of grown) console.error(`  Baseline grew: ${key}`);
  console.error(
    'check-permission-shortcuts: the baseline may only shrink. Use can() or isInstallationOwner(), or give the line a reason with // smrt-permission-ok: <reason>.',
  );
  process.exitCode = 1;
}

async function checkSources() {
  const scan = await import('../packages/scanner/src/permission-shortcut-scan.ts');
  const findings = readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) =>
      scan.scanProjectPermissionShortcuts(join(root, 'packages', name), {
        relativeTo: root,
        directories: TEMPLATE_DIRECTORIES[`packages/${name}`],
      }),
    );
  const saved = existsSync(baselinePath)
    ? scan.parsePermissionShortcutBaseline(readFileSync(baselinePath, 'utf8'))
    : undefined;
  let baseline = saved ?? {};
  if (args.includes('--init') || args.includes('--prune')) {
    if (args.includes('--init') && saved) {
      throw new Error('a baseline already exists; it may only shrink (--prune).');
    }
    baseline = saved
      ? scan.comparePermissionShortcuts(findings, saved).shrunk
      : scan.countPermissionShortcuts(findings);
    writeFileSync(baselinePath, scan.formatPermissionShortcutBaseline(baseline));
  }
  const { fresh, stale } = scan.comparePermissionShortcuts(findings, baseline);
  for (const finding of fresh) {
    console.warn(`  ${finding.severity}: ${scan.formatPermissionShortcut(finding)}`);
  }
  for (const key of stale) {
    console.warn(`  fixed, still in the baseline (run with --prune): ${key}`);
  }
  say(`${fresh.length} new finding(s), ${findings.length - fresh.length} in the baseline.`);
}

const against = valueOf('--against');
if (against) checkGrowth(against);
else await checkSources();
