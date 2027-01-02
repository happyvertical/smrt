/**
 * Surface inventory and ledger validation shared by `check-new-surface.mjs`
 * and `generate-surface-ledger.mjs` (happyvertical/smrt#5076, #6622).
 *
 * The inventory is read from the working tree only (no build, no git history,
 * no node_modules), so it answers the same on a pull request and in the merge
 * queue. Four kinds of surface are inventoried:
 *
 * - `package`      every `packages/*\/package.json` name
 * - `entry-point`  every key of a package `exports` map, `<package>#<key>`
 * - `system-table` every `_smrt_*` table CREATEd in non-test package `src/` or
 *                  `host/` sources
 * - `model`        every `@smrt()`-decorated class in package sources,
 *                  `<package>:<Class>`
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  modelsInSource,
  SKIP_DIRS,
  sourceFiles,
  TEST_FILE,
} from './smrt-model-scan.mjs';

export const KINDS = ['package', 'entry-point', 'system-table', 'model'];
export const LEDGER_FILE = 'surface-ledger.json';
export const COVERAGE_POLICY_FILE = join('scripts', 'coverage-policy.json');
export const GRADUATION_TIERS = ['T1', 'T2', 'T3'];
export const GRADUATION_SPECIAL_TIERS = ['WAIVED', 'ALTERNATE'];
export const NON_QUALIFYING_CONSUMERS = new Set([
  'bundle-gate',
  '@happyvertical/smrt-bundle-gate',
  'planner',
  '@happyvertical/smrt-planner',
]);
export const GRADUATION_DOC_REF =
  'Upstream Package Graduation Standard in docs/content/standards.md';

export const itemKey = (kind, name) => `${kind}\u0000${name}`;

function readPackages(root) {
  const dir = join(root, 'packages');
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgPath = join(dir, entry.name, 'package.json');
    if (!existsSync(pkgPath)) continue;
    let json;
    try {
      json = JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch (error) {
      throw new Error(`${pkgPath} is not valid JSON: ${error.message}`);
    }
    if (typeof json.name !== 'string' || json.name === '') continue;
    found.push({ dir: join(dir, entry.name), json, slug: entry.name });
  }
  return found.sort((a, b) => a.json.name.localeCompare(b.json.name));
}

/**
 * Build a map from npm package name (`@happyvertical/smrt-foo`) to its
 * coverage disposition in `scripts/coverage-policy.json`.
 */
export function buildCoverageRoster(
  root,
  { policyEntries = null, strictUnknown = true } = {},
) {
  let list = policyEntries;
  if (list === null) {
    const policyPath = join(root, COVERAGE_POLICY_FILE);
    if (!existsSync(policyPath)) {
      return { byPackageName: new Map(), strictUnknown };
    }
    const parsed = JSON.parse(readFileSync(policyPath, 'utf8'));
    list = Array.isArray(parsed) ? parsed : (parsed?.packages ?? []);
  }
  const byPath = new Map();
  const byExplicitName = new Map();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.path === 'string') byPath.set(item.path, item);
    if (typeof item.name === 'string') byExplicitName.set(item.name, item);
  }
  const byPackageName = new Map();
  for (const pkg of readPackages(root)) {
    const relPath = `packages/${pkg.slug}`;
    const pol = byPath.get(relPath) ?? byExplicitName.get(pkg.json.name);
    if (!pol) continue;
    byPackageName.set(pkg.json.name, {
      issue: Number.isInteger(pol.issue) ? pol.issue : null,
      path: relPath,
      slug: pkg.slug,
      status: pol.status ?? null,
      tier: pol.tier ?? null,
    });
  }
  return { byPackageName, strictUnknown };
}

function* systemTableSourceFiles(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* systemTableSourceFiles(join(dir, entry.name));
    } else if (
      /\.[cm]?[jt]sx?$/.test(entry.name) &&
      !TEST_FILE.test(entry.name) &&
      entry.name !== 'smrt-register.ts' &&
      !entry.name.startsWith('static-manifest.')
    ) {
      yield join(dir, entry.name);
    }
  }
}

function blankSqlAndJsComments(raw) {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(
      /(^|[^:\\])(\/\/|--)[^\n]*/gm,
      (m, p) => p + ' '.repeat(m.length - p.length),
    );
}

/**
 * `_smrt_*` tables declared by `CREATE TABLE` statements across package `src/`
 * and `host/` sources (literal `_smrt_*` names or local/package-exported
 * `_smrt_*` string constants, including aliased named imports, excluding
 * ephemeral `ALTER TABLE ... RENAME TO` SQLite table-rebuild swap tables).
 */
