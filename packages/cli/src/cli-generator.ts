#!/usr/bin/env node

/**
 * CLI command generator for smrt objects
 *
 * Generates admin and development tools from object definitions
 */

import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type {
  SmrtCollection,
  SmrtCollectionOptions,
  SmrtObject,
} from '@happyvertical/smrt-core';
import {
  applyUpdateInput,
  assertCreateInput,
  assertCreateTargetSurface,
  importOptionalDependency,
  isCreateOpenOnSurface,
  isCrudOperation,
  isFrameworkBaseClass,
  ObjectRegistry,
  prepareWriteInput,
} from '@happyvertical/smrt-core';
import {
  runWithTenantGate,
  toTransportErrorEnvelope,
} from '@happyvertical/smrt-core/generators';
import { loadLocalTestManifestSync } from '@happyvertical/smrt-core/manifest';
import {
  hasRuntimeExposureGate,
  isRuntimeModelEnabled,
  type RuntimeExposureModel,
} from '@happyvertical/smrt-core/runtime-exposure';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type Command,
  type OptionConfig,
  type ParsedArgs,
  parseCliArgs,
} from '@happyvertical/utils';
import { VAULT_EXIT_CODES } from './app/vault-exit-codes.js';
import { resolveManifestEntryPackageName } from './discovery/manifest-identity.js';
import { importConsumerPackage } from './loaders/consumer-package.js';

// Read version from package.json (ESM-compatible)
const __dirname = dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(
  readFileSync(join(__dirname, '../package.json'), 'utf-8'),
);
const CLI_VERSION = packageJson.version;

/**
 * Count required arguments in an args array.
 * Arguments wrapped in [...] are optional, others are required.
 * Examples:
 *   ['id'] -> 1 required
 *   ['[pattern...]'] -> 0 required (optional)
 *   ['id', '[options...]'] -> 1 required
 */
function countRequiredArgs(args: string[] | undefined): number {
  if (!args) return 0;
  return args.filter((arg) => !arg.startsWith('[') || !arg.endsWith(']'))
    .length;
}

// Lazy-load commands to avoid loading tar dependencies unless needed
let _gnodeCommands: Record<string, Command> | null = null;
let _generateCommands: Record<string, Command> | null = null;
let _gitCommands: Record<string, Command> | null = null;
let _initCommands: Record<string, Command> | null = null;
let _utilityCommands: Record<string, Command> | null = null;
let _dispatchCommands: Record<string, Command> | null = null;
let _docsCommands: Record<string, Command> | null = null;
let _playgroundCommands: Record<string, Command> | null = null;
let _workbenchCommands: Record<string, Command> | null = null;
let _cookbookCommands: Record<string, Command> | null = null;
let _kitchenCommands: Record<string, Command> | null = null;
let _desktopCommands: Record<string, Command> | null = null;
let _smrterCommands: Record<string, Command> | null = null;

async function getGnodeCommands(): Promise<Record<string, Command>> {
  if (!_gnodeCommands) {
    const { gnodeCommands } = await import('./commands/index.js');
    _gnodeCommands = gnodeCommands;
  }
  return _gnodeCommands;
}

async function getGitCommands(): Promise<Record<string, Command>> {
  if (!_gitCommands) {
    const { gitCommands } = await import('./commands/index.js');
    _gitCommands = gitCommands;
  }
  return _gitCommands;
}

async function getGenerateCommands(): Promise<Record<string, Command>> {
  if (!_generateCommands) {
    const { generateCommands } = await import('./commands/index.js');
    _generateCommands = generateCommands;
  }
  return _generateCommands;
}

async function getInitCommands(): Promise<Record<string, Command>> {
  if (!_initCommands) {
    const { initCommands } = await import('./commands/index.js');
    _initCommands = initCommands;
  }
  return _initCommands;
}

async function getUtilityCommands(): Promise<Record<string, Command>> {
  if (!_utilityCommands) {
    const { utilityCommands } = await import('./commands/index.js');
    _utilityCommands = utilityCommands;
  }
  return _utilityCommands;
}

async function getDispatchCommands(): Promise<Record<string, Command>> {
  if (!_dispatchCommands) {
    const { dispatchCommands } = await import('./commands/index.js');
    _dispatchCommands = dispatchCommands;
  }
  return _dispatchCommands;
}

async function getDocsCommands(): Promise<Record<string, Command>> {
  if (!_docsCommands) {
    const { docsCommands } = await import('./commands/index.js');
    _docsCommands = docsCommands;
  }
  return _docsCommands;
}

async function getPlaygroundCommands(): Promise<Record<string, Command>> {
  if (!_playgroundCommands) {
    const { playgroundCommands } = await import('./commands/index.js');
    _playgroundCommands = playgroundCommands;
  }
  return _playgroundCommands;
}

async function getCookbookCommands(): Promise<Record<string, Command>> {
  if (!_cookbookCommands) {
    const { cookbookCommands } = await import('./commands/index.js');
    _cookbookCommands = cookbookCommands;
  }
  return _cookbookCommands;
}

async function getKitchenCommands(): Promise<Record<string, Command>> {
  if (!_kitchenCommands) {
    const { kitchenCommands } = await import('./commands/index.js');
    _kitchenCommands = kitchenCommands;
  }
  return _kitchenCommands;
}

async function getDesktopCommands(): Promise<Record<string, Command>> {
  if (!_desktopCommands) {
    const { desktopCommands } = await import('./commands/index.js');
    _desktopCommands = desktopCommands;
  }
  return _desktopCommands;
}

async function getSmrterCommands(): Promise<Record<string, Command>> {
  if (!_smrterCommands) {
    const { smrterCommands } = await import('./commands/index.js');
    _smrterCommands = smrterCommands;
  }
  return _smrterCommands;
}

async function getWorkbenchCommands(): Promise<Record<string, Command>> {
  if (!_workbenchCommands) {
    const { workbenchCommands } = await import('./commands/index.js');
    _workbenchCommands = workbenchCommands;
  }
  return _workbenchCommands;
}

export interface CLIConfig {
  name?: string;
  version?: string;
  description?: string;
  prompt?: boolean; // Enable interactive prompts
  colors?: boolean; // Enable colored output
}

export interface CLIContext {
  /** Trusted host-selected tenant; may be overridden explicitly by `--tenant` on local admin CLI invocations. */
  tenantId?: string;
  /** Trusted host opt-in to cross-tenant local admin CLI execution (`--all-tenants`). */
  allowCrossTenant?: boolean;
  db?: DatabaseInterface;
  /**
   * Opaque AI client passed through to collection/instance configs. The
   * concrete client type is owned by the consumer's runtime config, so it is
   * only ever truthiness-checked and forwarded here.
   */
  ai?: unknown;
  user?: {
    id: string;
    roles?: string[];
  };
  /** Timing data for --timing flag */
  timing?: Record<string, number>;
}

/**
 * Loosely-typed bag of parsed CLI options for a single command invocation.
 * `parseCliArgs` yields `Record<string, unknown>`-shaped option values
 * (strings for `type: 'string'`, booleans for `type: 'boolean'`); handlers
 * narrow individual keys as needed.
 */
type CliOptions = Record<string, unknown>;

/**
 * Subset of a registry method definition consumed by the CLI generator when
 * mapping method parameters onto CLI options and call arguments. Mirrors the
 * `methods`/`getAllMethods()` manifest shape from `@happyvertical/smrt-core`.
 */
interface CliMethodDefinition {
  isPublic?: boolean;
  description?: string;
  parameters?: Array<{
    name: string;
    type?: string;
    optional?: boolean;
    default?: unknown;
  }>;
}

export interface CLIOptionConfig extends OptionConfig {
  /** Collect every occurrence of this string option in argv order. */
  multiple?: boolean;
}

// Preserve the shared Command contract while allowing SMRT commands to opt a
// string option into repeatable parsing. @happyvertical/utils currently keeps
// only the final occurrence, so the local wrapper below restores the complete
// argv selection for explicitly repeatable options.
export interface CLICommand extends Omit<Command, 'options'> {
  runtimeModel?: RuntimeExposureModel;
  options?: Record<string, CLIOptionConfig>;
}

function collectRepeatableOptionValues(
  argv: string[],
  optionName: string,
): string[] {
  const flag = `--${optionName}`;
  const inlinePrefix = `${flag}=`;
  const values: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === '--') {
      break;
    }

    if (token.startsWith(inlinePrefix)) {
      values.push(token.slice(inlinePrefix.length));
      continue;
    }

    if (token !== flag) {
      continue;
    }

    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) {
      throw new Error(`Option ${flag} requires a value`);
    }

    values.push(value);
    index += 1;
  }

  return values;
}

/**
 * Option name a subcommand may declare that collides with a global CLI flag.
 *
 * `parseCliArgs` dispatches to the built-in `version` command whenever
 * `--version` appears anywhere in argv, so `smrt generate-mcp --version 0.1.0`
 * never reached the subcommand and exited without generating anything (#2279).
 * Only `--version` is rescoped: `--help` after a subcommand still prints help,
 * which is what someone typing it wants.
 */
const SCOPED_GLOBAL_FLAG = 'version';

/**
 * Private option name the scoped flag is parsed under. Renaming the token is
 * what keeps `parseCliArgs` from intercepting it; the value is mapped back onto
 * the declared name before any handler sees it.
 */
const SCOPED_GLOBAL_FLAG_ALIAS = 'smrt-scoped-version';

/**
 * Index of the first real argument, mirroring the node/script-path stripping
 * `parseCliArgs` does. The CLI entry point passes `process.argv.slice(2)`, but
 * the shared parser also accepts a full `process.argv`, and this wrapper must
 * read the same tokens the parser will.
 */
function firstArgumentIndex(argv: string[]): number {
  let index = 0;
  if (argv.length > index && basename(argv[index]) === 'node') {
    index += 1;
  }
  if (argv.length > index && argv[index].endsWith('.js')) {
    index += 1;
  }
  return index;
}

/**
 * Resolve the command a plain argv addresses, mirroring the multi-word command
 * matching in `parseCliArgs` (up to three leading words, names or aliases).
 *
 * @returns The matched command, if any, and how many leading argv tokens it consumed
 */
function matchLeadingCommand(
  argv: string[],
  commands: CLICommand[],
  builtInCommands: Record<string, CLICommand>,
): { command?: CLICommand; wordCount: number } {
  for (let width = Math.min(3, argv.length); width > 0; width -= 1) {
    const candidateName = argv.slice(0, width).join(' ');
    const found =
      builtInCommands[candidateName] ??
      commands.find(
        (candidate) =>
          candidate.name === candidateName ||
          candidate.aliases?.includes(candidateName),
      );
    if (found) {
      return { command: found, wordCount: width };
    }
  }

  return { wordCount: 0 };
}

/**
 * Rewrite a subcommand-scoped `--version` token to a private alias so the
 * shared parser routes it to the subcommand instead of the global version
 * command. Tokens before the subcommand — and a bare `smrt --version` — are
 * left alone, so the global flag still wins when it is used globally.
 *
 * @returns Rewritten argv and the matched command, or `null` when nothing applies
 */
function rescopeGlobalFlag(
  argv: string[],
  commands: CLICommand[],
  builtInCommands: Record<string, CLICommand>,
): { argv: string[]; command?: CLICommand } | null {
  const start = firstArgumentIndex(argv);
  const leading = argv[start];
  if (!leading || leading.startsWith('-')) {
    return null;
  }

  const flag = `--${SCOPED_GLOBAL_FLAG}`;
  const inlinePrefix = `${flag}=`;
  const aliasFlag = `--${SCOPED_GLOBAL_FLAG_ALIAS}`;
  const { command, wordCount } = matchLeadingCommand(
    argv.slice(start),
    commands,
    builtInCommands,
  );
  // An unmatched leading token is still a command request: the built-in command
  // map is loaded lazily, so the first parse pass sees object commands only.
  const firstOptionIndex = start + Math.max(wordCount, 1);

  // The built-in `version` command aliases `-v`, so `parseCliArgs` swallows a
  // `-v` after a subcommand too (#2942). Route it to the long option of a
  // subcommand that declares `short: 'v'` (e.g. `--verbose`).
  const shortVOption = Object.entries(command?.options ?? {}).find(
    ([name, option]) => option.short === 'v' && name !== SCOPED_GLOBAL_FLAG,
  )?.[0];

  let rewritten = false;
  const rescoped = [...argv];
  for (let index = firstOptionIndex; index < rescoped.length; index += 1) {
    const token = rescoped[index];
    // Everything past `--` is positional, so it keeps whatever meaning the
    // shared parser already gives it.
    if (token === '--') {
      break;
    }
    if (token === '-v' && shortVOption) {
      rescoped[index] = `--${shortVOption}`;
      rewritten = true;
      continue;
    }
    if (token === flag) {
      rescoped[index] = aliasFlag;
      rewritten = true;
      continue;
    }
    if (token.startsWith(inlinePrefix)) {
      rescoped[index] = `${aliasFlag}=${token.slice(inlinePrefix.length)}`;
      rewritten = true;
    }
  }

  return rewritten ? { argv: rescoped, command } : null;
}

/**
 * Swap a matched command's declared `version` option for the private alias the
 * rescoped token is parsed under, so its type, default, and short flag still
 * apply. Commands that do not declare the option are returned untouched.
 */
