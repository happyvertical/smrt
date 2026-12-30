#!/usr/bin/env node
/**
 * Agent instruction-chain, module-doc orphan, and module-doc byte budget gate
 * (happyvertical/smrt#2106, #2108, #6631).
 *
 * Enforces three documentation invariants across root and package `AGENTS.md`
 * trees:
 * 1. Additive `AGENTS.md` ancestry from repo root down to each `AGENTS.md`
 *    stays `<= 32,768` bytes (`80%` advisory warning).
 * 2. Every `agents/*.md` module doc under root `agents/` or `packages/.../agents/`
 *    has an owning `AGENTS.md` in its parent directory and is reachable via links
 *    from that owning `AGENTS.md` (directly or through reachable peer module docs).
 * 3. Every `agents/*.md` module doc stays `<= 65,536` bytes (`64 KiB`), with an
 *    explicit frozen ceiling map (`LEGACY_MODULE_DOC_CAPS`) ratcheting the three
 *    pre-existing oversized reference docs so they can only shrink, never grow.
 *
 * Usage: node scripts/check-agents-chain.mjs [--root DIR]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CHAIN_MAX = 32 * 1024;
export const MODULE_DOC_MAX = 64 * 1024;
export const WARN_RATIO = 0.8;
export const CHAIN_WARN = Math.floor(CHAIN_MAX * WARN_RATIO);

/**
 * Frozen byte ceilings for pre-existing reference docs larger than 64 KiB.
 * These caps may only be lowered or deleted as the files are split/trimmed;
 * never raise a cap or add new entries (#6631).
 */
export const LEGACY_MODULE_DOC_CAPS = Object.freeze({
  'packages/app-shell/agents/engine.md': 124_772,
  'packages/core/agents/generators.md': 106_795,
  'packages/core/agents/schema-paths.md': 179_114,
});

// Mirrors hv-agent's INSTRUCTION_SCAN_IGNORES.
const IGNORES = new Set([
  '.git',
  '.hg',
  '.svn',
  '.pnpm',
  '.venv',
  '.yarn',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'venv',
]);

const toPosix = (p) => p.split(sep).join('/');

/** Walk the repository for `AGENTS.md` files and `agents/` module-doc directories. */
function scanWorkspaceDocs(root) {
  const agentsFiles = [];
  const agentsDirs = [];

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (IGNORES.has(entry.name)) continue;
        // Skip harness config dirs like `.agents/`, `.claude/`, `.github/`.
        if (entry.name.startsWith('.')) continue;
        const child = join(dir, entry.name);
        if (existsSync(join(child, '.git'))) continue;
        if (entry.name === 'agents') {
          // Only treat `agents/` as a module-doc directory when it is at repo root
          // (`<root>/agents`) or directly inside a package/template directory that
          // is not a TypeScript source package named `packages/agents`.
          const relChild = toPosix(relative(root, child));
          if (relChild !== 'packages/agents') {
            agentsDirs.push(child);
          }
        }
        walk(child);
      } else if (entry.name === 'AGENTS.md') {
        agentsFiles.push(join(dir, entry.name));
      }
    }
  }

  walk(root);
  return { agentsFiles, agentsDirs };
}

function collectMarkdownFiles(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORES.has(entry.name) || entry.name.startsWith('.')) continue;
      collectMarkdownFiles(join(dir, entry.name), found);
    } else if (entry.name.endsWith('.md')) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

/**
 * Extract resolved target file paths referenced from `sourceFile`, considering
 * both standard Markdown links (`[label](path#anchor)`) and inline path
 * references (`agents/foo.md`).
 */