export function systemTables(root) {
  const packagesDir = join(root, 'packages');
  if (!existsSync(packagesDir)) return [];
  const names = new Set();
  for (const pkgEntry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkgEntry.isDirectory()) continue;
    const pkgDir = join(packagesDir, pkgEntry.name);
    const files = [
      ...systemTableSourceFiles(join(pkgDir, 'src')),
      ...systemTableSourceFiles(join(pkgDir, 'host')),
    ];
    const texts = [];
    const exportedConsts = new Map();
    for (const file of files) {
      const raw = readFileSync(file, 'utf8');
      if (/DO NOT EDIT|Auto-generated|@generated/.test(raw.slice(0, 600))) {
        continue;
      }
      if (!raw.includes('_smrt_') && !/CREATE\s+TABLE/i.test(raw)) continue;
      // Comments blanked so prose that mentions a CREATE TABLE is not a declaration;
      // the statement may start anywhere on a line (e.g. right after the backtick).
      const text = blankSqlAndJsComments(raw);
      texts.push(text);
      for (const cm of text.matchAll(
        /\bexport\s+const\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;\n]+)?=\s*['"`](_smrt_[A-Za-z0-9_]+)['"`]/g,
      )) {
        exportedConsts.set(cm[1], cm[2]);
      }
    }
    for (const text of texts) {
      const consts = new Map(exportedConsts);
      // Resolve aliased named imports (`import { EXPORTED as LOCAL } from '...'`)
      // before scanning local variable bindings and SQL interpolations.
      for (const im of text.matchAll(
        /\bimport\s*(?:type\s*)?\{([^}]+)\}\s*from\s*['"`][^'"`]+['"`]/g,
      )) {
        for (const spec of im[1].split(',')) {
          const cleaned = spec.trim().replace(/^type\s+/, '');
          if (!cleaned) continue;
          const m = cleaned.match(
            /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/,
          );
          if (!m) continue;
          const importedName = m[1];
          const localName = m[2] ?? importedName;
          const val = exportedConsts.get(importedName);
          if (val !== undefined) {
            consts.set(localName, val);
          }
        }
      }
      for (const cm of text.matchAll(
        /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;\n]+)?=\s*['"`](_smrt_[A-Za-z0-9_]+)['"`]/g,
      )) {
        consts.set(cm[1], cm[2]);
      }
      // Any SQL whitespace (newlines included) between keywords and name, any
      // keyword case, and an optionally quoted / schema-qualified / interpolated name.
      for (const m of text.matchAll(
        /\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:[A-Za-z_]\w*\s*\.\s*)?(?:["`\[]?(_smrt_[A-Za-z0-9_]+)|["`\[]?\$\{\s*([A-Za-z_$][\w$]*)\s*\})/gim,
      )) {
        const name = m[1] ?? consts.get(m[2]);
        if (!name) continue;
        const renamedAway = new RegExp(
          `\\bALTER\\s+TABLE\\s+["\`\\[]?${name}["\`\\]]?\\s+RENAME\\s+TO\\b`,
          'i',
        ).test(text);
        if (!renamedAway) names.add(name);
      }
    }
  }
  return [...names];
}