function declareScopedGlobalFlag(
  command: CLICommand | undefined,
  commands: CLICommand[],
  builtInCommands: Record<string, CLICommand>,
): { commands: CLICommand[]; builtInCommands: Record<string, CLICommand> } {
  const declaredOptions = command?.options;
  const declared = declaredOptions?.[SCOPED_GLOBAL_FLAG];
  if (!command || !declaredOptions || !declared) {
    return { commands, builtInCommands };
  }

  const { [SCOPED_GLOBAL_FLAG]: _replaced, ...otherOptions } = declaredOptions;
  const rewrittenCommand: CLICommand = {
    ...command,
    options: {
      ...otherOptions,
      [SCOPED_GLOBAL_FLAG_ALIAS]: { ...declared },
    },
  };

  return {
    commands: commands.map((candidate) =>
      candidate === command ? rewrittenCommand : candidate,
    ),
    builtInCommands: Object.fromEntries(
      Object.entries(builtInCommands).map(([name, candidate]) => [
        name,
        candidate === command ? rewrittenCommand : candidate,
      ]),
    ),
  };
}

/**
 * Parse one command while preserving every occurrence of options marked
 * `multiple`, and while letting a subcommand's own options win over the
 * global flags the shared parser intercepts. Everything else retains the
 * shared SDK parser behavior.
 */
export function parseCliCommandArgs(
  argv: string[],
  commands: CLICommand[],
  builtInCommands: Record<string, CLICommand> = {},
): ParsedArgs {
  const rescoped = rescopeGlobalFlag(argv, commands, builtInCommands);
  let parsed: ParsedArgs;

  if (rescoped) {
    const declared = declareScopedGlobalFlag(
      rescoped.command,
      commands,
      builtInCommands,
    );
    parsed = parseCliArgs(
      rescoped.argv,
      declared.commands,
      declared.builtInCommands,
    );
    if (SCOPED_GLOBAL_FLAG_ALIAS in parsed.options) {
      parsed.options[SCOPED_GLOBAL_FLAG] =
        parsed.options[SCOPED_GLOBAL_FLAG_ALIAS];
      delete parsed.options[SCOPED_GLOBAL_FLAG_ALIAS];
    }
  } else {
    parsed = parseCliArgs(argv, commands, builtInCommands);
  }

  const command = parsed.command
    ? (builtInCommands[parsed.command] ??
      commands.find(
        (candidate) =>
          candidate.name === parsed.command ||
          candidate.aliases?.includes(parsed.command as string),
      ))
    : undefined;

  if (!command?.options) {
    return parsed;
  }

  for (const [name, option] of Object.entries(command.options)) {
    if (!option.multiple) {
      continue;
    }

    const values = collectRepeatableOptionValues(argv, name);
    if (values.length > 0) {
      parsed.options[name] = values;
    }
  }

  return parsed;
}

// Re-export ParsedArgs from utils
export type { ParsedArgs } from '@happyvertical/utils';

/**
 * Generate CLI commands for smrt objects
 */
export class CLIGenerator {
  private config: CLIConfig;
  private context: CLIContext;
  private collections = new Map<string, SmrtCollection<SmrtObject>>();
  private commandCache: CLICommand[] | null = null;
  /** Lazy-loaded cache for object commands (key: objectName lowercase) */
  private objectCommandsCache = new Map<string, CLICommand[]>();
  private objectCommandsGeneration = -1;
  /** Set of registered object names (lowercase) for quick lookup */
  private registeredObjectNames: Set<string> | null = null;
  /** Whether manifest/classes have been loaded */
  private manifestLoaded = false;

  constructor(config: CLIConfig = {}, context: CLIContext = {}) {
    this.config = {
      name: 'smrt',
      version: CLI_VERSION,
      description: 'Admin CLI for smrt objects',
      prompt: true,
      colors: true,
      ...config,
    };
    this.context = context;
  }

  /**
   * Check if running in test environment
   */
  private isTestMode(): boolean {
    // Vitest/Jest inject `it`/`describe` as globals; probe them structurally
    // without asserting their full type surface.
    const testGlobals = global as unknown as {
      it?: unknown;
      describe?: unknown;
    };
    return (
      process.env.NODE_ENV === 'test' ||
      process.env.VITEST === 'true' ||
      typeof testGlobals.it === 'function' ||
      typeof testGlobals.describe === 'function'
    );
  }

  /**
   * Check if a type string represents an inline object type parameter
   * e.g., "{ meetingId?: string; limit?: number }"
   *
   * Note: Only supports single-level nested braces. Deeply nested types
   * like "{ config: { nested: { deep: string } } }" are not fully supported.
   */
  private isObjectTypeParameter(typeStr: string): boolean {
    return (
      typeStr.includes('{') && typeStr.includes('}') && typeStr.includes(':')
    );
  }

  /**
   * Try to load user's compiled classes for runtime execution
   *
   * Loads both local classes (from project entry point) and external classes
   * (from packages in .smrt/manifest.json) to enable full CLI functionality.
   */
  private async tryLoadUserClasses(): Promise<void> {
    const verbose =
      process.env.SMRT_VERBOSE === 'true' ||
      process.env.DEBUG?.includes('smrt');

    if (verbose) {
      console.log('[CLI] tryLoadUserClasses() called');
    }
    // 1. Load local classes (existing code)
    // Wrap in try/catch so failures don't prevent loading external classes
    try {
      if (verbose) {
        console.log('[CLI] Loading local classes...');
      }
      await this.loadLocalClasses();
    } catch (localError) {
      if (verbose) {
        console.log(
          '[CLI] Local class loading failed (this is OK if using external packages only):',
          localError instanceof Error ? localError.message : 'Unknown error',
        );
      }
    }

    // 2. Load classes from external packages
    if (verbose) {
      console.log('[CLI] Loading external classes...');
    }
    await this.loadExternalClasses();

    const { getPackageConfig } = await import('@happyvertical/smrt-config');
    const { DEFAULT_CLI_CONFIG } = await import('./config.js');
    const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

    const registeredCount = ObjectRegistry.getAllClasses().size;
    if (verbose || config.verbose) {
      console.log(`[CLI] Successfully loaded ${registeredCount} SMRT objects`);
    }
  }

  /**
   * Load classes from local project entry point
   *
   * Entry point discovery order:
   * 1. smrt.config.js: packages.cli.entryPoint (explicit override)
   * 2. package.json: exports['.'] or main field
   * 3. Fallback: ./dist/index.js
   */
  private async loadLocalClasses(): Promise<void> {
    const { getPackageConfig } = await import('@happyvertical/smrt-config');
    const { DEFAULT_CLI_CONFIG } = await import('./config.js');
    const fs = await import('node:fs');
    const path = await import('node:path');

    const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

    // Determine entry point
    let entryPoint: string | null = config.entryPoint;

    if (!entryPoint) {
      try {
        const packageJsonPath = path.resolve(process.cwd(), 'package.json');
        if (fs.existsSync(packageJsonPath)) {
          const packageJson = JSON.parse(
            fs.readFileSync(packageJsonPath, 'utf-8'),
          );

          entryPoint =
            packageJson.exports?.['.']?.import ||
            packageJson.exports?.['.'] ||
            packageJson.main ||
            './dist/index.js';

          if (config.verbose) {
            console.log(
              `[CLI] Detected entry point from package.json: ${entryPoint}`,
            );
          }
        }
      } catch {
        entryPoint = './dist/index.js';
      }
    }

    if (!entryPoint) {
      entryPoint = './dist/index.js';
    }

    const fullPath = path.resolve(process.cwd(), entryPoint);

    if (!fs.existsSync(fullPath)) {
      if (config.verbose) {
        console.log(`[CLI] Entry point not found: ${fullPath}`);
      }
      return;
    }

    if (config.verbose) {
      console.log(`[CLI] Loading local SMRT classes from ${entryPoint}...`);
    }

    const fileUrl = `file://${fullPath}`;
    const importedModule = await import(fileUrl);

    // Register collections from exports. A SmrtCollection subclass carries a
    // static `_itemClass` pointing at the item constructor it manages.
    type CollectionConstructor = (new (
      options: SmrtCollectionOptions,
    ) => SmrtCollection<SmrtObject>) & {
      _itemClass?: { SMRT_TABLE_NAME?: string; name: string };
    };
    for (const [exportName, exportValue] of Object.entries(importedModule)) {
      if (exportValue && typeof exportValue === 'function') {
        const itemClass = (exportValue as CollectionConstructor)._itemClass;
        if (itemClass) {
          const tableName =
            itemClass.SMRT_TABLE_NAME || itemClass.name.toLowerCase();
          const existing = ObjectRegistry.getClass(tableName);
          if (existing && !existing.collectionConstructor) {
            ObjectRegistry.registerCollection(
              tableName,
              exportValue as CollectionConstructor,
            );
            if (config.verbose) {
              console.log(`[CLI] Registered local collection ${exportName}`);
            }
          }
        }
      }
    }
  }