function extractDocTargets(sourceFile, ownerDir, root) {
  const content = readFileSync(sourceFile, 'utf8');
  const sourceDir = dirname(sourceFile);
  const targets = new Set();

  const addCandidate = (rawTarget) => {
    const cleaned = rawTarget.trim().replace(/[#?].*$/, '');
    if (!cleaned || cleaned.startsWith('mailto:')) return;
    if (/^https?:\/\//.test(cleaned)) {
      const gh = cleaned.match(
        /^https:\/\/github\.com\/happyvertical\/smrt\/blob\/[^/]+\/(.+\.md)$/,
      );
      if (gh) {
        targets.add(resolve(root, gh[1]));
      }
      return;
    }
    if (!cleaned.endsWith('.md')) return;
    const fromSource = resolve(sourceDir, cleaned);
    targets.add(fromSource);
    // Peer docs inside `agents/*.md` occasionally write `agents/foo.md`
    // relative to their package root (`ownerDir`).
    if (cleaned.startsWith('agents/')) {
      targets.add(resolve(ownerDir, cleaned));
    }
  };

  for (const m of content.matchAll(/\]\(([^)\s]+)\)/g)) {
    addCandidate(m[1]);
  }
  for (const m of content.matchAll(
    /(?:^|[\s(`])((?:\.\.?\/)*agents\/[A-Za-z0-9._/-]+\.md)/gm,
  )) {
    addCandidate(m[1]);
  }

  return targets;
}

export function auditAgentsDocs(
  root = DEFAULT_ROOT,
  {
    chainMax = CHAIN_MAX,
    moduleDocMax = MODULE_DOC_MAX,
    legacyModuleDocCaps = LEGACY_MODULE_DOC_CAPS,
  } = {},
) {
  const resolvedRoot = resolve(root);
  const { agentsFiles, agentsDirs } = scanWorkspaceDocs(resolvedRoot);

  const sizes = new Map();
  const sizeOf = (filePath) => {
    if (!sizes.has(filePath)) {
      try {
        sizes.set(filePath, statSync(filePath).size);
      } catch {
        sizes.set(filePath, 0);
      }
    }
    return sizes.get(filePath);
  };

  const chainFor = (agentsFile) => {
    const chain = [];
    let current = dirname(agentsFile);
    while (
      current === resolvedRoot ||
      current.startsWith(resolvedRoot + sep)
    ) {
      const candidate = join(current, 'AGENTS.md');
      if (sizeOf(candidate) > 0) chain.push(candidate);
      if (current === resolvedRoot) break;
      current = dirname(current);
    }
    return chain;
  };

  const rows = agentsFiles
    .map((file) => {
      const chain = chainFor(file);
      return {
        file: toPosix(relative(resolvedRoot, file)),
        bytes: chain.reduce((sum, p) => sum + sizeOf(p), 0),
      };
    })
    .sort((a, b) => b.bytes - a.bytes || a.file.localeCompare(b.file));

  const overChain = rows.filter((row) => row.bytes > chainMax);
  const warnThreshold = Math.floor(chainMax * WARN_RATIO);
  const warnChain = rows.filter(
    (row) => row.bytes > warnThreshold && row.bytes <= chainMax,
  );

  const orphanedDocs = [];
  const oversizedModuleDocs = [];
  let moduleDocCount = 0;

  for (const dir of agentsDirs.sort()) {
    const mdFiles = collectMarkdownFiles(dir).sort();
    if (mdFiles.length === 0) continue;
    moduleDocCount += mdFiles.length;

    const ownerDir = dirname(dir);
    const ownerAgents = join(ownerDir, 'AGENTS.md');
    const dirSet = new Set(mdFiles.map((f) => resolve(f)));

    const reachable = new Set();
    if (existsSync(ownerAgents)) {
      const queue = [ownerAgents];
      const visited = new Set();
      while (queue.length > 0) {
        const current = queue.shift();
        if (visited.has(current) || !existsSync(current)) continue;
        visited.add(current);
        for (const target of extractDocTargets(
          current,
          ownerDir,
          resolvedRoot,
        )) {
          if (dirSet.has(target) && !reachable.has(target)) {
            reachable.add(target);
            queue.push(target);
          }
        }
      }
    }

    for (const file of mdFiles) {
      const abs = resolve(file);
      const rel = toPosix(relative(resolvedRoot, abs));
      const bytes = sizeOf(abs);
      const cap = Object.hasOwn(legacyModuleDocCaps, rel)
        ? legacyModuleDocCaps[rel]
        : moduleDocMax;

      if (bytes > cap) {
        oversizedModuleDocs.push({
          file: rel,
          bytes,
          cap,
          isLegacyCap: Object.hasOwn(legacyModuleDocCaps, rel),
        });
      }

      if (!existsSync(ownerAgents)) {
        orphanedDocs.push({
          file: rel,
          owner: toPosix(relative(resolvedRoot, ownerAgents)),
          reason: 'missing-owner-agents-md',
        });
      } else if (!reachable.has(abs)) {
        orphanedDocs.push({
          file: rel,
          owner: toPosix(relative(resolvedRoot, ownerAgents)),
          reason: 'unlinked-from-owner',
        });
      }
    }
  }

  return {
    rows,
    overChain,
    warnChain,
    moduleDocCount,
    orphanedDocs,
    oversizedModuleDocs,
  };
}

function main(argv) {
  const rootFlag = argv.indexOf('--root');
  const root = rootFlag === -1 ? DEFAULT_ROOT : argv[rootFlag + 1];
  const result = auditAgentsDocs(root);

  let failed = false;

  if (result.overChain.length > 0) {
    failed = true;
    console.error(
      `✗ agents-chain: instruction chain exceeds ${CHAIN_MAX} bytes (#2106).\n`,
    );
    for (const { file, bytes } of result.overChain) {
      console.error(`  ${file}: ${bytes} bytes — over by ${bytes - CHAIN_MAX}`);
    }
    console.error(
      '\nThe chain is the root AGENTS.md plus every AGENTS.md down to the package.\n' +
        'Split per-module semantics into packages/<pkg>/agents/<module>.md and link\n' +
        'them from a Modules table — keep orientation, cross-module invariants, and\n' +
        'the Gotchas inline. Trimming the root file buys headroom for every package\n' +
        'at once. Never add nested AGENTS.md files: chains are additive.\n',
    );
  }

  if (result.orphanedDocs.length > 0) {
    failed = true;
    console.error(
      `✗ agents-chain: ${result.orphanedDocs.length} orphaned agents/*.md module doc(s) (#6631).\n`,
    );
    for (const { file, owner, reason } of result.orphanedDocs) {
      if (reason === 'missing-owner-agents-md') {
        console.error(`  ${file}: missing owning ${owner}`);
      } else {
        console.error(
          `  ${file}: not linked from ${owner} (or any reachable peer agents/*.md)`,
        );
      }
    }
    console.error(
      '\nLink every active agents/<module>.md file from its owning AGENTS.md (or\n' +
        'consolidate/retire obsolete PR scratch diaries).\n',
    );
  }

  if (result.oversizedModuleDocs.length > 0) {
    failed = true;
    console.error(
      `✗ agents-chain: ${result.oversizedModuleDocs.length} agents/*.md module doc(s) exceed their byte budget (#6631).\n`,
    );
    for (const { file, bytes, cap, isLegacyCap } of result.oversizedModuleDocs) {
      const label = isLegacyCap ? `frozen legacy cap ${cap}` : `${cap}-byte budget`;
      console.error(
        `  ${file}: ${bytes} bytes — exceeds ${label} by ${bytes - cap}`,
      );
    }
    console.error(
      `\nKeep agents/<module>.md focused on active contracts (<= ${MODULE_DOC_MAX} bytes).\n` +
        'Move historical PR diaries, test counts, and rebase logs out of active agent instructions.\n',
    );
  }

  if (failed) {
    process.exit(1);
  }

  if (result.warnChain.length > 0) {
    console.warn(
      `⚠ agents-chain: ${result.warnChain.length} chain(s) above ${WARN_RATIO * 100}% of the ${CHAIN_MAX}-byte cap (#2108).\n` +
        '  Not a failure — split per-module semantics into agents/<module>.md before it becomes one.',
    );
    for (const { file, bytes } of result.warnChain) {
      console.warn(
        `  ${file}: ${bytes} bytes — ${CHAIN_MAX - bytes} headroom left`,
      );
    }
    console.warn('');
  }

  const worst = result.rows[0];
  const chainSummary = worst
    ? `${result.rows.length} chains under ${CHAIN_MAX} bytes (largest ${worst.file} at ${worst.bytes}, ${CHAIN_MAX - worst.bytes} headroom)`
    : `0 chains`;
  console.log(
    `✓ agents-chain: ${chainSummary}; ${result.moduleDocCount} agents/*.md module docs linked and within byte budget.`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
