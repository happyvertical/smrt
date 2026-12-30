/**
 * dev:knowledge-* commands
 *
 * Deterministic SMRT agentic-development knowledge tooling. These commands do
 * not call model providers; they produce local facts and portable prompt
 * bundles for Codex, Claude, or another downstream model.
 */

import {
  buildArchitectureContext,
  buildKnowledgeIndex,
  buildReviewContext,
  CAPABILITY_ENTITY_KINDS,
  type CapabilityEntityKind,
  checkKnowledgeFreshness,
  compactContextResult,
  diffKnowledgeIndex,
  findCapability,
  type KnowledgeScope,
  renderFindCapabilityMarkdown,
  renderFreshnessResult,
  renderKnowledgeIndexMarkdown,
} from '@happyvertical/smrt-dev-mcp/knowledge';
import type { CLICommand } from '../cli-generator.js';

/**
 * Parsed option bags for the dev:knowledge-* handlers. The CLI parser produces
 * `Record<string, unknown>`; these interfaces narrow the flags each command
 * reads. `scope` mirrors the documented {@link KnowledgeScope} values.
 */
interface KnowledgeScopeOptions {
  scope?: KnowledgeScope;
  package?: string;
}

interface KnowledgeIndexOptions extends KnowledgeScopeOptions {
  format?: string;
}

interface KnowledgeCheckOptions extends KnowledgeScopeOptions {
  changed?: boolean;
  strict?: boolean;
  format?: string;
  json?: boolean;
}

interface KnowledgeDiffOptions extends KnowledgeScopeOptions {
  base?: string;
  format?: string;
  json?: boolean;
}

interface KnowledgeContextOptions extends KnowledgeScopeOptions {
  complete?: boolean;
  format?: string;
  json?: boolean;
  focus?: string;
  idea?: string;
}

interface KnowledgeFindOptions {
  format?: string;
  json?: boolean;
  kind?: string;
  package?: string;
  'installed-only'?: boolean;
  limit?: number;
}