  /**
   * Load classes from external packages
   *
   * Imports the auto-generated .smrt/register.js file which contains
   * static imports and registrations for all external SMRT objects.
   *
   * This file is generated by the consumer plugin during build.
   */
  private async loadExternalClasses(): Promise<void> {
    const { getPackageConfig } = await import('@happyvertical/smrt-config');
    const { DEFAULT_CLI_CONFIG } = await import('./config.js');
    const { loadLocalTestManifestSync } = await import(
      '@happyvertical/smrt-core/manifest'
    );
    const fs = await import('node:fs');
    const path = await import('node:path');

    const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

    // CRITICAL: Load manifest BEFORE importing register.js
    // This ensures ObjectRegistry.register() can find manifest entries
    // and load method definitions during registration
    loadLocalTestManifestSync();

    // Check for generated registration file
    const registerPath = path.join(process.cwd(), '.smrt', 'register.js');

    if (!fs.existsSync(registerPath)) {
      // Always show this warning (not just verbose) since it affects custom
      // commands. It goes to stderr: stdout is command output (`--json`) and,
      // for `smrt kitchen mcp`, the protocol stream.
      console.warn(
        '[CLI] No .smrt/register.js found - custom commands may not work',
      );
      console.warn('      Run "npm run build" to generate class registrations');
      return;
    }

    try {
      // Import generated registration file
      // This executes the module, which registers all objects
      const fileUrl = `file://${registerPath}`;
      await import(fileUrl);

      if (config.verbose) {
        const count = ObjectRegistry.getAllClasses().size;
        console.log(`[CLI] Loaded ${count} objects from .smrt/register.js`);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      console.error(`\n❌ Failed to load .smrt/register.js: ${msg}`);
      console.error(
        '\nThis usually means an installed package has non-Node.js exports (e.g., .svelte files).',
      );
      console.error('Fix the offending package, then re-run.\n');
      throw error;
    }
  }

  /**
   * Handle exits safely in test mode
   */
  private vaultRefusal?: { code: string; publicMessage: string };

  private isJsonOutputMode(options?: CliOptions): boolean {
    return options?.json === true || options?.format === 'json';
  }

  private isStructuredJsonErrorMessage(message: string): boolean {
    if (!message.startsWith('{')) return false;
    try {
      const parsed = JSON.parse(message) as { ok?: unknown; code?: unknown };
      return parsed.ok === false && typeof parsed.code === 'string';
    } catch {
      return false;
    }
  }

  private formatCommandFailure(error: unknown, options?: CliOptions): string {
    if (
      error instanceof Error &&
      this.isStructuredJsonErrorMessage(error.message)
    ) {
      return error.message;
    }
    if (this.isJsonOutputMode(options)) {
      return JSON.stringify(toTransportErrorEnvelope(error));
    }
    return error instanceof Error ? error.message : 'Unknown error';
  }

  private createOutputSpinner(
    text: string,
    options?: CliOptions,
  ): {
    succeed: (text?: string) => void;
    fail: (text?: string) => void;
  } {
    if (this.isJsonOutputMode(options)) {
      return {
        succeed: () => {},
        fail: () => {},
      };
    }
    return this.createSpinner(text);
  }

  private inspectArgvTenantAndJson(argv: string[]): {
    explicitTenant: string | undefined;
    effectiveTenantId: string | undefined;
    invalidTenant: boolean;
    jsonRequested: boolean;
  } {
    let explicitTenant: string | undefined;
    let invalidTenant = false;
    let jsonRequested = false;

    for (let i = 0; i < argv.length; i++) {
      const token = argv[i];
      if (token === '--') break;
      if (token === '--json' || token === '--format=json') {
        jsonRequested = true;
        continue;
      }
      if (token === '--format') {
        if (argv[i + 1] === 'json') {
          jsonRequested = true;
          i++;
        }
        continue;
      }
      if (token === '--tenant') {
        const next = argv[i + 1];
        if (
          typeof next !== 'string' ||
          next === '--' ||
          next.startsWith('-') ||
          next.trim().length === 0
        ) {
          invalidTenant = true;
        } else {
          explicitTenant = next.trim();
          invalidTenant = false;
          i++;
        }
      } else if (token.startsWith('--tenant=')) {
        const value = token.slice('--tenant='.length).trim();
        if (value.length === 0) {
          invalidTenant = true;
        } else {
          explicitTenant = value;
          invalidTenant = false;
        }
      }
    }

    return {
      explicitTenant,
      effectiveTenantId: explicitTenant ?? this.context.tenantId,
      invalidTenant,
      jsonRequested,
    };
  }

  private isModelOrAncestorTenantScoped(targetClassName: string): boolean {
    if (ObjectRegistry.isTenantScoped(targetClassName)) {
      return true;
    }
    const chain = ObjectRegistry.getInheritanceChain(targetClassName);
    return chain.some((ancestor) => ObjectRegistry.isTenantScoped(ancestor));
  }

  private async ensureTenancyRunnerForCommand(
    targetClassName: string,
    explicitTenant: string | undefined,
    allowCrossTenant: boolean,
  ): Promise<void> {
    const globalRunner = globalThis as {
      __smrtTenantEntryPointRunner?: unknown;
    };
    if (globalRunner.__smrtTenantEntryPointRunner === undefined) {
      let tenancy:
        | {
            enableTenancy?: () => void;
            isTenancyEnabled?: () => boolean;
          }
        | undefined;
      try {
        tenancy = await importConsumerPackage(
          '@happyvertical/smrt-tenancy',
          process.cwd(),
        );
      } catch {
        try {
          tenancy = (await importOptionalDependency(
            '@happyvertical/smrt-tenancy',
            'Install @happyvertical/smrt-tenancy to enforce CLI tenant scoping.',
          )) as typeof tenancy;
        } catch {
          // Handled fail-closed below when the model or flags require tenancy.
        }
      }
      if (
        typeof tenancy?.enableTenancy === 'function' &&
        tenancy.isTenancyEnabled?.() !== true
      ) {
        tenancy.enableTenancy();
      }
    }
    if (globalRunner.__smrtTenantEntryPointRunner === undefined) {
      const requiresTenancy =
        explicitTenant !== undefined ||
        allowCrossTenant ||
        this.isModelOrAncestorTenantScoped(targetClassName);
      if (requiresTenancy) {
        throw Object.assign(
          new Error(
            `Tenant context required for ${targetClassName}. Install @happyvertical/smrt-tenancy and pass --tenant <id> or --all-tenants.`,
          ),
          {
            code: 'TENANT_CONTEXT_REQUIRED',
            status: 403,
            publicMessage:
              'Tenant context required. Install @happyvertical/smrt-tenancy and pass --tenant <id> or --all-tenants.',
          },
        );
      }
    }
  }

  private exitWithError(message: string, code = 1): void {
    // A refused write is reported structured, with its own exit code.
    if (this.vaultRefusal) {
      const refusal = this.vaultRefusal;
      this.vaultRefusal = undefined;
      message = JSON.stringify({
        ok: false,
        code: refusal.code,
        message: refusal.publicMessage,
      });
      code = VAULT_EXIT_CODES[refusal.code] ?? 1;
    }
    if (this.isTestMode()) {
      throw new Error(message);
    }
    console.error(message);
    process.exit(code);
  }

  /**
   * Generate CLI handler function
   */
  generateHandler(): (argv: string[]) => Promise<void> {
    return async (argv: string[]) => {
      // Generate commands (async to load user classes)
      const commands = await this.generateCommands();

      // Preprocess argv to support space-separated object commands
      // Converts: smrt council list → smrt council:list
      // Converts: smrt council get abc-123 → smrt council:get abc-123
      const processedArgv = this.preprocessObjectCommands(argv, commands);

      // Parse args first without built-in commands to avoid loading them unnecessarily
      const parsed = parseCliCommandArgs(processedArgv, commands, {});
      await this.executeCommand(parsed, commands, processedArgv);
    };
  }

  /**
   * Preprocess argv to support space-separated object commands
   *
   * Converts: ['council', 'list'] → ['council:list']
   * Converts: ['council', 'get', 'abc-123'] → ['council:get', 'abc-123']
   *
   * This enables users to type:
   *   smrt council list
   *   smrt council get abc-123
   *   smrt council analyze abc-123 --depth 3
   *
   * Instead of:
   *   smrt council:list
   *   smrt council:get abc-123
   */
  private preprocessObjectCommands(
    argv: string[],
    commands: CLICommand[],
  ): string[] {
    if (argv.length < 2) return argv;

    const firstArg = argv[0];
    const secondArg = argv[1];

    // Skip if first arg is already a colon-separated command or a built-in package management verb
    if (firstArg.includes(':') || firstArg === 'add' || firstArg === 'remove') {
      return argv;
    }

    // Skip if first arg looks like an option
    if (firstArg.startsWith('-')) return argv;

    // Skip if second arg looks like an option
    if (secondArg.startsWith('-')) return argv;

    // Check if combining first two args would match a command
    const combinedCommand = `${firstArg}:${secondArg}`;
    const matchesCommand = commands.some(
      (cmd) =>
        cmd.name === combinedCommand || cmd.aliases?.includes(combinedCommand),
    );

    if (matchesCommand) {
      // Convert space-separated to colon-separated
      return [combinedCommand, ...argv.slice(2)];
    }

    const knownBuiltInNamespaces = new Set([
      'dispatch',
      'docs',
      'git',
      'playground',
      'workbench',
    ]);

    if (knownBuiltInNamespaces.has(firstArg)) {
      return [combinedCommand, ...argv.slice(2)];
    }

    // Also check if first arg is a known object name (for dynamic discovery)
    // This handles cases where manifest-discovered objects might not have
    // all their commands in the static command list yet
    const registeredClasses = ObjectRegistry.getAllClasses();
    // Issue #951: Match by simple name (info.name), not the qualified map key
    const isKnownObject = Array.from(registeredClasses.values()).some(
      (info) => (info.name || '').toLowerCase() === firstArg.toLowerCase(),
    );

    if (isKnownObject) {
      // First arg is a known object, assume second is a method
      return [combinedCommand, ...argv.slice(2)];
    }

    return argv;
  }

  /**
   * Ensure manifest and user classes are loaded.
   * This is the minimum required work before any command can be executed.
   * Separated from command generation to enable lazy command loading.
   */
  private async ensureManifestLoaded(): Promise<void> {
    if (this.manifestLoaded) {
      return;
    }

    const timing = this.context.timing;
    const verbose =
      process.env.SMRT_VERBOSE === 'true' ||
      process.env.DEBUG?.includes('smrt');

    // Load local project manifest
    const manifest = loadLocalTestManifestSync();
    if (verbose) {
      console.log(
        '[CLI] Manifest loaded:',
        manifest
          ? `${Object.keys(manifest.objects || {}).length} objects`
          : 'null',
      );
    }

    if (manifest?.objects) {
      // Register objects from manifest
      for (const [name, objectDef] of Object.entries(manifest.objects)) {
        ObjectRegistry.registerFromManifest(
          name,
          objectDef,
          resolveManifestEntryPackageName(
            name,
            objectDef,
            manifest.packageName,
          ),
        );
      }
    }

    // Load actual compiled classes for runtime execution
    const classLoadStart = timing ? performance.now() : 0;
    await this.tryLoadUserClasses();
    if (timing) {
      timing.classLoading = performance.now() - classLoadStart;
    }

    // Build set of registered object names for quick lookup
    // Issue #951: Use simple names (info.name), not qualified map keys
    const registeredClasses = ObjectRegistry.getAllClasses();
    this.registeredObjectNames = new Set(
      Array.from(registeredClasses.values()).map((info) =>
        (info.name || '').toLowerCase(),
      ),
    );

    this.manifestLoaded = true;
  }

  /**
   * Get commands for a specific object (lazy generation with caching)
   */
  private async getObjectCommandsLazy(
    objectName: string,
    effectiveTenantId: string | undefined = this.context.tenantId,
  ): Promise<CLICommand[]> {
    const lowerName = objectName.toLowerCase();
    const cacheKey = `${lowerName}\0${effectiveTenantId ?? ''}`;
    const generation = ObjectRegistry.getGeneration();
    if (this.objectCommandsGeneration !== generation) {
      this.objectCommandsCache.clear();
      this.objectCommandsGeneration = generation;
    }

    // Return cached commands if available
    const cachedCommands = this.objectCommandsCache.get(cacheKey);
    // Live create choices can change without a registry generation change.
    if (cachedCommands && !hasRuntimeExposureGate()) return cachedCommands;

    // Find the actual registered class (may have different casing)
    // Issue #951: Match by simple name (info.name), not the qualified map key
    const registeredClasses = ObjectRegistry.getAllClasses();
    let actualName: string | undefined;
    let matchedKey: string | undefined;
    for (const [key, info] of registeredClasses) {
      if ((info.name || key).toLowerCase() === lowerName) {
        actualName = info.name || key;
        matchedKey = key;
        break;
      }
    }

    if (!actualName || !matchedKey) {
      return [];
    }

    // Generate commands for this object using simple name
    const classInfo = registeredClasses.get(matchedKey);
    const commands = await this.generateObjectCommands(
      actualName,
      classInfo,
      effectiveTenantId,
    );

    // Metadata loading during generation can itself advance the registry.
    this.objectCommandsGeneration = ObjectRegistry.getGeneration();
    // Cache the commands
    this.objectCommandsCache.set(cacheKey, commands);

    if (!hasRuntimeExposureGate()) return commands;
    return commands.filter((command) =>
      isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(
          command.runtimeModel?.qualifiedName ?? objectName,
        ),
        {
          surface: 'cli',
          tenantId: effectiveTenantId,
        },
      ),
    );
  }

  /**
   * Find an object command by name (lazy lookup)
   */
  private async findObjectCommand(
    commandName: string,
    effectiveTenantId: string | undefined = this.context.tenantId,
  ): Promise<CLICommand | undefined> {
    // Parse command name to extract object name
    // Format: objectname:action (e.g., council:list, event:get)
    const colonIndex = commandName.indexOf(':');
    if (colonIndex === -1) {
      return undefined;
    }

    const objectName = commandName.slice(0, colonIndex);

    // Ensure manifest is loaded so we know what objects exist
    await this.ensureManifestLoaded();

    // Get commands for this object (lazy generation)
    const objectCommands = await this.getObjectCommandsLazy(
      objectName,
      effectiveTenantId,
    );

    // Find the specific command
    return objectCommands.find(
      (cmd) => cmd.name === commandName || cmd.aliases?.includes(commandName),
    );
  }

  /**
   * Generate all CLI commands
   *
   * NOTE: Object commands are now loaded LAZILY for better startup performance.
   * This method only generates utility commands upfront. Object commands are
   * generated on-demand when executeCommand() looks for them.
   *
   * For full command list (e.g., help display), use generateAllCommands().
   */
  private async generateCommands(): Promise<CLICommand[]> {
    const timing = this.context.timing;
    const verbose =
      process.env.SMRT_VERBOSE === 'true' ||
      process.env.DEBUG?.includes('smrt');

    // Return cached commands if already generated (prevents duplicate execution)
    if (this.commandCache) {
      if (verbose) {
        console.log('[CLI] generateCommands() returning cached commands');
      }
      return this.commandCache;
    }

    if (verbose) {
      console.log('[CLI] generateCommands() starting (lazy mode)');
    }

    // Ensure manifest and classes are loaded
    await this.ensureManifestLoaded();

    // Start timing AFTER class loading to measure only command generation
    const commandGenStart = timing ? performance.now() : 0;

    // Only generate utility commands upfront (small fixed set)
    // Object commands are generated lazily when needed
    const commands: CLICommand[] = [];
    const commandNames = new Set<string>();

    // Add utility commands (with duplicate detection)
    for (const cmd of this.generateUtilityCommands()) {
      if (commandNames.has(cmd.name)) {
        if (verbose) {
          console.warn(`[CLI] Skipping duplicate utility command: ${cmd.name}`);
        }
        continue;
      }
      commandNames.add(cmd.name);
      commands.push(cmd);
    }

    // Record timing
    if (timing) {
      timing.commandGen = performance.now() - commandGenStart;
    }

    // Cache the commands to prevent duplicate generation
    this.commandCache = commands;
    return commands;
  }

  /**
   * Generate ALL commands including lazy-loaded object commands.
   * Used for help display where we need the complete list.
   */
  private async generateAllCommands(): Promise<CLICommand[]> {
    const verbose =
      process.env.SMRT_VERBOSE === 'true' ||
      process.env.DEBUG?.includes('smrt');

    if (verbose) {
      console.log('[CLI] generateAllCommands() - loading all object commands');
    }

    // Ensure manifest and classes are loaded
    await this.ensureManifestLoaded();

    // Start with utility commands
    const allCommands: CLICommand[] = [];
    const commandNames = new Set<string>();

    // Add utility commands first
    for (const cmd of this.generateUtilityCommands()) {
      if (!commandNames.has(cmd.name)) {
        commandNames.add(cmd.name);
        allCommands.push(cmd);
      }
    }

    // Generate all object commands
    // Issue #951: Use simple name for command lookup
    const registeredClasses = ObjectRegistry.getAllClasses();
    for (const [_key, classInfo] of registeredClasses) {
      const objectCommands = await this.getObjectCommandsLazy(
        classInfo.name || _key,
      );
      for (const cmd of objectCommands) {
        if (!commandNames.has(cmd.name)) {
          commandNames.add(cmd.name);
          allCommands.push(cmd);
        }
      }
    }

    return allCommands;
  }