function modelsOfPackage(pkg) {
  const srcDir = join(pkg.dir, 'src');
  if (!existsSync(srcDir)) return [];
  const names = new Set();
  for (const file of sourceFiles(srcDir)) {
    const src = readFileSync(file, 'utf8');
    if (!src.includes('smrt')) continue;
    try {
      for (const n of modelsInSource(src)) names.add(n);
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
  return [...names];
}

/** Every surface item in the working tree, sorted and de-duplicated. */
export function buildInventory(root, { models = true } = {}) {
  const items = new Map();
  const add = (kind, name) => items.set(itemKey(kind, name), { kind, name });
  const packages = readPackages(root);
  for (const pkg of packages) {
    const { name, exports } = pkg.json;
    add('package', name);
    const keys =
      exports && typeof exports === 'object' && !Array.isArray(exports)
        ? Object.keys(exports)
        : typeof exports === 'string' || Array.isArray(exports)
          ? ['.']
          : [];
    // A conditions-only map (`{ import, default }`) is the "." entry point.
    const isConditions = keys.length > 0 && keys.every((k) => !k.startsWith('.'));
    for (const key of isConditions ? ['.'] : keys) add('entry-point', `${name}#${key}`);
    if (models) for (const cls of modelsOfPackage(pkg)) add('model', `${name}:${cls}`);
  }
  for (const table of systemTables(root)) add('system-table', table);
  return sortItems([...items.values()]);
}

export function sortItems(list) {
  const rank = (k) => KINDS.indexOf(k);
  return [...list].sort(
    (a, b) =>
      rank(a.kind) - rank(b.kind) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
}

/** Parse the ledger file; returns `{ entries, errors }`. */
export function readLedger(root) {
  const file = join(root, LEDGER_FILE);
  if (!existsSync(file)) return { entries: [], errors: [`${LEDGER_FILE} does not exist`] };
  let json;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return { entries: [], errors: [`${LEDGER_FILE} is not valid JSON: ${error.message}`] };
  }
  const list = Array.isArray(json) ? json : json?.entries;
  if (!Array.isArray(list))
    return { entries: [], errors: [`${LEDGER_FILE} must be an array or { "entries": [...] }`] };
  return { entries: list, errors: [] };
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isSingleLineString = (v) => isNonEmptyString(v) && !/[\r\n]/.test(v);

/** Hint block printed under a missing-entry failure. */
export function template(item) {
  const base = {
    kind: item.kind,
    name: item.name,
    issue: 0,
    nearest: ['<existing ledger name you checked>'],
    reason: '<why the nearest surface was not extended>',
    summary: '<one-line capability summary>',
  };
  if (item.kind === 'package') {
    return JSON.stringify(
      {
        ...base,
        graduation: {
          frameworkReason: '<why the contract belongs in SMRT instead of an app or its SDK>',
          tier: 'T3',
          owners: ['<primary-maintainer>', '<secondary-maintainer>'],
          consumers: ['<independent-consumer-1>', '<independent-consumer-2>'],
        },
      },
      null,
      2,
    );
  }
  return JSON.stringify(base, null, 2);
}

/**
 * Validate Upstream Graduation Gate metadata on a non-grandfathered
 * `kind: "package"` ledger entry (#6622).
 */
export function validatePackageGraduation(
  entry,
  { coverageRoster = null } = {},
) {
  const problems = [];
  const id = `${entry.kind} ${entry.name}`;
  const grad = entry.graduation;
  const gradObj =
    grad && typeof grad === 'object' && !Array.isArray(grad) ? grad : null;

  const hasEntrySummary = entry.summary !== undefined;
  const hasGradSummary = gradObj !== null && gradObj.summary !== undefined;
  if (!hasEntrySummary && !hasGradSummary) {
    problems.push(
      `${id}: missing one-line "summary" (set "summary" or "graduation.summary"; see ${GRADUATION_DOC_REF})`,
    );
  } else {
    if (hasEntrySummary && !isSingleLineString(entry.summary)) {
      problems.push(
        `${id}: "summary" must be a non-empty single-line string (see ${GRADUATION_DOC_REF})`,
      );
    }
    if (hasGradSummary && !isSingleLineString(gradObj.summary)) {
      problems.push(
        `${id}: "graduation.summary" must be a non-empty single-line string (see ${GRADUATION_DOC_REF})`,
      );
    }
  }

  if (!gradObj) {
    problems.push(
      `${id}: "graduation" metadata object is required for new packages (tier, owners, and consumers or consumerExemption; see ${GRADUATION_DOC_REF})`,
    );
    return problems;
  }

  if (
    !isSingleLineString(gradObj.frameworkReason) ||
    gradObj.frameworkReason.trim().startsWith('<') ||
    gradObj.frameworkReason.trim() === String(entry.reason ?? '').trim()
  ) {
    problems.push(
      `${id}: "graduation.frameworkReason" must explain in one line why SMRT owns this contract instead of an app or its SDK, separately from "reason" (ADR 0007)`,
    );
  }

  const isMeasuredTier = GRADUATION_TIERS.includes(gradObj.tier);
  const isSpecialTier = GRADUATION_SPECIAL_TIERS.includes(gradObj.tier);
  if (!isMeasuredTier && !isSpecialTier) {
    problems.push(
      `${id}: "graduation.tier" must be one of "T1", "T2", "T3" (or "WAIVED" / "ALTERNATE" with a matching "graduation.coverageWaiver" and scripts/coverage-policy.json disposition; got ${JSON.stringify(gradObj.tier)}; see ${GRADUATION_DOC_REF})`,
    );
  }

  if (isSpecialTier && !isSingleLineString(gradObj.coverageWaiver)) {
    problems.push(
      `${id}: "graduation.tier" of ${JSON.stringify(gradObj.tier)} requires a non-empty single-line "graduation.coverageWaiver" matching scripts/coverage-policy.json (see ${GRADUATION_DOC_REF})`,
    );
  } else if (
    !isSpecialTier &&
    gradObj.coverageWaiver !== undefined &&
    !isSingleLineString(gradObj.coverageWaiver)
  ) {
    problems.push(
      `${id}: "graduation.coverageWaiver" must be a non-empty single-line string when provided (see ${GRADUATION_DOC_REF})`,
    );
  }

  if (
    gradObj.pendingCoverageIssue !== undefined &&
    (!Number.isInteger(gradObj.pendingCoverageIssue) ||
      gradObj.pendingCoverageIssue <= 0)
  ) {
    problems.push(
      `${id}: "graduation.pendingCoverageIssue" must be a positive integer matching scripts/coverage-policy.json when provided (see ${GRADUATION_DOC_REF})`,
    );
  }

  if (coverageRoster && (isMeasuredTier || isSpecialTier)) {
    const map =
      coverageRoster instanceof Map
        ? coverageRoster
        : coverageRoster.byPackageName;
    const strictUnknown =
      coverageRoster instanceof Map
        ? true
        : coverageRoster.strictUnknown !== false;
    const roster = map?.get(entry.name);
    if (!roster) {
      if (strictUnknown) {
        problems.push(
          `${id}: package is missing from scripts/coverage-policy.json (expected ${gradObj.tier}; see ${GRADUATION_DOC_REF})`,
        );
      }
    } else {
      const target = roster.path ?? roster.slug;
      if (isMeasuredTier) {
        if (roster.status === 'exempt') {
          problems.push(
            `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json sets status "exempt" on "${target}" (graduated packages cannot bypass their declared coverage floor; see ${GRADUATION_DOC_REF})`,
          );
        } else if (roster.status === 'scaffold' || roster.tier === 'T4') {
          problems.push(
            `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json classifies "${target}" as scaffold/T4 (graduated packages must enter at T1, T2, or T3; see ${GRADUATION_DOC_REF})`,
          );
        } else if (roster.status === 'waived' || roster.status === 'alternate') {
          problems.push(
            `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json sets status "${roster.status}" on "${target}" (either enforce ${gradObj.tier} in scripts/coverage-policy.json or declare graduation.tier: "${roster.status.toUpperCase()}" with graduation.coverageWaiver; see ${GRADUATION_DOC_REF})`,
          );
        } else if (roster.tier !== gradObj.tier) {
          problems.push(
            `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json classifies "${target}" as tier ${JSON.stringify(roster.tier)} (ledger tier and coverage-policy tier must match; see ${GRADUATION_DOC_REF})`,
          );
        } else if (roster.status === 'pending') {
          if (
            !Number.isInteger(gradObj.pendingCoverageIssue) ||
            !Number.isInteger(roster.issue) ||
            gradObj.pendingCoverageIssue !== roster.issue
          ) {
            problems.push(
              `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json has status "pending" (issue ${JSON.stringify(roster.issue)}) on "${target}" without a matching "graduation.pendingCoverageIssue" (new packages must enter with status "enforced"; see ${GRADUATION_DOC_REF})`,
            );
          }
        } else if (roster.status !== 'enforced') {
          problems.push(
            `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json has unexpected status ${JSON.stringify(roster.status)} on "${target}" (expected "enforced"; see ${GRADUATION_DOC_REF})`,
          );
        }
      } else if (isSpecialTier) {
        const expectedStatus =
          gradObj.tier === 'WAIVED' ? 'waived' : 'alternate';
        if (roster.status !== expectedStatus) {
          problems.push(
            `${id}: "graduation.tier" is "${gradObj.tier}" in ${LEDGER_FILE}, but scripts/coverage-policy.json sets status ${JSON.stringify(roster.status)} (tier ${JSON.stringify(roster.tier)}) on "${target}" (expected status "${expectedStatus}"; see ${GRADUATION_DOC_REF})`,
          );
        }
      }
    }
  }

  if (
    !Array.isArray(gradObj.owners) ||
    !gradObj.owners.every(isNonEmptyString) ||
    new Set(gradObj.owners.map((o) => o.trim())).size < 2
  ) {
    problems.push(
      `${id}: "graduation.owners" must contain at least 2 distinct non-empty maintainer identifiers (primary and secondary owners; see ${GRADUATION_DOC_REF})`,
    );
  }

  const hasExemption = gradObj.consumerExemption !== undefined;
  if (hasExemption && !isNonEmptyString(gradObj.consumerExemption)) {
    problems.push(
      `${id}: "graduation.consumerExemption" must be a non-empty string justifying an approved L4 kernel or single-vendor adapter boundary (see ${GRADUATION_DOC_REF})`,
    );
  }

  const validExemption = isNonEmptyString(gradObj.consumerExemption);
  if (
    gradObj.consumers !== undefined &&
    (!Array.isArray(gradObj.consumers) ||
      !gradObj.consumers.every(isNonEmptyString))
  ) {
    problems.push(
      `${id}: "graduation.consumers" must be an array of non-empty consumer identifiers (see ${GRADUATION_DOC_REF})`,
    );
  } else if (!validExemption) {
    const qualifying = new Set(
      (Array.isArray(gradObj.consumers) ? gradObj.consumers : [])
        .map((c) => c.trim())
        .filter(
          (c) =>
            c !== '' && c !== entry.name && !NON_QUALIFYING_CONSUMERS.has(c),
        ),
    );
    if (!Array.isArray(gradObj.consumers) || qualifying.size < 2) {
      problems.push(
        `${id}: "graduation.consumers" must name at least 2 distinct qualifying independent consumers (excluding internal catalog/gate consumers bundle-gate, @happyvertical/smrt-bundle-gate, planner, and @happyvertical/smrt-planner) unless "graduation.consumerExemption" justifies an approved L4 kernel or single-vendor adapter boundary (see ${GRADUATION_DOC_REF})`,
      );
    }
  }

  return problems;
}

/** Validate ledger entries against the inventory. Returns problems as strings. */
export function validate(
  inventory,
  entries,
  { coverageRoster = null, models = true } = {},
) {
  const problems = [];
  const missing = [];
  const present = new Map();
  entries.forEach((entry, idx) => {
    const where = `entry #${idx + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`${where} is not an object`);
      return;
    }
    if (!KINDS.includes(entry.kind)) {
      problems.push(
        `${where} has unknown kind ${JSON.stringify(entry.kind)} (name ${JSON.stringify(entry.name)})`,
      );
      return;
    }
    if (!isNonEmptyString(entry.name)) {
      problems.push(`${where} (${entry.kind}) has no name`);
      return;
    }
    const key = itemKey(entry.kind, entry.name);
    if (present.has(key)) {
      problems.push(`duplicate ledger entry for ${entry.kind} ${entry.name}`);
      return;
    }
    present.set(key, entry);
  });

  const inventoryKeys = new Set(inventory.map((i) => itemKey(i.kind, i.name)));
  for (const item of inventory) {
    if (!present.has(itemKey(item.kind, item.name))) missing.push(item);
  }
  for (const [key, entry] of present) {
    if (!models && entry.kind === 'model') continue;
    if (!inventoryKeys.has(key))
      problems.push(
        `stale ledger entry: ${entry.kind} ${entry.name} no longer exists; delete its entry`,
      );
  }
  const ledgerNames = new Set([...present.values()].map((e) => e.name));
  for (const entry of present.values()) {
    const id = `${entry.kind} ${entry.name}`;
    if (entry.grandfathered === true) {
      if (entry.summary !== undefined && !isSingleLineString(entry.summary)) {
        problems.push(
          `${id}: "summary" must be a non-empty single-line string`,
        );
      }
      continue;
    }
    if (!Number.isInteger(entry.issue) || entry.issue <= 0)
      problems.push(`${id}: "issue" must be a positive integer`);
    if (!isNonEmptyString(entry.reason))
      problems.push(`${id}: "reason" must be a non-empty string`);
    if (!Array.isArray(entry.nearest)) {
      problems.push(
        `${id}: "nearest" is required (an array of existing ledger names)`,
      );
    } else if (entry.nearest.length === 0) {
      if (!isNonEmptyString(entry.noneBecause))
        problems.push(`${id}: empty "nearest" needs a non-empty "noneBecause"`);
    } else {
      for (const near of entry.nearest) {
        if (!isNonEmptyString(near) || !ledgerNames.has(near))
          problems.push(
            `${id}: "nearest" names ${JSON.stringify(near)}, which is not in the ledger`,
          );
        else if (near === entry.name)
          problems.push(`${id}: "nearest" cannot name the item itself`);
      }
    }
    if (entry.kind === 'package') {
      problems.push(...validatePackageGraduation(entry, { coverageRoster }));
    } else if (entry.summary === undefined) {
      problems.push(`${id}: missing one-line "summary"`);
    } else if (!isSingleLineString(entry.summary)) {
      problems.push(`${id}: "summary" must be a non-empty single-line string`);
    }
  }
  return { problems, missing };
}
