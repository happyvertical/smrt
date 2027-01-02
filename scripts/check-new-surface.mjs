#!/usr/bin/env node
/**
 * New-surface gate (happyvertical/smrt#5076).
 *
 * Fails when smrt's public surface (a package, an `exports` key, a `_smrt_*`
 * system table, or an `@smrt()` model) exists in the working tree without a
 * `surface-ledger.json` entry recording what it was checked against. Compares
 * the tree to the ledger, never to a git base, so the pull request and the
 * merge queue get the same answer. Node-only: no build, no node_modules.
 *
 * Usage: node scripts/check-new-surface.mjs [--root DIR]
 * Prune stale entries: pnpm surface:ledger (docs/content/standards.md).
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFrameworkBoundaries } from './framework-boundaries.mjs';
import {
  buildCoverageRoster,
  buildInventory,
  COVERAGE_POLICY_FILE,
  GRADUATION_DOC_REF,
  GRADUATION_SPECIAL_TIERS,
  GRADUATION_TIERS,
  LEDGER_FILE,
  NON_QUALIFYING_CONSUMERS,
  readLedger,
  template,
  validate,
  validatePackageGraduation,
} from './surface-ledger-lib.mjs';

export {
  buildCoverageRoster,
  COVERAGE_POLICY_FILE,
  GRADUATION_DOC_REF,
  GRADUATION_SPECIAL_TIERS,
  GRADUATION_TIERS,
  NON_QUALIFYING_CONSUMERS,
  validatePackageGraduation,
};

/**
 * The grandfathered set is frozen at the day the ledger landed: it may only
 * shrink (removing an item deletes its entry). New surface needs a full entry.
 */
export const FROZEN_GRANDFATHERED_COUNT = 1196;

function main(argv) {
  const rootFlag = argv.indexOf('--root');
  // `--frozen-count N` overrides the constant; it exists for the fixture tests.
  const frozenFlag = argv.indexOf('--frozen-count');
  const frozen =
    frozenFlag === -1
      ? FROZEN_GRANDFATHERED_COUNT
      : Number(argv[frozenFlag + 1]);
  const root =
    rootFlag === -1
      ? join(dirname(fileURLToPath(import.meta.url)), '..')
      : argv[rootFlag + 1];

  const ledger = readLedger(root);
  const failures = [...ledger.errors];
  let boundaryFailures = [];
  let missing = [];

  if (ledger.errors.length === 0) {
    let inventory;
    let coverageRoster;
    try {
      inventory = buildInventory(root);
      boundaryFailures = checkFrameworkBoundaries(root);
      coverageRoster = buildCoverageRoster(root, {
        strictUnknown:
          rootFlag === -1 ||
          argv.includes('--check-coverage-roster') ||
          existsSync(join(root, COVERAGE_POLICY_FILE)),
      });
    } catch (error) {
      console.error(
        `check-new-surface: cannot build the inventory: ${error.message}`,
      );
      process.exit(1);
    }
    const result = validate(inventory, ledger.entries, { coverageRoster });
    failures.push(...result.problems);
    const grandfathered = ledger.entries.filter(
      (e) => e?.grandfathered === true,
    ).length;
    if (grandfathered > frozen)
      failures.push(
        `${grandfathered} grandfathered entries exceed the frozen count of ${frozen}: the grandfathered set is frozen, and new surface needs a full entry (issue, nearest, reason), not a grandfathered one.`,
      );
    missing = result.missing;
  }

  if (boundaryFailures.length) {
    console.error('check-new-surface: framework ownership violations (see agents/validation.md)');
    for (const failure of boundaryFailures) console.error('  ' + failure);
    if (!missing.length && !failures.length) process.exit(1);
  }

  if (missing.length === 0 && failures.length === 0) {
    console.log(
      'check-new-surface: every package, entry point, system table and model is in the ledger.',
    );
    process.exit(0);
  }

  console.error('check-new-surface: FAIL');
  for (const item of missing)
    console.error(
      `\n  unrecorded ${item.kind}: ${item.name}\n  add this to ${LEDGER_FILE} and fill it in:\n${template(item).replace(/^/gm, '    ')}`,
    );
  for (const failure of failures) console.error(`\n  ${failure}`);
  console.error(`
Add a full entry by hand (the generator never adds one, and grandfathered is frozen).
Before adding it, search for existing surface you could extend:
  node packages/smrt-dev-mcp/dist/index.js review --directory <pkg> --format summary
  rg -n "<noun>" ${LEDGER_FILE}
"nearest" must name entries already in the ledger; "reason" says why none was extended;
"summary" gives a concise one-line description of the surface item.
New "package" entries must also include "graduation" metadata
(frameworkReason per ADR 0007, tier matching scripts/coverage-policy.json, 2+ distinct owners, and 2+ independent consumers or consumerExemption; see ${GRADUATION_DOC_REF}).`);
  process.exit(1);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