  /**
   * Generate CRUD commands for a specific object
   */
  private async generateObjectCommands(
    objectName: string,
    _classInfo: ReturnType<typeof ObjectRegistry.getClass>,
    effectiveTenantId: string | undefined = this.context.tenantId,
  ): Promise<CLICommand[]> {
    const commands: CLICommand[] = [];
    const lowerName = objectName.toLowerCase();

    // The framework's own abstract base classes (SmrtObject,
    // SmrtCollection, ...) are scaffolding, not resources — never expose an
    // `objectname:list`/`:create`/... command for them, regardless of
    // config (#2642).
    if (isFrameworkBaseClass(objectName, _classInfo?.packageName)) {
      return commands;
    }

    const config = ObjectRegistry.getConfig(objectName);
    const cliConfig = config.cli;

    // Skip if CLI is disabled
    if (cliConfig === false) return commands;

    // Check included/excluded commands
    const excluded =
      (typeof cliConfig === 'object' ? cliConfig.exclude : []) || [];
    const included = typeof cliConfig === 'object' ? cliConfig.include : null;

    const shouldInclude = (
      command: 'list' | 'get' | 'create' | 'update' | 'delete',
    ) => {
      if (config.abstract && command !== 'list' && command !== 'get')
        return false;
      if (included && !included.includes(command)) return false;
      if (excluded.includes(command)) return false;
      return true;
    };

    // LIST command
    if (shouldInclude('list')) {
      commands.push({
        name: `${lowerName}:list`,
        description: `List ${objectName} objects`,
        aliases: [`${lowerName}:ls`],
        options: {
          limit: {
            type: 'string',
            description: 'limit number of results',
            default: '50',
            short: 'l',
          },
          offset: {
            type: 'string',
            description: 'offset for pagination',
            default: '0',
            short: 'o',
          },
          'order-by': { type: 'string', description: 'field to order by' },
          where: { type: 'string', description: 'filter conditions as JSON' },
          format: {
            type: 'string',
            description: 'output format (table|json)',
            default: 'table',
          },
        },
        handler: async (_args, options) => {
          await this.handleList(objectName, options);
        },
      });
    }

    // GET command
    if (shouldInclude('get')) {
      commands.push({
        name: `${lowerName}:get`,
        description: `Get ${objectName} by ID or slug`,
        aliases: [`${lowerName}:show`],
        args: ['id'],
        options: {
          format: {
            type: 'string',
            description: 'output format (json|yaml)',
            default: 'json',
          },
        },
        handler: async (args, options) => {
          await this.handleGet(objectName, args[0], options);
        },
      });
    }

    // CREATE command
    if (shouldInclude('create')) {
      const options: Record<string, OptionConfig> = {
        interactive: {
          type: 'boolean',
          description: 'interactive mode with prompts',
        },
        'from-file': { type: 'string', description: 'create from JSON file' },
      };

      const targets = ObjectRegistry.getCreateTargets(objectName, {
        surface: 'cli',
        tenantId: effectiveTenantId,
      });
      // Only subtypes whose own `cli` surface opens create are offered.
      const subtypes = targets.subtypes.filter((target) =>
        isCreateOpenOnSurface(target.name, 'cli'),
      );
      if (targets.polymorphic) {
        options.createType = {
          type: 'string',
          description:
            'createType target: ' +
            [targets.base, ...subtypes]
              .map((target) => `${target.name} (${target.label})`)
              .join(', '),
        };
      }
      // Include subtype fields so an explicit create type can receive its own input.
      const fields = new Map(
        [targets.base, ...subtypes].flatMap((target) => [
          ...ObjectRegistry.getFields(target.name),
          ...Object.entries(ObjectRegistry.getWriteThroughFields(target.name)),
        ]),
      );
      for (const [fieldName, field] of fields) {
        const optionName = fieldName.replace(/_/g, '-');
        const description =
          (field as { options?: { description?: string } }).options
            ?.description ||
          field.description ||
          `${objectName} ${fieldName}`;
        options[optionName] = { type: 'string', description };
      }

      commands.push({
        name: `${lowerName}:create`,
        description: `Create new ${objectName}`,
        aliases: [`${lowerName}:new`],
        options,
        handler: async (_args, options) => {
          await this.handleCreate(objectName, options);
        },
      });
    }

    // UPDATE command
    if (shouldInclude('update')) {
      const options: Record<string, OptionConfig> = {
        interactive: {
          type: 'boolean',
          description: 'interactive mode with prompts',
        },
        'from-file': { type: 'string', description: 'update from JSON file' },
      };

      // Add field options
      const fields = new Map([
        ...ObjectRegistry.getFields(objectName),
        ...Object.entries(ObjectRegistry.getWriteThroughFields(objectName)),
      ]);
      for (const [fieldName, field] of fields) {
        const optionName = fieldName.replace(/_/g, '-');
        const description =
          (field as { options?: { description?: string } }).options
            ?.description ||
          field.description ||
          `${objectName} ${fieldName}`;
        options[optionName] = { type: 'string', description };
      }

      commands.push({
        name: `${lowerName}:update`,
        description: `Update ${objectName}`,
        aliases: [`${lowerName}:edit`],
        args: ['id'],
        options,
        handler: async (args, options) => {
          await this.handleUpdate(objectName, args[0], options);
        },
      });
    }

    // DELETE command
    if (shouldInclude('delete')) {
      commands.push({
        name: `${lowerName}:delete`,
        description: `Delete ${objectName}`,
        aliases: [`${lowerName}:rm`],
        args: ['id'],
        options: {
          force: { type: 'boolean', description: 'skip confirmation prompt' },
        },
        handler: async (args, options) => {
          await this.handleDelete(objectName, args[0], options);
        },
      });
    }

    // Abstract resources expose reads only, even when a custom method was
    // explicitly included or the manifest predates abstract normalization.
    if (config.abstract) return commands;

    // CUSTOM METHODS - discover from manifest (including inherited methods)
    const methods = await ObjectRegistry.getAllMethods(objectName);

    // Check if include list contains any custom method names (indicates strict mode).
    // A collection class's include list is always the complete allowlist, as
    // on MCP and REST: a collection inherits its model's include list as CRUD
    // verbs only, and its own methods must stay closed until it lists them.
    const hasCustomMethodsInInclude =
      included?.some((item) => !isCrudOperation(item)) ||
      (Array.isArray(included) && ObjectRegistry.isCollectionClass(objectName));

    // Every name a caller can already type for this object, taken from the
    // CRUD commands actually pushed above — their names AND their aliases,
    // because `findObjectCommand` matches both. Derived rather than re-listed
    // so it cannot drift from the aliases declared at those push sites, and so
    // a verb excluded by config reserves nothing (#2646, #2648).
    const reservedCommandNames = new Set(
      commands.flatMap((command) => [command.name, ...(command.aliases ?? [])]),
    );

    for (const [methodName, methodDef] of methods as Map<
      string,
      CliMethodDefinition
    >) {
      // Check if method should be included in CLI
      const shouldIncludeMethod = () => {
        // `evaluate` is newly added core lifecycle infrastructure and must not
        // acquire a CLI transport merely because a subclass overrides it.
        // Keep the established CLI behavior for older lifecycle names.
        if (methodName === 'evaluate') return false;
        // A method sharing an EMITTED CRUD command's name is not a custom
        // action — pushing one would add a second `${lowerName}:${name}` that
        // `objectCommands.find` (first match wins) can never reach (#2646),
        // including via an alias such as `edit` for `update` (#2648).
        //
        // The set holds only what was actually pushed, so a verb the config
        // excluded reserves nothing: with `include: ['list', 'get']` neither
        // `create()` nor `edit()` collides, and both stay reachable.
        if (reservedCommandNames.has(`${lowerName}:${methodName}`)) {
          return false;
        }

        // Skip if not public (private/protected methods shouldn't be in CLI)
        if (!methodDef.isPublic) return false;

        // Always respect exclude list
        if (excluded.includes(methodName)) return false;

        // If include list has custom methods, use strict mode (only show what's in include)
        if (
          hasCustomMethodsInInclude &&
          included &&
          !included.includes(methodName)
        ) {
          return false;
        }

        // Otherwise, show custom methods by default (even if include only has CRUD ops)
        // This allows: cli: { include: ['list', 'get'] } to show list + get + all custom methods
        return true;
      };

      if (!shouldIncludeMethod()) continue;

      // Build options from method parameters
      const methodOptions: Record<string, OptionConfig> = {
        json: {
          type: 'boolean',
          description: 'Output as JSON only (suppress other output)',
        },
      };

      // Map method parameters to CLI options
      // Handles both flat params and object params like { meetingId?: string; limit?: number }
      // Note: Only supports single-level nested braces in type definitions
      for (const param of methodDef.parameters || []) {
        // Check if param type is an inline object type (contains property definitions)
        const typeStr = param.type || '';
        const isObjectType = this.isObjectTypeParameter(typeStr);

        if (isObjectType) {
          // Parse object type properties into individual CLI options
          // Extract content between outermost { }
          const match = typeStr.match(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/);
          if (match) {
            const propsStr = match[1];
            // Match property patterns like "meetingId?: string" or "limit?: number"
            const propMatches = propsStr.matchAll(/(\w+)(\?)?:\s*([^;]+)/g);
            for (const propMatch of propMatches) {
              const [, propName, isOptional, propType] = propMatch;
              const optionName = propName
                .replace(/([A-Z])/g, '-$1')
                .toLowerCase();

              // For import() types, accept JSON string
              if (propType.includes('import(')) {
                methodOptions[optionName] = {
                  type: 'string',
                  description: `JSON object${isOptional ? ' (optional)' : ''}`,
                };
              } else {
                const trimmedType = propType.trim();
                methodOptions[optionName] = {
                  type: trimmedType === 'boolean' ? 'boolean' : 'string',
                  description: `${trimmedType}${isOptional ? ' (optional)' : ''}`,
                };
              }
            }
          }
        } else {
          // Flat parameter - create single option
          const optionName = param.name
            .replace(/([A-Z])/g, '-$1')
            .toLowerCase();
          const paramType = (param.type || '').trim();
          methodOptions[optionName] = {
            type: paramType === 'boolean' ? 'boolean' : 'string',
            description: `${param.type}${param.optional ? ' (optional)' : ''}`,
            ...(param.default !== undefined && {
              default: String(param.default),
            }),
          };
        }
      }

      // Determine if method needs an object instance (ID lookup) vs singleton
      // Instance methods: first parameter is explicitly named 'id' → fetch from DB
      // Singleton methods: everything else → create new instance, pass options
      const firstParam = (methodDef.parameters || [])[0];
      const needsInstance = firstParam?.name === 'id';

      commands.push({
        name: `${lowerName}:${methodName}`,
        description:
          methodDef.description || `Execute ${methodName} on ${objectName}`,
        args: needsInstance ? ['id'] : [], // Only require ID if method has required parameters
        options: methodOptions,
        handler: async (args, options) => {
          if (needsInstance) {
            await this.handleCustomMethod(
              objectName,
              args[0],
              methodName,
              options,
            );
          } else {
            await this.handleSingletonMethod(
              objectName,
              methodName,
              options,
              methodDef,
            );
          }
        },
      });
    }

    const runtimeModel = _classInfo;
    return commands.map((command) => {
      const commandOptions: Record<string, CLIOptionConfig> = {
        ...(command.options ?? {}),
      };
      if (!('tenant' in commandOptions)) {
        commandOptions.tenant = {
          type: 'string',
          description: 'tenant ID scope for tenant-scoped models',
        };
      }
      if (!('all-tenants' in commandOptions)) {
        commandOptions['all-tenants'] = {
          type: 'boolean',
          description:
            'explicit local-admin opt-in for cross-tenant CLI access',
        };
      }
      if (!('json' in commandOptions)) {
        commandOptions.json = {
          type: 'boolean',
          description: 'output structured JSON response and error envelope',
        };
      }

      return {
        ...command,
        options: commandOptions,
        runtimeModel,
        handler: async (args, options = {}) => {
          const rawTenant = options.tenant;
          if (
            rawTenant !== undefined &&
            (typeof rawTenant !== 'string' || rawTenant.trim().length === 0)
          ) {
            const invalidTenantError = Object.assign(
              new Error('--tenant must be a non-empty tenant ID.'),
              {
                code: 'CLI_INVALID_TENANT_FLAG',
                status: 400,
                publicMessage: '--tenant must be a non-empty tenant ID.',
              },
            );
            this.exitWithError(
              this.formatCommandFailure(invalidTenantError, options),
            );
            return;
          }
          const explicitTenant =
            typeof rawTenant === 'string' ? rawTenant.trim() : undefined;
          const explicitAllTenants =
            options['all-tenants'] === true || options.allTenants === true;
          if (explicitTenant !== undefined && explicitAllTenants) {
            const conflictError = Object.assign(
              new Error('Cannot combine --tenant and --all-tenants.'),
              {
                code: 'CLI_CONFLICTING_TENANT_FLAGS',
                status: 400,
                publicMessage: 'Cannot combine --tenant and --all-tenants.',
              },
            );
            this.exitWithError(
              this.formatCommandFailure(conflictError, options),
            );
            return;
          }

          const effectiveTenantId = explicitTenant ?? this.context.tenantId;
          const allowCrossTenant =
            explicitAllTenants || this.context.allowCrossTenant === true;

          if (
            hasRuntimeExposureGate() &&
            !isRuntimeModelEnabled(
              ObjectRegistry.getExposureModel(
                runtimeModel?.qualifiedName ?? objectName,
              ),
              {
                surface: 'cli',
                tenantId: effectiveTenantId,
              },
            )
          ) {
            throw new Error('Unknown command');
          }

          const targetClassName =
            runtimeModel?.qualifiedName ??
            ObjectRegistry.getClass(objectName)?.qualifiedName ??
            objectName;

          try {
            await this.ensureTenancyRunnerForCommand(
              targetClassName,
              explicitTenant,
              allowCrossTenant,
            );
            return await runWithTenantGate(
              {
                className: targetClassName,
                tenantId: effectiveTenantId,
                allowCrossTenant,
                surface: 'CLI',
              },
              async () => {
                await command.handler?.(args, options);
              },
            );
          } catch (error) {
            this.exitWithError(this.formatCommandFailure(error, options));
          }
        },
      };
    });
  }