export const devKnowledgeCommands: Record<string, CLICommand> = {
  'dev:knowledge-index': {
    name: 'dev:knowledge-index',
    description:
      'Print the deterministic SMRT + HappyVertical SDK knowledge index',
    aliases: ['knowledge:index'],
    args: [],
    options: {
      format: {
        type: 'string',
        description: 'Output format: json or markdown',
        default: 'json',
        short: 'f',
      },
      scope: {
        type: 'string',
        description:
          'Knowledge scope: project, local, package, sdk, or installed',
        default: 'project',
      },
      package: {
        type: 'string',
        description: 'Package name or short name to focus',
      },
    },
    handler: async (_args: string[], options: KnowledgeIndexOptions) => {
      const index = await buildKnowledgeIndex({
        scope: options.scope,
        package: options.package,
      });
      if (options.format === 'markdown') {
        console.log(renderKnowledgeIndexMarkdown(index));
        return;
      }
      console.log(JSON.stringify(index, null, 2));
    },
  },

  'dev:knowledge-check': {
    name: 'dev:knowledge-check',
    description: 'Check deterministic freshness of SMRT agent knowledge',
    aliases: ['knowledge:check'],
    args: [],
    options: {
      changed: {
        type: 'boolean',
        description: 'Limit stale-pattern checks to changed files',
        default: false,
      },
      strict: {
        type: 'boolean',
        description: 'Treat stale-pattern findings as errors',
        default: false,
      },
      format: {
        type: 'string',
        description: 'Output format: markdown or json',
        default: 'markdown',
        short: 'f',
      },
      json: {
        type: 'boolean',
        description: 'Deprecated alias for --format json',
        default: false,
      },
      scope: {
        type: 'string',
        description:
          'Knowledge scope: project, local, package, sdk, or installed',
        default: 'project',
      },
      package: {
        type: 'string',
        description: 'Package name or short name to focus',
      },
    },
    handler: async (_args: string[], options: KnowledgeCheckOptions) => {
      const result = await checkKnowledgeFreshness({
        changed: Boolean(options.changed),
        strict: Boolean(options.strict),
        scope: options.scope,
        package: options.package,
      });
      const format = options.json ? 'json' : options.format;
      if (format === 'json') {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(renderFreshnessResult(result));
      }
      if (!result.ok) process.exit(1);
    },
  },

  'dev:knowledge-diff': {
    name: 'dev:knowledge-diff',
    description: 'Show changed files and affected SMRT packages for a git base',
    aliases: ['knowledge:diff'],
    args: [],
    options: {
      base: {
        type: 'string',
        description: 'Git base ref for diffing',
        default: 'HEAD',
        short: 'b',
      },
      format: {
        type: 'string',
        description: 'Output format: markdown or json',
        default: 'markdown',
        short: 'f',
      },
      json: {
        type: 'boolean',
        description: 'Deprecated alias for --format json',
        default: false,
      },
      scope: {
        type: 'string',
        description:
          'Knowledge scope: project, local, package, sdk, or installed',
        default: 'project',
      },
      package: {
        type: 'string',
        description: 'Package name or short name to focus',
      },
    },
    handler: async (_args: string[], options: KnowledgeDiffOptions) => {
      const result = await diffKnowledgeIndex({
        base: options.base ?? 'HEAD',
        scope: options.scope,
        package: options.package,
      });
      const format = options.json ? 'json' : options.format;
      if (format === 'json') {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`Base: ${result.base}`);
      console.log(`Changed files: ${result.changedFiles.length}`);
      for (const file of result.changedFiles) console.log(`- ${file}`);
      console.log('');
      console.log(`Changed packages: ${result.changedPackages.length}`);
      for (const pkg of result.changedPackages) console.log(`- ${pkg}`);
    },
  },

  'dev:knowledge-review-context': {
    name: 'dev:knowledge-review-context',
    description: 'Build domain-scoped model-ready SMRT code review context',
    aliases: ['knowledge:review-context'],
    args: [],
    options: contextOptions('markdown'),
    handler: async (args: string[], options: KnowledgeContextOptions) => {
      const result = await buildReviewContext({
        focus: args.join(' ') || options.focus,
        scope: options.scope,
        package: options.package,
        detail: options.complete ? 'complete' : 'full',
      });
      const format = options.json ? 'json' : options.format;
      if (format === 'json') {
        console.log(
          JSON.stringify(
            compactContextResult(
              result,
              options.complete ? 'complete' : 'full',
            ),
            null,
            2,
          ),
        );
        return;
      }
      console.log(renderContextMarkdown(result));
    },
  },

  'dev:knowledge-architecture-context': {
    name: 'dev:knowledge-architecture-context',
    description: 'Build domain-scoped model-ready SMRT architecture context',
    aliases: ['knowledge:architecture-context'],
    args: [],
    options: contextOptions('markdown'),
    handler: async (args: string[], options: KnowledgeContextOptions) => {
      const result = await buildArchitectureContext({
        idea: args.join(' ') || options.idea,
        focus: options.focus,
        scope: options.scope,
        package: options.package,
        detail: options.complete ? 'complete' : 'full',
      });
      const format = options.json ? 'json' : options.format;
      if (format === 'json') {
        console.log(
          JSON.stringify(
            compactContextResult(
              result,
              options.complete ? 'complete' : 'full',
            ),
            null,
            2,
          ),
        );
        return;
      }
      console.log(renderContextMarkdown(result));
    },
  },

  'knowledge:find': {
    name: 'knowledge:find',
    description:
      'Search SMRT packages, @smrt() models, services, recipes, UI slots, CLI commands, MCP tools, and intents',
    aliases: ['dev:knowledge-find'],
    args: ['[query...]'],
    options: {
      format: {
        type: 'string',
        description: 'Output format: markdown or json',
        default: 'markdown',
        short: 'f',
      },
      json: {
        type: 'boolean',
        description: 'Output JSON (alias for --format json)',
        default: false,
      },
      kind: {
        type: 'string',
        description: `Comma-separated entity kinds (${CAPABILITY_ENTITY_KINDS.join(', ')})`,
      },
      package: {
        type: 'string',
        description: 'Optional package name or substring filter',
      },
      'installed-only': {
        type: 'boolean',
        description: 'Omit uninstalled upstream packages',
        default: false,
      },
      limit: {
        type: 'number',
        description: 'Maximum ranked matches to return (1–100)',
        default: 15,
      },
    },
    handler: async (args: string[], options: KnowledgeFindOptions) => {
      const code = await executeKnowledgeFind(args, options);
      if (code !== 0) {
        process.exit(code);
      }
    },
  },
};

