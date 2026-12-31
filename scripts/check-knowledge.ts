#!/usr/bin/env tsx
import {
  buildKnowledgeIndex,
  checkKnowledgeFreshnessFromIndex,
  type KnowledgeIssue,
  renderFreshnessResult,
} from '../packages/smrt-dev-mcp/src/knowledge/index.js';
import {
  buildComponentModels,
  bundleDirFor,
  checkBundle,
  checkContextMapCompleteness,
} from './knowledge-okf.ts';

type OutputFormat = 'json' | 'markdown';

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function optionValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function showHelp(): void {
  console.log(`Usage: pnpm knowledge:check [options]

Options:
  --changed          Limit stale-pattern checks to changed files
  --strict           Treat stale-pattern findings as errors
  --generated        Also require docs/knowledge/components/** and the generated
                     indexes to match the generator. Off by default: those pages
                     are regenerated after merge to main (#5705), so do not run
                     knowledge:okf or commit them in a PR.
  --format <format>  Output format: markdown or json (default: markdown)
  --json             Deprecated alias for --format json
  --help             Show this help text`);
}

async function main(): Promise<void> {
  if (hasFlag('--help')) {
    showHelp();
    return;
  }

  const format = (
    hasFlag('--json') ? 'json' : optionValue('--format') || 'markdown'
  ) as OutputFormat;

  if (format !== 'json' && format !== 'markdown') {
    console.error(`Unknown output format: ${format}`);
    process.exit(2);
  }

  const options = {
    changed: hasFlag('--changed'),
    strict: hasFlag('--strict'),
  };
  const index = await buildKnowledgeIndex(options);
  const result = await checkKnowledgeFreshnessFromIndex(index, options);

  // OKF bundle (#4686): generation must succeed and every hand-authored
  // absolute link must resolve. Generated pages are compared with the
  // generator only under --generated (#5705): the post-merge workflow owns
  // them, so a PR neither carries nor is failed by them. Like the other
  // stale-* findings these are errors under --strict, warnings otherwise.
  const componentModels = buildComponentModels(index);
  const workspacePackages = index.packages
    .filter(
      (pkg) =>
        !pkg.isWorkspaceRoot &&
        !pkg.isInstalledDependency &&
        pkg.relativeDirectory.startsWith('packages/'),
    )
    .map((pkg) => ({
      packageName: pkg.name,
      directory: pkg.relativeDirectory,
    }));
  const okfIssues: KnowledgeIssue[] = [
    ...checkBundle(componentModels, bundleDirFor(index.rootDir), {
      generated: hasFlag('--generated'),
    }),
    ...checkContextMapCompleteness(componentModels, index.rootDir, {
      workspacePackages,
    }),
  ].map((issue) => ({
    severity: options.strict ? 'error' : 'warning',
    code: issue.code,
    message: issue.message,
    file: issue.file,
  }));
  result.issues.push(...okfIssues);
  result.issueCount = result.issues.length;
  result.errorCount = result.issues.filter(
    (i) => i.severity === 'error',
  ).length;
  result.warningCount = result.issues.filter(
    (i) => i.severity === 'warning',
  ).length;
  result.ok = result.errorCount === 0;

  // The merged root graph (#2863) is checked inside checkKnowledgeFreshness
  // itself (#3070), so the MCP tools and `smrt dev:knowledge-check` report it
  // with the same missing/stale semantics this script enforces.
  if (format === 'json') {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(renderFreshnessResult(result));
  }

  if (!result.ok) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