  /**
   * True when argv starts with a command word other than the version command
   * itself (so a `-v` after it is not the global `smrt -v`).
   */
  private leadsWithOtherCommand(argv: string[], version: CLICommand): boolean {
    const leading = argv[firstArgumentIndex(argv)];
    return (
      !!leading &&
      !leading.startsWith('-') &&
      leading !== version.name &&
      !version.aliases?.includes(leading)
    );
  }

  /**
   * Execute a parsed command
   */
  async executeCommand(
    parsed: ParsedArgs,
    commands: CLICommand[],
    processedArgv: string[] = process.argv.slice(2),
  ): Promise<void> {
    if (!parsed.command) {
      // For help, we need all commands
      const allCommands = await this.generateAllCommands();
      await this.showHelp(allCommands);
      return;
    }

    // First check utility commands from the passed array (already generated)
    let command = commands.find(
      (cmd) =>
        cmd.name === parsed.command ||
        (parsed.command && cmd.aliases?.includes(parsed.command)),
    );

    // If not found in utility commands, try lazy-loading object commands unless
    // the command matches a built-in scaffolding command (e.g. an App model
    // must not intercept `smrt app:create` or `smrt app:ls`).
    const builtInScaffoldCommands = new Set([
      'app:create',
      'app:list-templates',
      'app:ls',
      'gnode create',
      'gnode list-templates',
      'gnode ls',
    ]);
    const argvTenantInfo = this.inspectArgvTenantAndJson(processedArgv);
    const lookupTenantId = argvTenantInfo.effectiveTenantId;
    if (
      !command &&
      parsed.command &&
      !builtInScaffoldCommands.has(parsed.command)
    ) {
      if (argvTenantInfo.invalidTenant && parsed.command.includes(':')) {
        const invalidTenantError = Object.assign(
          new Error('--tenant must be a non-empty tenant ID.'),
          {
            code: 'CLI_INVALID_TENANT_FLAG',
            status: 400,
            publicMessage: '--tenant must be a non-empty tenant ID.',
          },
        );
        this.exitWithError(
          this.formatCommandFailure(invalidTenantError, {
            ...parsed.options,
            ...(argvTenantInfo.jsonRequested ? { json: true } : {}),
          }),
        );
        return;
      }
      command = await this.findObjectCommand(parsed.command, lookupTenantId);
      if (
        command &&
        matchLeadingCommand(processedArgv, [command], {}).command
      ) {
        const reParsed = parseCliCommandArgs(processedArgv, [command], {});
        parsed.args = reParsed.args;
        parsed.options = reParsed.options;
      }
    }

    // `parseCliArgs` reports `version` for a `-v` anywhere in argv. When a
    // subcommand leads, defer that: a subcommand declaring `short: 'v'` owns
    // the flag (#2942); otherwise the version command still runs below.
    const swallowedVersion =
      command?.name === 'version' &&
      this.leadsWithOtherCommand(processedArgv, command)
        ? command
        : undefined;
    if (swallowedVersion) {
      command = undefined;
    }

    if (command) {
      // Validate required arguments (args wrapped in [...] are optional)
      const requiredArgCount = countRequiredArgs(command.args);
      if (parsed.args.length < requiredArgCount) {
        const missingArgs = command.args
          ?.slice(parsed.args.length)
          .filter((arg) => !arg.startsWith('[') || !arg.endsWith(']'));
        const missingMessage = `Missing required arguments: ${missingArgs?.join(', ') || ''}`;
        if (
          !commands.includes(command) &&
          this.isJsonOutputMode(parsed.options)
        ) {
          const missingError = Object.assign(new Error(missingMessage), {
            code: 'CLI_MISSING_ARGUMENTS',
            status: 400,
            publicMessage: missingMessage,
          });
          this.exitWithError(
            this.formatCommandFailure(missingError, parsed.options),
          );
          return;
        }
        this.exitWithError(missingMessage);
        return;
      }

      // Check if handler exists before invoking
      if (!command.handler) {
        this.exitWithError(
          `Command '${parsed.command}' has no handler defined`,
        );
        return;
      }

      // Object commands of a vault-following app are read-only without the
      // writer lease (#4810).
      let uninstallVaultGate: (() => void) | undefined;
      if (!commands.includes(command)) {
        const { installCliVaultWriteGate } = await import(
          './app/vault-cli-gate.js'
        );
        this.vaultRefusal = undefined;
        uninstallVaultGate = installCliVaultWriteGate(
          process.cwd(),
          (error) => {
            this.vaultRefusal = error;
          },
        );
      }

      try {
        await command.handler(parsed.args, parsed.options);
        return;
      } catch (error) {
        if (
          error instanceof Error &&
          this.isStructuredJsonErrorMessage(error.message)
        ) {
          this.exitWithError(error.message);
          return;
        }
        if (
          !commands.includes(command) &&
          this.isJsonOutputMode(parsed.options)
        ) {
          this.exitWithError(this.formatCommandFailure(error, parsed.options));
          return;
        }
        this.exitWithError(
          `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        );
        return;
      } finally {
        uninstallVaultGate?.();
      }
    }

    // Only load built-in commands if not found in object commands
    // This avoids loading tar dependencies unless actually needed
    const [
      gnodeCommands,
      generateCommands,
      gitCommands,
      initCommands,
      utilityCommands,
      dispatchCommands,
      docsCommands,
      playgroundCommands,
      workbenchCommands,
      cookbookCommands,
      kitchenCommands,
      desktopCommands,
      smrterCommands,
    ] = await Promise.all([
      getGnodeCommands(),
      getGenerateCommands(),
      getGitCommands(),
      getInitCommands(),
      getUtilityCommands(),
      getDispatchCommands(),
      getDocsCommands(),
      getPlaygroundCommands(),
      getWorkbenchCommands(),
      getCookbookCommands(),
      getKitchenCommands(),
      getDesktopCommands(),
      getSmrterCommands(),
    ]);
    const builtInCommands = {
      ...gnodeCommands,
      ...generateCommands,
      ...gitCommands,
      ...initCommands,
      ...utilityCommands,
      ...dispatchCommands,
      ...docsCommands,
      ...playgroundCommands,
      ...workbenchCommands,
      ...cookbookCommands,
      ...kitchenCommands,
      ...desktopCommands,
      ...smrterCommands,
    };

    const builtInMatch = matchLeadingCommand(
      processedArgv,
      [],
      builtInCommands,
    );
    let builtInCommand =
      builtInMatch.command ??
      builtInCommands[parsed.command] ??
      Object.values(builtInCommands).find(
        (cmd) =>
          cmd.name === parsed.command ||
          cmd.aliases?.includes(parsed.command ?? ''),
      );
    if (swallowedVersion) {
      const ownsShortV = Object.values(
        builtInMatch.command?.options ?? {},
      ).some((option) => option.short === 'v');
      if (!ownsShortV) {
        builtInCommand = swallowedVersion;
      }
    }
    if (builtInCommand) {
      // Validate required arguments (args wrapped in [...] are optional)
      const requiredArgCount = countRequiredArgs(builtInCommand.args);
      if (parsed.args.length < requiredArgCount) {
        const missingArgs = builtInCommand.args
          ?.slice(parsed.args.length)
          .filter((arg) => !arg.startsWith('[') || !arg.endsWith(']'));
        this.exitWithError(
          `Missing required arguments: ${missingArgs?.join(', ') || ''}`,
        );
        return;
      }

      // Check if handler exists before invoking
      if (!builtInCommand.handler) {
        this.exitWithError(
          `Command '${parsed.command}' has no handler defined`,
        );
        return;
      }

      // Re-parse options for built-in command since they weren't in initial parse
      // The initial parseCliArgs only has object commands, not built-in commands
      const start = firstArgumentIndex(processedArgv);
      const commandArgv =
        builtInMatch.command && builtInMatch.wordCount > 1
          ? [
              ...processedArgv.slice(0, start),
              builtInCommand.name,
              ...processedArgv.slice(start + builtInMatch.wordCount),
            ]
          : processedArgv;
      const reParsed = parseCliCommandArgs(commandArgv, [builtInCommand], {});

      try {
        await builtInCommand.handler(reParsed.args, reParsed.options);
        return;
      } catch (error) {
        this.exitWithError(
          `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        );
        return;
      }
    }

    // Check if the command matches a registered object name (show help for that object)
    // Issue #951: Match by simple name, not qualified map key
    await this.ensureManifestLoaded();
    const registeredClasses = ObjectRegistry.getAllClasses();
    let matchingObject: string | undefined;
    for (const [_key, info] of registeredClasses) {
      if ((info.name || _key).toLowerCase() === parsed.command?.toLowerCase()) {
        matchingObject = info.name || _key;
        break;
      }
    }

    if (matchingObject) {
      // Lazy load just this object's commands for help
      const objectCommands = await this.getObjectCommandsLazy(
        matchingObject,
        lookupTenantId,
      );
      await this.showObjectHelp(matchingObject, objectCommands);
      return;
    }

    // Command not found in either object or built-in commands
    this.exitWithError(`Unknown command '${parsed.command}'`);
  }

  /**
   * Show help for a specific object and its available commands
   */
  private async showObjectHelp(
    objectName: string,
    objectCommands: CLICommand[],
  ): Promise<void> {
    const classInfo = ObjectRegistry.getClass(objectName);
    const lowerName = objectName.toLowerCase();

    console.log(`\n${objectName}`);
    console.log('='.repeat(objectName.length));

    if (classInfo?.packageName) {
      console.log(`Package: ${classInfo.packageName}`);
    }

    if (objectCommands.length === 0) {
      console.log('\nNo CLI commands available for this object.');
      console.log(
        'Check that cli: true or cli: { include: [...] } is set in @smrt() decorator.',
      );
      return;
    }

    console.log('\nAvailable commands:');
    for (const cmd of objectCommands) {
      const cmdName = cmd.name.replace(`${lowerName}:`, '');
      const args = cmd.args
        ? ` ${cmd.args.map((arg) => `<${arg}>`).join(' ')}`
        : '';
      console.log(`  smrt ${lowerName} ${cmdName}${args}`);
      console.log(`    ${cmd.description}`);

      if (cmd.options && Object.keys(cmd.options).length > 0) {
        for (const [optName, opt] of Object.entries(cmd.options)) {
          const short = opt.short ? `-${opt.short}, ` : '';
          const def = opt.default ? ` (default: ${opt.default})` : '';
          console.log(`      ${short}--${optName}${def}`);
        }
      }
      console.log();
    }

    // Show fields if verbose help requested
    const fields = ObjectRegistry.getFields(objectName);
    if (fields.size > 0) {
      console.log('Fields:');
      for (const [fieldName, field] of fields) {
        const required = field.options?.required ? ' (required)' : '';
        console.log(`  ${fieldName}: ${field.type}${required}`);
      }
    }
  }