async function executeKnowledgeFind(
  args: string[],
  options: KnowledgeFindOptions,
): Promise<number> {
  const query = args.join(' ').trim();
  if (!query) {
    console.error(
      'Usage: smrt knowledge:find <query> [--json] [--kind intent,model,...] [--limit N]',
    );
    return 1;
  }
  let kinds: CapabilityEntityKind[] | undefined;
  if (options.kind) {
    const valid = new Set<string>(CAPABILITY_ENTITY_KINDS);
    const requested = options.kind
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const invalid = requested.filter((item) => !valid.has(item));
    if (invalid.length > 0) {
      console.error(
        `Unknown --kind value(s): ${invalid.join(', ')}. Expected: ${CAPABILITY_ENTITY_KINDS.join(', ')}`,
      );
      return 1;
    }
    kinds = requested as CapabilityEntityKind[];
  }
  const result = await findCapability({
    query,
    kinds,
    package: options.package,
    installedOnly: Boolean(options['installed-only']),
    limit: options.limit,
  });
  const format = options.json ? 'json' : (options.format ?? 'markdown');
  if (format === 'json') {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  console.log(renderFindCapabilityMarkdown(result));
  return 0;
}

/**
 * Direct read-only CLI entry for `smrt knowledge:find` / `smrt dev:knowledge-find`.
 * Dispatched before `.env`, `smrt.config.*`, or `.smrt/register.js` loading so a
 * capability search never executes project code (#6630).
 */
export async function runKnowledgeFindCommand(
  rawArgs: readonly string[],
): Promise<number> {
  const positional: string[] = [];
  const options: KnowledgeFindOptions = {};

  for (let i = 0; i < rawArgs.length; i += 1) {
    const token = rawArgs[i];
    if (token === '--') {
      positional.push(...rawArgs.slice(i + 1));
      break;
    }
    if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: smrt knowledge:find <query> [options]',
          '',
          'Search smrt packages, @smrt() models, services, recipes, UI slots, CLI commands, MCP tools, and intents.',
          '',
          'Options:',
          '  --json                 Output JSON (alias for --format json)',
          '  -f, --format <format>  Output format: markdown or json (default: markdown)',
          `  --kind <kinds>         Comma-separated entity kinds (${CAPABILITY_ENTITY_KINDS.join(', ')})`,
          '  --package <pkg>        Filter by package name or substring',
          '  --installed-only       Omit uninstalled upstream packages',
          '  --limit <N>            Maximum ranked matches to return (1-100, default: 15)',
        ].join('\n'),
      );
      return 0;
    }
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (token === '--installed-only') {
      options['installed-only'] = true;
      continue;
    }
    if (token === '--format' || token === '-f') {
      const val = rawArgs[i + 1];
      if (!val || val.startsWith('-')) {
        console.error('Option --format requires a value (markdown or json).');
        return 1;
      }
      options.format = val;
      i += 1;
      continue;
    }
    if (token.startsWith('--format=')) {
      options.format = token.slice('--format='.length);
      continue;
    }
    if (token === '--kind') {
      const val = rawArgs[i + 1];
      if (!val || val.startsWith('-')) {
        console.error('Option --kind requires a value.');
        return 1;
      }
      options.kind = val;
      i += 1;
      continue;
    }
    if (token.startsWith('--kind=')) {
      options.kind = token.slice('--kind='.length);
      continue;
    }
    if (token === '--package') {
      const val = rawArgs[i + 1];
      if (!val || val.startsWith('-')) {
        console.error('Option --package requires a value.');
        return 1;
      }
      options.package = val;
      i += 1;
      continue;
    }
    if (token.startsWith('--package=')) {
      options.package = token.slice('--package='.length);
      continue;
    }
    if (token === '--limit' || token.startsWith('--limit=')) {
      const rawLimit =
        token === '--limit' ? rawArgs[++i] : token.slice('--limit='.length);
      if (rawLimit === undefined || !/^\d+$/.test(rawLimit.trim())) {
        console.error(
          `Invalid --limit value "${rawLimit ?? ''}": expected an integer between 1 and 100.`,
        );
        return 1;
      }
      const parsed = Number(rawLimit.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        console.error(
          `Invalid --limit value "${rawLimit}": expected an integer between 1 and 100.`,
        );
        return 1;
      }
      options.limit = parsed;
      continue;
    }
    if (token === '--timing') {
      continue;
    }
    positional.push(token);
  }

  return executeKnowledgeFind(positional, options);
}

function contextOptions(
  defaultFormat: 'markdown' | 'json',
): NonNullable<CLICommand['options']> {
  return {
    complete: {
      type: 'boolean',
      description: 'Include all module documentation for selected packages',
      default: false,
    },
    format: {
      type: 'string',
      description: 'Output format: markdown or json',
      default: defaultFormat,
      short: 'f',
    },
    json: {
      type: 'boolean',
      description: 'Deprecated alias for --format json',
      default: false,
    },
    scope: {
      type: 'string',
      description:
        'Knowledge scope: project, local, package, sdk, or installed',
      default: 'project',
    },
    package: {
      type: 'string',
      description: 'Package name or short name to focus',
    },
    focus: {
      type: 'string',
      description: 'Additional review or architecture focus text',
    },
    idea: {
      type: 'string',
      description: 'Architecture idea text',
    },
  };
}

function renderContextMarkdown(result: {
  selectedPackages: Array<{ name: string }>;
  selectedSdkPackages: Array<{ name: string }>;
  deterministicFindings?: Array<{
    severity: string;
    code: string;
    message: string;
    file?: string;
  }>;
  promptBundle: { contextMarkdown: string };
}): string {
  const lines = [
    '# SMRT Domain Context',
    '',
    `Selected packages: ${result.selectedPackages.map((pkg) => pkg.name).join(', ') || '(none)'}`,
    `Selected SDK packages: ${result.selectedSdkPackages.map((pkg) => pkg.name).join(', ') || '(none)'}`,
    '',
  ];
  if (result.deterministicFindings) {
    lines.push('## Deterministic Findings', '');
    for (const finding of result.deterministicFindings) {
      const file = finding.file ? ` (${finding.file})` : '';
      lines.push(
        `- [${finding.severity.toUpperCase()}] ${finding.code}: ${finding.message}${file}`,
      );
    }
    lines.push('');
  }
  lines.push('## Prompt Bundle', '', result.promptBundle.contextMarkdown);
  return lines.join('\n');
}