  /**
   * Generate utility commands
   */
  generateUtilityCommands(): CLICommand[] {
    const commands: CLICommand[] = [];

    // List all registered objects (from ObjectRegistry)
    commands.push({
      name: 'objects',
      description: 'List all registered smrt objects',
      aliases: ['ls'],
      options: {
        verbose: {
          type: 'boolean',
          description: 'Show detailed output including methods',
          short: 'v',
        },
        json: {
          type: 'boolean',
          description: 'Output as JSON',
        },
      },
      handler: async (_args, options) => {
        // Use ObjectRegistry which has all loaded objects
        const registeredClasses = ObjectRegistry.getAllClasses();

        if (registeredClasses.size === 0) {
          console.log('No SMRT objects found.');
          console.log('\nTo discover objects:');
          console.log('  • Build your project: npm run build');
          console.log('  • Ensure .smrt/register.js exists');
          console.log('  • Run: smrt introspect for details');
          return;
        }

        if (options.json) {
          // JSON output mode
          const output: Record<string, unknown> = {};
          for (const [key, classInfo] of registeredClasses) {
            // Issue #951: Use qualified key to avoid collisions in JSON output,
            // include simple name as a display field
            const displayName = classInfo.name || key;
            const config = ObjectRegistry.getConfig(key);
            const fields = ObjectRegistry.getFields(key);
            const methods = await ObjectRegistry.getAllMethods(key);

            output[classInfo.qualifiedName || displayName] = {
              name: displayName,
              package: classInfo.packageName || 'project',
              hasConstructor: !!classInfo.constructor,
              hasCollection: !!classInfo.collectionConstructor,
              config,
              fields: Object.fromEntries(fields),
              methods: Object.fromEntries(methods),
            };
          }
          console.log(JSON.stringify(output, null, 2));
          return;
        }

        console.log('Registered SMRT objects:\n');

        // Group by package name
        // Issue #951: Track both simple name (display) and map key (lookups)
        const byPackage = new Map<
          string,
          Array<{ display: string; key: string }>
        >();
        for (const [key, classInfo] of registeredClasses) {
          const pkg = classInfo.packageName || 'project';
          if (!byPackage.has(pkg)) {
            byPackage.set(pkg, []);
          }
          byPackage.get(pkg)?.push({ display: classInfo.name || key, key });
        }

        for (const [pkg, entries] of byPackage) {
          console.log(`  ${pkg}:`);

          for (const { display: objName, key: objKey } of entries) {
            const config = ObjectRegistry.getConfig(objKey);
            const cliConfig = config.cli;

            // Get CLI-enabled methods
            let cliMethods: string[] = [];
            if (cliConfig) {
              const methods = await ObjectRegistry.getAllMethods(objKey);
              const methodNames = Array.from(methods.keys());

              if (typeof cliConfig === 'object' && cliConfig.include) {
                // Filter to included methods
                cliMethods = methodNames.filter(
                  (m) =>
                    cliConfig.include?.includes(m) && methods.get(m)?.isPublic,
                );
              } else {
                // Default-open form: bare `cli: true`, or an object config
                // with no `include` (e.g. `{ skipApiCheck: true }`) — the
                // actual command generator exposes every public method for
                // both, so this diagnostic must too. An object config with
                // no `include` previously matched neither branch here, so
                // `smrt objects --verbose` silently reported zero CLI
                // methods for any class using an object-form `cli` config
                // without `include` (#2654).
                cliMethods = methodNames.filter(
                  (m) => methods.get(m)?.isPublic,
                );
              }
            }

            if (options.verbose) {
              console.log(`    • ${objName}`);
              if (cliMethods.length > 0) {
                console.log(`      CLI: ${cliMethods.join(', ')}`);
              }
              // Show fields
              const fields = ObjectRegistry.getFields(objKey);
              const fieldNames = Array.from(fields.keys()).slice(0, 5);
              if (fieldNames.length > 0) {
                console.log(
                  `      Fields: ${fieldNames.join(', ')}${fields.size > 5 ? '...' : ''}`,
                );
              }
            } else {
              const methodStr =
                cliMethods.length > 0 ? ` → ${cliMethods.join(', ')}` : '';
              console.log(`    • ${objName}${methodStr}`);
            }
          }
          console.log();
        }

        console.log(
          `Total: ${registeredClasses.size} objects from ${byPackage.size} source(s)`,
        );
      },
    });

    // Schema information
    commands.push({
      name: 'schema',
      description: 'Show schema for an object',
      args: ['object'],
      handler: this.createSchemaHandler(),
    });

    // Help command
    commands.push({
      name: 'help',
      description: 'Show help information',
      aliases: ['h'],
      handler: async (_args, _options) => {
        await this.showHelp(commands);
      },
    });

    // Version command
    commands.push({
      name: 'version',
      description: 'Show version information',
      aliases: ['v'],
      handler: async (_args, _options) => {
        console.log(`${this.config.name} v${this.config.version}`);
      },
    });

    // Status command
    commands.push({
      name: 'status',
      description: 'Show system status',
      handler: async (_args, _options) => {
        console.log('System Status:');
        console.log(`- CLI: ${this.config.name} v${this.config.version}`);
        console.log(
          `- Database: ${this.context.db ? 'Connected' : 'Not connected'}`,
        );
        console.log(`- AI: ${this.context.ai ? 'Available' : 'Not available'}`);
        console.log(`- User: ${this.context.user?.id || 'Not authenticated'}`);
      },
    });

    return commands;
  }

  /**
   * Create schema command handler
   */
  private createSchemaHandler(): (
    args: string[],
    options: CliOptions,
  ) => Promise<void> {
    return async (args: string[], _options: CliOptions) => {
      const objectName = args[0];
      const fields = ObjectRegistry.getFields(objectName);
      if (fields.size === 0) {
        this.exitWithError(`Object ${objectName} not found`);
        return;
      }

      console.log(`Schema for ${objectName}:`);
      for (const [fieldName, field] of fields) {
        console.log(
          `  ${fieldName}: ${field.type}${field.options?.required ? ' (required)' : ''}`,
        );
        if (field.options?.description) {
          console.log(`    ${field.options.description}`);
        }
      }
    };
  }

  /**
   * Show help information
   */
  async showHelp(commands: CLICommand[]): Promise<void> {
    console.log(`${this.config.name} v${this.config.version}`);
    console.log(this.config.description);
    console.log();

    // Show built-in subcommands first
    const [
      gnodeCommands,
      generateCommands,
      gitCommands,
      initCommands,
      utilityCommands,
      dispatchCommands,
      docsCommands,
      playgroundCommands,
      workbenchCommands,
      cookbookCommands,
      kitchenCommands,
      desktopCommands,
      smrterCommands,
    ] = await Promise.all([
      getGnodeCommands(),
      getGenerateCommands(),
      getGitCommands(),
      getInitCommands(),
      getUtilityCommands(),
      getDispatchCommands(),
      getDocsCommands(),
      getPlaygroundCommands(),
      getWorkbenchCommands(),
      getCookbookCommands(),
      getKitchenCommands(),
      getDesktopCommands(),
      getSmrterCommands(),
    ]);

    console.log('Project Setup:');
    for (const command of Object.values(initCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Playground:');
    for (const command of Object.values(playgroundCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Cookbook:');
    for (const command of Object.values(cookbookCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Kitchen:');
    for (const command of Object.values(kitchenCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Desktop:');
    for (const command of Object.values(desktopCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Introspection (smrter):');
    for (const command of Object.values(smrterCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Workbench:');
    for (const command of Object.values(workbenchCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Utility Commands:');
    for (const command of Object.values(utilityCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Dispatch (Inter-Agent Communication):');
    for (const command of Object.values(dispatchCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('Git Integration:');
    for (const command of Object.values(gitCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    console.log('App Scaffolding:');
    for (const command of Object.values(gnodeCommands)) {
      this.showCommandHelp(command);
    }

    console.log('Code Generation:');
    for (const command of Object.values(generateCommands)) {
      this.showCommandHelp(command);
    }

    console.log('Documentation:');
    for (const command of Object.values(docsCommands)) {
      this.showCommandHelp(command);
    }
    console.log();

    // Show utility commands (from object commands list)
    const builtInUtilityCommands = commands.filter(
      (cmd) =>
        cmd.name === 'objects' ||
        cmd.name === 'schema' ||
        cmd.name === 'help' ||
        cmd.name === 'version' ||
        cmd.name === 'status',
    );

    if (builtInUtilityCommands.length > 0) {
      console.log('Object Utilities:');
      for (const command of builtInUtilityCommands) {
        this.showCommandHelp(command);
      }
    }

    // Show auto-generated object commands
    const objectCommands = commands.filter(
      (cmd) => !builtInUtilityCommands.includes(cmd),
    );

    if (objectCommands.length > 0) {
      console.log('Object Commands (auto-generated):');
      for (const command of objectCommands) {
        this.showCommandHelp(command);
      }
    }
  }

  /**
   * Show help for a single command
   */
  private showCommandHelp(command: CLICommand): void {
    const aliases = command.aliases ? ` (${command.aliases.join(', ')})` : '';
    const args = command.args
      ? ` ${command.args.map((arg) => `<${arg}>`).join(' ')}`
      : '';
    console.log(`  ${command.name}${args}${aliases}`);
    console.log(`    ${command.description}`);

    if (command.options) {
      for (const [name, option] of Object.entries(command.options)) {
        const short = option.short ? `-${option.short}, ` : '';
        console.log(`    ${short}--${name}: ${option.description}`);
      }
    }
    console.log();
  }

  /**
   * Create a simple spinner
   */
  private createSpinner(text: string): {
    succeed: (text?: string) => void;
    fail: (text?: string) => void;
  } {
    // Check if TTY is available AND clearLine/cursorTo methods exist
    const isTTY =
      process.stdout.isTTY &&
      typeof process.stdout.clearLine === 'function' &&
      typeof process.stdout.cursorTo === 'function';

    if (this.config.colors && isTTY) {
      process.stdout.write(`⠋ ${text}`);
      return {
        succeed: (successText?: string) => {
          process.stdout.clearLine(0);
          process.stdout.cursorTo(0);
          console.log(`✅ ${successText || text}`);
        },
        fail: (errorText?: string) => {
          process.stdout.clearLine(0);
          process.stdout.cursorTo(0);
          console.log(`❌ ${errorText || text}`);
        },
      };
    }
    // Non-TTY fallback: simple console.log
    console.log(text);
    return {
      succeed: (successText?: string) => console.log(successText || 'Done'),
      fail: (errorText?: string) => console.log(errorText || 'Failed'),
    };
  }

  /**
   * Prompt for input
   */
  private async prompt(message: string): Promise<string> {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    return new Promise((resolve) => {
      rl.question(`${message} `, (answer) => {
        rl.close();
        resolve(answer);
      });
    });
  }

  /**
   * Confirm prompt
   */
  private async confirm(message: string): Promise<boolean> {
    const answer = await this.prompt(`${message} (y/n)`);
    return answer.toLowerCase().startsWith('y');
  }

  /**
   * Handle LIST command
   */
  private async handleList(
    objectName: string,
    options: CliOptions,
  ): Promise<void> {
    const spinner = this.createOutputSpinner(
      `Listing ${objectName} objects...`,
      options,
    );

    try {
      const collection = await this.getCollection(objectName);

      const listOptions: NonNullable<
        Parameters<SmrtCollection<SmrtObject>['list']>[0]
      > = {
        limit: Number.parseInt(String(options.limit), 10),
        offset: Number.parseInt(String(options.offset), 10),
      };

      // `parseCliArgs` returns the declared kebab key verbatim ('order-by'),
      // so read that first; keep the camel fallback for handler-direct callers.
      const orderBy = options['order-by'] ?? options.orderBy;
      if (typeof orderBy === 'string' && orderBy) {
        listOptions.orderBy = orderBy;
      }

      if (typeof options.where === 'string' && options.where) {
        listOptions.where = JSON.parse(options.where);
      }

      const results = await collection.list(listOptions);

      spinner.succeed(`Found ${results.length} ${objectName} objects`);

      if (this.isJsonOutputMode(options)) {
        console.log(JSON.stringify(results, null, 2));
      } else {
        this.displayTable(results, objectName);
      }
    } catch (error) {
      spinner.fail(`Failed to list ${objectName} objects`);
      this.exitWithError(this.formatCommandFailure(error, options));
    }
  }

  /**
   * Handle GET command
   */
  private async handleGet(
    objectName: string,
    id: string,
    options: CliOptions,
  ): Promise<void> {
    const spinner = this.createOutputSpinner(
      `Getting ${objectName}...`,
      options,
    );

    try {
      const collection = await this.getCollection(objectName);
      const result = await collection.get(id);

      if (!result) {
        spinner.fail(`${objectName} not found`);
        const notFoundError = Object.assign(
          new Error(`${objectName} not found`),
          {
            code: 'not_found',
            status: 404,
            publicMessage: `${objectName} not found`,
          },
        );
        this.exitWithError(this.formatCommandFailure(notFoundError, options));
        return;
      }

      spinner.succeed(`Found ${objectName}`);

      if (options.format === 'yaml' && options.json !== true) {
        // Simple YAML-like output
        console.log(this.toYamlString(result));
      } else {
        console.log(JSON.stringify(result, null, 2));
      }
    } catch (error) {
      spinner.fail(`Failed to get ${objectName}`);
      this.exitWithError(this.formatCommandFailure(error, options));
    }
  }

  /**
   * Handle CREATE command
   */
  private async handleCreate(
    objectName: string,
    options: CliOptions,
  ): Promise<void> {
    try {
      let data: Record<string, unknown> = {};
      const effectiveTenantId =
        (typeof options.tenant === 'string' && options.tenant.trim().length > 0
          ? options.tenant.trim()
          : undefined) ?? this.context.tenantId;
      const context = {
        surface: 'cli' as const,
        tenantId: effectiveTenantId,
      };
      const initialTarget = ObjectRegistry.resolveCreateTarget(
        objectName,
        { createType: options.createType },
        context,
      );
      // A subtype whose own `cli` surface closes create is not a target,
      // checked before any prompt.
      assertCreateTargetSurface(objectName, initialTarget, 'cli');

      // Declared kebab option ('from-file') arrives verbatim from parseCliArgs;
      // keep the camel fallback for handler-direct callers.
      const fromFile = options['from-file'] ?? options.fromFile;
      if (typeof fromFile === 'string' && fromFile) {
        // Load from file
        const fs = await import('node:fs/promises');
        const content = await fs.readFile(fromFile, 'utf-8');
        data = JSON.parse(content);
      } else if (options.interactive && this.config.prompt) {
        // Interactive mode
        data = await this.promptForFields(initialTarget.collectionName, {});
      } else {
        // From command line options
        const fields = new Map([
          ...ObjectRegistry.getFields(initialTarget.collectionName),
          ...Object.entries(
            ObjectRegistry.getWriteThroughFields(initialTarget.collectionName),
          ),
        ]);
        for (const [fieldName] of fields) {
          const optionName = fieldName.replace(/_/g, '-');
          if (options[optionName] !== undefined) {
            data[fieldName] = this.parseFieldValue(String(options[optionName]));
          }
        }
      }

      const target = ObjectRegistry.resolveCreateTarget(
        objectName,
        options.createType === undefined
          ? data
          : { ...data, createType: options.createType },
        context,
      );
      assertCreateTargetSurface(objectName, target, 'cli');
      // Input sets fields the caller may write and nothing else: server-managed
      // keys are skipped, a protected field with a value is refused (#5195),
      // whichever input mode supplied it.
      data = prepareWriteInput(target.collectionName, target.data);
      const spinner = this.createOutputSpinner(
        `Creating ${objectName}...`,
        options,
      );

      const collection = await this.getCollection(target.collectionName);
      // Create input names declared fields and settable accessors only.
      assertCreateInput(target.collectionName, data, collection);
      const result = await collection.create(data);

      spinner.succeed(`Created ${objectName} with ID: ${result.id}`);

      if (!options.quiet) {
        console.log(JSON.stringify(result, null, 2));
      }
    } catch (error) {
      this.exitWithError(this.formatCommandFailure(error, options));
    }
  }

  /**
   * Handle UPDATE command
   */
  private async handleUpdate(
    objectName: string,
    id: string,
    options: CliOptions,
  ): Promise<void> {
    try {
      const collection = await this.getCollection(objectName);
      const existing = await collection.get(id);

      if (!existing) {
        const notFoundError = Object.assign(
          new Error(`${objectName} not found`),
          {
            code: 'not_found',
            status: 404,
            publicMessage: `${objectName} not found`,
          },
        );
        this.exitWithError(this.formatCommandFailure(notFoundError, options));
        return;
      }

      let data: Record<string, unknown> = {};

      // Declared kebab option ('from-file') arrives verbatim from parseCliArgs;
      // keep the camel fallback for handler-direct callers.
      const fromFile = options['from-file'] ?? options.fromFile;
      if (typeof fromFile === 'string' && fromFile) {
        // Load from file
        const fs = await import('node:fs/promises');
        const content = await fs.readFile(fromFile, 'utf-8');
        data = JSON.parse(content);
      } else if (options.interactive && this.config.prompt) {
        // Interactive mode with current values. The persisted instance is
        // treated as a plain field bag for prompting/diffing.
        data = await this.promptForFields(
          objectName,
          existing as unknown as Record<string, unknown>,
        );
      } else {
        // From command line options
        const fields = new Map([
          ...ObjectRegistry.getFields(objectName),
          ...Object.entries(ObjectRegistry.getWriteThroughFields(objectName)),
        ]);
        for (const [fieldName] of fields) {
          const optionName = fieldName.replace(/_/g, '-');
          if (options[optionName] !== undefined) {
            data[fieldName] = this.parseFieldValue(String(options[optionName]));
          }
        }
      }

      // A protected field is compared with the loaded row: an unchanged value
      // is accepted, a changed one refused (#5195).
      data = prepareWriteInput(objectName, data, existing);
      const spinner = this.createOutputSpinner(
        `Updating ${objectName}...`,
        options,
      );

      await collection.withAuditMutation(existing, 'updated', async (bound) => {
        // Input sets declared fields and settable accessors, nothing else:
        // the same rule the REST routes and MCP tools apply to an update.
        applyUpdateInput(bound, data, objectName);
        await bound.save();
      });

      spinner.succeed(`Updated ${objectName}`);

      if (!options.quiet) {
        console.log(JSON.stringify(existing, null, 2));
      }
    } catch (error) {
      this.exitWithError(this.formatCommandFailure(error, options));
    }
  }

  /**
   * Handle DELETE command
   */
  private async handleDelete(
    objectName: string,
    id: string,
    options: CliOptions,
  ): Promise<void> {
    try {
      const collection = await this.getCollection(objectName);
      const existing = await collection.get(id);

      if (!existing) {
        const notFoundError = Object.assign(
          new Error(`${objectName} not found`),
          {
            code: 'not_found',
            status: 404,
            publicMessage: `${objectName} not found`,
          },
        );
        this.exitWithError(this.formatCommandFailure(notFoundError, options));
        return;
      }

      // Confirmation prompt
      if (!options.force && this.config.prompt) {
        // `name` is a common-but-optional domain field that is not part of the
        // SmrtObject base; read it structurally for a friendlier prompt label.
        const label =
          (existing as { name?: string }).name || existing.slug || existing.id;
        const confirmed = await this.confirm(
          `Are you sure you want to delete ${objectName} "${label}"?`,
        );
        if (!confirmed) {
          console.log('Cancelled');
          return;
        }
      }

      const spinner = this.createOutputSpinner(
        `Deleting ${objectName}...`,
        options,
      );

      await collection.delete(id);

      spinner.succeed(`Deleted ${objectName}`);
      if (this.isJsonOutputMode(options)) {
        console.log(JSON.stringify({ ok: true, id }, null, 2));
      }
    } catch (error) {
      this.exitWithError(this.formatCommandFailure(error, options));
    }
  }

  /**
   * Handle custom method execution
   */
  private async handleCustomMethod(
    objectName: string,
    id: string,
    methodName: string,
    options: CliOptions,
  ): Promise<void> {
    try {
      const collection = await this.getCollection(objectName);
      const obj = await collection.get(id);

      if (!obj) {
        const notFoundError = Object.assign(
          new Error(`${objectName} not found`),
          {
            code: 'not_found',
            status: 404,
            publicMessage: `${objectName} not found`,
          },
        );
        this.exitWithError(this.formatCommandFailure(notFoundError, options));
        return;
      }

      // Get method metadata for parameter mapping (including inherited methods)
      const methods = await ObjectRegistry.getAllMethods(objectName);
      const methodDef: CliMethodDefinition | undefined =
        methods.get(methodName);

      if (!methodDef) {
        const methodNotFoundError = Object.assign(
          new Error(`Method ${methodName} not found on ${objectName}`),
          {
            code: 'not_found',
            status: 404,
            publicMessage: `Method ${methodName} not found on ${objectName}`,
          },
        );
        this.exitWithError(
          this.formatCommandFailure(methodNotFoundError, options),
        );
        return;
      }

      // In JSON mode, suppress spinner and other non-JSON output
      const jsonMode = options.json === true;
      const spinner = jsonMode
        ? {
            succeed: (_text?: string) => {},
            fail: (msg?: string) => {
              if (msg) {
                console.error(msg);
              }
            },
          }
        : this.createSpinner(`Executing ${methodName} on ${objectName}...`);

      // Map CLI options to method parameters (kebab-case to camelCase)
      // Handle both flat parameters and object type parameters (fix for issue #620)
      const methodParams = methodDef.parameters || [];
      const methodCallArgs: unknown[] = [];

      for (const param of methodParams) {
        const typeStr = param.type || '';
        const isObjectType = this.isObjectTypeParameter(typeStr);

        if (isObjectType) {
          // Object type parameter - reconstruct from individual CLI options
          const objArg: Record<string, unknown> = {};
          // Extract property definitions from type string
          const match = typeStr.match(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/);
          if (match) {
            const propsStr = match[1];
            const propMatches = propsStr.matchAll(/(\w+)(\?)?:\s*([^;]+)/g);
            for (const propMatch of propMatches) {
              const [, propName] = propMatch;
              // Convert camelCase to kebab-case for CLI option lookup
              const optionName = propName
                .replace(/([A-Z])/g, '-$1')
                .toLowerCase();
              if (options[optionName] !== undefined) {
                // Auto-parse JSON objects and arrays from CLI strings
                let value: unknown = options[optionName];
                if (
                  typeof value === 'string' &&
                  (value.startsWith('{') || value.startsWith('['))
                ) {
                  try {
                    value = JSON.parse(value);
                  } catch {
                    // Keep as string if JSON parsing fails
                  }
                }
                objArg[propName] = value;
              }
            }
          }
          // Always push something to maintain parameter positions
          if (Object.keys(objArg).length > 0) {
            methodCallArgs.push(objArg);
          } else if (!param.optional) {
            methodCallArgs.push({});
          } else {
            methodCallArgs.push(undefined);
          }
        } else {
          // Flat parameter - get from CLI option
          const optionName = param.name
            .replace(/([A-Z])/g, '-$1')
            .toLowerCase();
          if (options[optionName] !== undefined) {
            methodCallArgs.push(options[optionName]);
          } else if (param.default !== undefined) {
            methodCallArgs.push(param.default);
          } else {
            methodCallArgs.push(undefined);
          }
        }
      }

      // Call the method on the object instance. Dynamic method names are not
      // expressible on the SmrtObject type, so read through an indexable view.
      const method = (obj as unknown as Record<string, unknown>)[methodName];
      if (typeof method !== 'function') {
        spinner.fail(`Method ${methodName} is not a function`);
        this.exitWithError(`Method ${methodName} is not callable`);
        return;
      }

      const result = await (method as (...args: unknown[]) => unknown).call(
        obj,
        ...methodCallArgs,
      );

      spinner.succeed(`Executed ${methodName}`);

      // Output result in JSON format
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      this.exitWithError(this.formatCommandFailure(error, options));
    }
  }

  /**
   * Handle singleton method (no parameters, no database lookup)
   * Creates a new instance with proper config and calls the method
   */
  private async handleSingletonMethod(
    objectName: string,
    methodName: string,
    options: CliOptions,
    methodDef?: CliMethodDefinition,
  ): Promise<void> {
    try {
      const classInfo = ObjectRegistry.getClass(objectName);
      if (!classInfo?.constructor) {
        const availableObjects = Array.from(
          ObjectRegistry.getAllClasses().values(),
        ).map((info) => info.name);
        const availableList =
          availableObjects.length > 0
            ? `Available objects:\n  ${availableObjects.join('\n  ')}`
            : 'No objects registered. Run "npm run build" to generate registrations.';

        this.exitWithError(
          `Object class '${objectName}' not found.\n\n` +
            `${availableList}\n\n` +
            `Troubleshooting:\n` +
            `1. Run "npm run build" to generate .smrt/register.js\n` +
            `2. Ensure package exports classes correctly\n` +
            `3. Run "smrt doctor" for diagnostics`,
        );
        return;
      }

      // In JSON mode, suppress spinner and other non-JSON output
      const jsonMode = options.json === true;
      const spinner = jsonMode
        ? {
            succeed: (_text?: string) => {},
            fail: (msg?: string) => {
              if (msg) {
                console.error(msg);
              }
            },
          }
        : this.createSpinner(`Executing ${methodName} on ${objectName}...`);

      // Load full application config from smrt.config.js
      const { getConfig, getPackageConfig, getModuleConfig } = await import(
        '@happyvertical/smrt-config'
      );
      const smrtConfig = getConfig() || {};
      // Get module-specific config (e.g., modules.praeco for Praeco class)
      const moduleConfig = getModuleConfig(objectName.toLowerCase(), {}) as {
        db?: DatabaseInterface;
      };

      // Get database config and create connection
      const { DEFAULT_CLI_CONFIG } = await import('./config.js');
      const cliConfig = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

      // Initialize database connection from config
      let db = this.context.db;
      if (!db && cliConfig?.database?.url) {
        const { getDatabase } = await import('@happyvertical/sql');
        db = await getDatabase({
          type: cliConfig.database.type || 'sqlite',
          url: cliConfig.database.url,
        });
      }

      // Check if we have a real constructor (not just a manifest stub).
      // Manifest stubs tag their constructor with `_isManifestStub`.
      const isManifestStub =
        (classInfo.constructor as { _isManifestStub?: boolean } | undefined)
          ?._isManifestStub === true;

      if (process.env.DEBUG) {
        console.log(`[DEBUG] ${objectName} constructor info:`);
        console.log(`  - isManifestStub: ${isManifestStub}`);
        console.log(
          `  - constructor name: ${classInfo.constructor?.name || 'undefined'}`,
        );
        console.log(`  - packageName: ${classInfo.packageName || 'local'}`);
      }

      if (isManifestStub) {
        this.exitWithError(
          `${objectName} is registered from manifest but the real class wasn't loaded.\n\n` +
            `This usually means:\n` +
            `1. The .smrt/register.js file doesn't import the class\n` +
            `2. The package doesn't export the class properly\n` +
            `3. The class name in the package doesn't match the manifest\n\n` +
            `Try:\n` +
            `- Run 'npm run build' to regenerate .smrt/register.js\n` +
            `- Check that the package exports the ${objectName} class\n` +
            `- Check .smrt/register.js imports match the package exports`,
        );
        return;
      }

      // Verify constructor is callable
      if (typeof classInfo.constructor !== 'function') {
        this.exitWithError(
          `${objectName} constructor is not available.\n` +
            `This usually means the class wasn't properly exported or registered.\n` +
            `Check that the package exports the class and .smrt/register.js imports it.`,
        );
        return;
      }

      // Create instance with config
      // Order: global config, then module-specific config, then CLI overrides
      // Note: CLI db connection only used if module doesn't have its own db config
      const useCliDb = db && !moduleConfig?.db;
      const instanceConfig = {
        ...smrtConfig,
        ...moduleConfig,
        ...(useCliDb ? { db } : {}),
        ...(this.context.ai ? { ai: this.context.ai } : {}),
        // In JSON mode, silence all log output to ensure clean JSON
        ...(jsonMode && { silent: true }),
      };

      const obj = new classInfo.constructor(instanceConfig);

      // Initialize (required for objects that set up sub-collections, AI clients, etc.)
      if (typeof obj.initialize === 'function') {
        await obj.initialize();
      }

      // Call the method. Dynamic method names are not expressible on the
      // instance type, so read through an indexable view.
      const method = (obj as unknown as Record<string, unknown>)[methodName];
      if (typeof method !== 'function') {
        spinner.fail(`Method ${methodName} is not a function`);
        this.exitWithError(`Method ${methodName} is not callable`);
        return;
      }

      // Map CLI options to method parameters (kebab-case to camelCase)
      // Handle both flat parameters and object type parameters
      const methodParams = methodDef?.parameters || [];
      const methodCallArgs: unknown[] = [];

      for (const param of methodParams) {
        const typeStr = param.type || '';
        const isObjectType = this.isObjectTypeParameter(typeStr);

        if (isObjectType) {
          // Object type parameter - reconstruct from individual CLI options
          const objArg: Record<string, unknown> = {};
          // Extract property definitions from type string
          const match = typeStr.match(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/);
          if (match) {
            const propsStr = match[1];
            const propMatches = propsStr.matchAll(/(\w+)(\?)?:\s*([^;]+)/g);
            for (const propMatch of propMatches) {
              const [, propName] = propMatch;
              // Convert camelCase to kebab-case for CLI option lookup
              const optionName = propName
                .replace(/([A-Z])/g, '-$1')
                .toLowerCase();
              if (options[optionName] !== undefined) {
                // Auto-parse JSON objects and arrays from CLI strings
                // Note: Only values starting with { or [ are parsed as JSON
                let value: unknown = options[optionName];
                if (
                  typeof value === 'string' &&
                  (value.startsWith('{') || value.startsWith('['))
                ) {
                  try {
                    value = JSON.parse(value);
                  } catch {
                    // Keep as string if JSON parsing fails
                  }
                }
                objArg[propName] = value;
              }
            }
          }
          // Always push something to maintain parameter positions
          if (Object.keys(objArg).length > 0) {
            methodCallArgs.push(objArg);
          } else if (!param.optional) {
            methodCallArgs.push({});
          } else {
            methodCallArgs.push(undefined);
          }
        } else {
          // Flat parameter - get from CLI option
          const optionName = param.name
            .replace(/([A-Z])/g, '-$1')
            .toLowerCase();
          if (options[optionName] !== undefined) {
            methodCallArgs.push(options[optionName]);
          } else if (param.default !== undefined) {
            methodCallArgs.push(param.default);
          } else {
            // Always push undefined to maintain parameter positions
            methodCallArgs.push(undefined);
          }
        }
      }

      const result = await (method as (...args: unknown[]) => unknown).call(
        obj,
        ...methodCallArgs,
      );

      spinner.succeed(`Executed ${methodName}`);

      // Output result in JSON format
      if (result !== undefined) {
        console.log(JSON.stringify(result, null, 2));
      }
    } catch (error) {
      // Provide detailed error context for debugging
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      const errorStack = error instanceof Error ? error.stack : undefined;

      console.error(`\nError executing ${objectName}.${methodName}():`);
      console.error(`  ${errorMessage}`);
      if (errorStack && process.env.DEBUG) {
        console.error('\nStack trace:');
        console.error(errorStack);
      }
      const schemaGuidance = errorMessage.includes("Run 'smrt db:migrate'");
      console.error(
        schemaGuidance
          ? '\nTip: Prepare the database schema before running generated CLI commands.'
          : '\nTip: Set DEBUG=1 for full stack trace, or check the method implementation.',
      );

      this.exitWithError(errorMessage);
    }
  }

  /**
   * Get or create collection for an object
   * Uses database configuration from smrt.config.js or defaults to :memory:
   */
  private async getCollection(
    objectName: string,
  ): Promise<SmrtCollection<SmrtObject>> {
    if (!this.collections.has(objectName)) {
      const classInfo = ObjectRegistry.getClass(objectName);
      if (!classInfo?.collectionConstructor) {
        // Enhanced error message with troubleshooting
        const availableObjects = Array.from(
          ObjectRegistry.getAllClasses().values(),
        ).map((info) => info.name);

        throw new Error(
          `Object '${objectName}' not found or has no collection constructor.\n\n` +
            `Available objects:\n  ${availableObjects.join('\n  ')}\n\n` +
            `Troubleshooting:\n` +
            `1. If from external package, ensure it's installed:\n` +
            `   npm install <package-name>\n\n` +
            `2. Rebuild your project to regenerate manifest:\n` +
            `   npm run build\n\n` +
            `3. Check .smrt/manifest.json contains the object\n\n` +
            `4. Verify package exports classes correctly\n` +
            `5. Run with verbose mode for more details:\n` +
            `   SMRT_CLI_VERBOSE=true npx smrt ${objectName}:list\n`,
        );
      }

      // Get database from context or config
      let db = this.context.db;
      if (!db) {
        const { getPackageConfig } = await import('@happyvertical/smrt-config');
        const { DEFAULT_CLI_CONFIG } = await import('./config.js');
        const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

        // Initialize database connection from config
        const { getDatabase } = await import('@happyvertical/sql');
        db = await getDatabase({
          type: config.database.type,
          url: config.database.url,
        });

        if (config.verbose) {
          const { formatDatabaseDisplayUrl } = await import(
            './commands/db-command-utils.js'
          );
          console.log(
            `[CLI] Using database: ${formatDatabaseDisplayUrl(config.database.type ?? 'sqlite', config.database.url ?? '')}`,
          );
        }
      }

      const collection = new classInfo.collectionConstructor({
        ai: this.context.ai,
        db,
      });

      await collection.initialize();
      this.collections.set(objectName, collection);
    }
    const collection = this.collections.get(objectName);
    if (!collection) throw new Error(`Collection ${objectName} not found`);
    return collection;
  }

  /**
   * Interactive field prompts
   */
  private async promptForFields(
    objectName: string,
    current: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const fields = ObjectRegistry.getFields(objectName);
    const result: Record<string, unknown> = {};

    for (const [fieldName, field] of fields) {
      const currentValue = current[fieldName];
      let message = `${fieldName}`;
      if (field.options?.description) {
        message += ` (${field.options.description})`;
      }
      if (currentValue !== undefined) {
        message += ` [${currentValue}]`;
      }
      message += ': ';

      if (field.type === 'boolean') {
        result[fieldName] = await this.confirm(message);
      } else {
        const input = await this.prompt(message);
        if (input.trim()) {
          result[fieldName] = this.parseFieldValue(input);
        } else if (currentValue !== undefined) {
          result[fieldName] = currentValue;
        }
      }
    }

    return result;
  }

  /**
   * Parse field value from string
   */
  private parseFieldValue(value: string): unknown {
    // Try to parse as JSON first
    try {
      return JSON.parse(value);
    } catch {
      // Return as string
      return value;
    }
  }

  /**
   * Display results as table
   */
  private displayTable(results: SmrtObject[], objectName: string): void {
    if (results.length === 0) {
      console.log(`No ${objectName} objects found`);
      return;
    }

    // Simple table display. Some columns (name, created_at) are domain fields
    // not present on the SmrtObject base, so read them through a record view.
    const keys = ['id', 'name', 'slug', 'created_at'];
    const rows = results.map((item) => {
      const record = item as unknown as Record<string, unknown>;
      return keys.map((key) => String(record[key] || '').substring(0, 30));
    });

    console.log();
    console.log(keys.join('\t'));
    console.log('-'.repeat(80));
    rows.forEach((row) => {
      console.log(row.join('\t'));
    });
    console.log();
  }

  /**
   * Convert object to YAML-like string
   */
  private toYamlString(obj: object, indent = 0): string {
    const spaces = '  '.repeat(indent);
    let result = '';

    for (const [key, value] of Object.entries(obj)) {
      if (value === null || value === undefined) {
        result += `${spaces}${key}: null\n`;
      } else if (typeof value === 'object' && !Array.isArray(value)) {
        result += `${spaces}${key}:\n${this.toYamlString(value, indent + 1)}`;
      } else if (Array.isArray(value)) {
        result += `${spaces}${key}:\n`;
        value.forEach((item) => {
          result += `${spaces}  - ${item}\n`;
        });
      } else {
        result += `${spaces}${key}: ${value}\n`;
      }
    }

    return result;
  }
}

// CLI Binary Entry Point
export async function main() {
  const args = process.argv.slice(2);

  // `smrt app <operation>` is the application operator surface. It owns its
  // own `.env`/config loading, raw argument passthrough (Vite), JSON output,
  // and exit codes, so it is dispatched before manifest or config loading.
  if (args[0] === 'app') {
    const { runAppCommand } = await import('./app/cli.js');
    process.exitCode = await runAppCommand(args.slice(1));
    return;
  }

  // `smrt knowledge:find` / `smrt dev:knowledge-find` is a pure read-only
  // capability search (#6630): strip `--timing` first and dispatch before
  // `.env`, `smrt.config.*`, or `.smrt/register.js` loading so project code is
  // never executed even when `--timing` precedes the subcommand.
  const preInitArgs = args.filter((arg) => arg !== '--timing');
  if (
    preInitArgs[0] === 'knowledge:find' ||
    preInitArgs[0] === 'dev:knowledge-find'
  ) {
    const { runKnowledgeFindCommand } = await import(
      './commands/dev-knowledge.js'
    );
    process.exitCode = await runKnowledgeFindCommand(preInitArgs.slice(1));
    return;
  }

  const timingEnabled = args.includes('--timing');
  const timing: Record<string, number> = {};

  const startTime = timingEnabled ? performance.now() : 0;

  // Load .env from the project directory (where smrt.config.js lives)
  // before loading config, since config may reference process.env
  {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const configNames = [
      'smrt.config.js',
      'smrt.config.mjs',
      'smrt.config.cjs',
      'smrt.config.ts',
      'smrt.config.mts',
      'smrt.config.cts',
      'smrt.config.json',
    ];
    let dir = process.cwd();
    const { root } = path.parse(dir);
    while (dir !== root) {
      if (configNames.some((name) => fs.existsSync(path.join(dir, name)))) {
        try {
          const { loadEnvFile } = await import('node:process');
          loadEnvFile(path.join(dir, '.env'));
        } catch {
          // .env doesn't exist or Node < 20.12, continue without it
        }
        break;
      }
      dir = path.dirname(dir);
    }
  }

  // Initialize smrt-config (loads smrt.config.js if present)
  const configStart = timingEnabled ? performance.now() : 0;
  const { loadConfig } = await import('@happyvertical/smrt-config');
  await loadConfig({ cache: true });
  // `DATABASE_URL`/`DATABASE_TYPE` fill `packages.cli.database` only when no
  // config layer declares a URL (precedence in database-environment.ts).
  const { applyDatabaseEnvironment } = await import(
    './database-environment.js'
  );
  await applyDatabaseEnvironment();
  if (timingEnabled) {
    timing.config = performance.now() - configStart;
  }

  const config: CLIConfig = {
    name: 'smrt',
    version: CLI_VERSION,
    description: 'Admin CLI for smrt objects',
    prompt: !process.env.CI, // Disable prompts in CI
    colors: !process.env.NO_COLOR && process.stdout.isTTY,
  };

  const context: CLIContext = {
    // db and ai can be configured via environment or initialized here
    timing: timingEnabled ? timing : undefined,
  };

  const cli = new CLIGenerator(config, context);
  const handler = cli.generateHandler();

  // Remove --timing from args before passing to handler
  const filteredArgs = args.filter((arg) => arg !== '--timing');

  try {
    await handler(filteredArgs);
  } catch (error) {
    console.error(
      'CLI Error:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    process.exit(1);
  }

  // Print timing summary if enabled
  if (timingEnabled) {
    timing.total = performance.now() - startTime;
    console.log('\n⏱  Startup Timing:');
    console.log(`   Config load:      ${timing.config?.toFixed(0) ?? 'N/A'}ms`);
    console.log(
      `   Class loading:    ${timing.classLoading?.toFixed(0) ?? 'N/A'}ms`,
    );
    console.log(
      `   Command gen:      ${timing.commandGen?.toFixed(0) ?? 'N/A'}ms`,
    );
    console.log(`   Total startup:    ${timing.total.toFixed(0)}ms`);
  }
}

// NOTE: Do not add self-execution check here.
// The entry point (src/index.ts) calls main() directly.
// Adding a self-execution check would cause double execution when bundled.
