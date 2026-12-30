/**
 * `smrt app <operation>` dispatcher.
 *
 * Every operation writes machine-readable JSON to stdout and, on failure,
 * one secret-free JSON envelope to stderr with exit code 1 — the contract
 * the template's `scripts/smrt-app.mjs` established.
 */

import { resolve } from 'node:path';
import { refreshAgentDocsOnDev, warnAgentDocsOnBuild } from './agent-docs.js';
import { runBackupsCommand } from './backup-command.js';
import { ApplicationStartError, boundedTail, redactSecrets } from './errors.js';
import { runInstallationOperation } from './installation.js';
import {
  devServerArguments,
  launchVite,
  prepareMigration,
  runWorker,
  validateMcpAppsIfPresent,
} from './launchers.js';
import {
  APP_OPERATIONS,
  type AppOperation,
  runApplicationOperation,
  START_OUTPUT_TAIL_BYTES,
} from './operations.js';
import { runPruneOperation } from './prune.js';
import { runReceiveOperation } from './receive-transport.js';
import {
  runRestoreLatestOperation,
  runVaultAdoptOperation,
} from './restore-latest.js';
import {
  type AppCommandDependencies,
  type AppCommandIo,
  type AppContext,
  defaultDependencies,
  loadSourceEnvironment,
  resolveContextApplicationId,
} from './runtime.js';
import { runTokenOperation } from './tokens.js';
import { installCliVaultWriteGate } from './vault-cli-gate.js';
import { vaultFailure } from './vault-exit-codes.js';

/** Recovery line carried by every error envelope. */
export const APP_RECOVERY =
  'Run pnpm app:doctor and follow its recovery instructions.';

/** Every `smrt app` command with a one-line description (for help output). */
export const APP_COMMANDS: Readonly<Record<string, string>> = Object.freeze({
  install:
    'Local: set up, start, and open owner onboarding [--local-password-policy]',
  setup:
    'Build, apply migrations explicitly, and prepare owner onboarding [--local-password-policy]',
  'recover [--user-id <id>] [--owner-tenant <slug>]':
    'Local: issue a fresh single-use owner setup or sign-in link',
  start: 'Local: start the production build on loopback and prove readiness',
  stop: 'Local: stop the managed application process',
  doctor: 'Report runtime, storage, provider, and migration findings (default)',
  open: 'Open the application or pending owner onboarding in a browser',
  'backup [--encrypted [--target <name>]] [destination]':
    'Local: copy the private data root to a new directory, one encrypted snapshot file, or a backup target',
  'backups [targets|list|prune|status]':
    'Local: configure backup targets, list their snapshots, apply retention, check the vault head',
  'export [--encrypted] [path]':
    'Write a logical, asset-aware export bundle (optionally as an encrypted snapshot)',
  'import <path>': 'Import a logical export bundle into an empty application',
  'migrate [--relax-columns]':
    'Prepare storage custody and run smrt db:migrate under the lock',
  'token [list|revoke <id>] [--scopes ...]':
    'Local: issue, list, or revoke a scoped bearer token for a local MCP client',
  'installation [status|restore|reseed|recover-seed|retire]':
    'Local: declare a restored move, an independent copy, or a recovered seed',
  'restore-latest [--discard-local] [--replace-installation] [--origin-retired] [--expect-head <fingerprint>] [--accept-unverified-head] [--recover]':
    "Local: replace the data root with the vault account's latest snapshot",
  'vault-adopt --yes [--expect-head <fingerprint>] [--accept-unverified-head]':
    "Local: declare this device's data as the vault account position",
  'prune [--keep <n>] [--older-than-days <d>] [--yes]':
    'Local: delete data roots that restores replaced (they hold plaintext seeds)',
  'receive --origin <url> --bundle <file>':
    'Send the desktop user app to the hosted app with an owner-minted link token (SMRT_RECEIVE_TOKEN)',
  'worker [task|schedule]': 'Deployed: run the task or schedule worker',
  'dev [...vite args]': "Run the application's Vite dev server",
  'build [...vite args]':
    'Validate ./mcp-apps when present, then run the Vite build',
  'vite [...args]': "Run the application's installed Vite CLI with args",
});

/** Options for {@link runAppCommand}. */
export interface RunAppCommandOptions {
  /** Application root. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Output sinks. Defaults to the process streams. */
  io?: Partial<AppCommandIo>;
  /** Collaborator overrides (tests, embedding). */
  dependencies?: Partial<AppCommandDependencies>;
}

/** Secret-free failure envelope written to stderr. */
export interface AppErrorEnvelope {
  schemaVersion: 1;
  status: 'error';
  code: 'operation-failed';
  /** Stable runtime code when the failure carries one (e.g. `migration_failed`). */
  runtimeCode?: string;
  message: string;
  /**
   * `start` only: the redacted, bounded (≤ 8 KiB) tail of the web process's
   * stdout/stderr when it never proved readiness.
   */
  output?: string;
  /** `start` only: the private (0600) log that `output` was read from. */
  logFile?: string;
  recovery: string;
  secretValuesIncluded: false;
}

/** Build the stderr envelope for `error`, redacting secret material. */
export function errorEnvelope(error: unknown): AppErrorEnvelope {
  const runtimeCode =
    vaultFailure(error)?.code ??
    (error instanceof Error &&
    error.name === 'LocalRuntimeError' &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as unknown as { code: string }).code
      : undefined);
  return {
    schemaVersion: 1,
    status: 'error',
    code: 'operation-failed',
    ...(runtimeCode ? { runtimeCode } : {}),
    message: redactSecrets(
      error instanceof Error ? error.message : 'Application operation failed.',
    ),
    ...(error instanceof ApplicationStartError
      ? {
          // Redacted against the child's environment when captured; again
          // here against this process's, like every other message.
          // Markers are opaque to this pass and the result is re-bounded,
          // so it can neither corrupt nor grow the captured tail.
          output: boundedTail(
            redactSecrets(error.output, process.env, { strict: true }),
            START_OUTPUT_TAIL_BYTES,
          ),
          logFile: error.logFile,
        }
      : {}),
    recovery: APP_RECOVERY,
    secretValuesIncluded: false,
  };
}

/** Render `smrt app` usage. */
export function renderAppHelp(): string {
  const width = Math.max(...Object.keys(APP_COMMANDS).map((key) => key.length));
  const lines = Object.entries(APP_COMMANDS).map(
    ([name, description]) => `  ${name.padEnd(width)}  ${description}`,
  );
  return `Usage: smrt app <operation> [args]\n\nOperations:\n${lines.join('\n')}\n`;
}

const ENV_FILE_OPERATIONS = new Set<string>([
  ...APP_OPERATIONS,
  'migrate',
  'token',
  'installation',
  'backups',
  'restore-latest',
  'vault-adopt',
  'prune',
  'receive',
  'dev',
  'build',
  'vite',
]);

/**
 * Run `smrt app <argv…>` and resolve to the process exit code.
 *
 * `argv` is everything after `app`. A leading `--` before operation
 * arguments is ignored, matching `pnpm app:import -- <path>`.
 */
export async function runAppCommand(
  argv: string[],
  options: RunAppCommandOptions = {},
): Promise<number> {
  const io: AppCommandIo = {
    stdout: options.io?.stdout ?? ((text) => void process.stdout.write(text)),
    stderr: options.io?.stderr ?? ((text) => void process.stderr.write(text)),
    // The onboarding URL is a bearer token: show it only on a real terminal.
    operatorTerminal: options.io
      ? options.io.operatorTerminal
      : process.stderr.isTTY && process.stdout.isTTY
        ? (text) => void process.stderr.write(text)
        : undefined,
  };
  const operation = argv[0] || 'doctor';
  const rawArgs = argv.slice(1);
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
  if (operation === 'help' || operation === '--help' || operation === '-h') {
    io.stdout(renderAppHelp());
    return 0;
  }
  // `dev`/`build`/`vite` forward `--help` to Vite; `token` and `installation` have their own usage.
  if (
    !['dev', 'build', 'vite', 'token', 'installation', 'backups'].includes(
      operation,
    ) &&
    args.some((arg) => arg === '--help' || arg === '-h')
  ) {
    io.stdout(renderAppHelp());
    return 0;
  }
  try {
    const sourceRoot = resolve(options.cwd ?? process.cwd());
    if (ENV_FILE_OPERATIONS.has(operation)) loadSourceEnvironment(sourceRoot);
    if (operation === 'dev' || operation === 'build' || operation === 'vite') {
      const context = {
        sourceRoot,
        appId: '',
        io,
        deps: {} as AppCommandDependencies,
      } satisfies AppContext;
      if (operation === 'build') {
        const status = await validateMcpAppsIfPresent(context);
        if (status !== 0) return status;
        await warnAgentDocsOnBuild(
          sourceRoot,
          io,
          options.dependencies?.agentDocs,
        );
      } else if (operation === 'dev') {
        await refreshAgentDocsOnDev(
          sourceRoot,
          io,
          options.dependencies?.agentDocs,
        );
      }
      return (options.dependencies?.launchVite ?? launchVite)(
        context,
        operation === 'vite'
          ? args
          : operation === 'dev'
            ? ['dev', ...devServerArguments(args)]
            : [operation, ...args],
      );
    }
    const deps: AppCommandDependencies = {
      ...(await defaultDependencies(sourceRoot)),
      ...options.dependencies,
    };
    const context: AppContext = {
      sourceRoot,
      appId: resolveContextApplicationId(sourceRoot),
      io,
      deps,
    };
    if (operation === 'migrate') return await prepareMigration(context, args);
    if (operation === 'worker') return await runWorker(context, args);
    if (operation === 'token') return await runTokenOperation(context, args);
    if (operation === 'backups') return await runBackupsCommand(context, args);
    if (operation === 'installation') {
      return await runInstallationOperation(context, args);
    }
    if (operation === 'receive')
      return await runReceiveOperation(context, args);
    if (operation === 'restore-latest') {
      return await runRestoreLatestOperation(context, args);
    }
    if (operation === 'vault-adopt') {
      return await runVaultAdoptOperation(context, args);
    }
    if (operation === 'prune') return await runPruneOperation(context, args);
    if (!(APP_OPERATIONS as readonly string[]).includes(operation)) {
      throw new Error(`Unknown app operation: ${operation}`);
    }
    // `import` writes objects from this process (#4810).
    const uninstall =
      operation === 'import' ? installCliVaultWriteGate(sourceRoot) : undefined;
    try {
      return await runApplicationOperation(
        context,
        operation as AppOperation,
        args,
      );
    } finally {
      uninstall?.();
    }
  } catch (error) {
    io.stderr(`${JSON.stringify(errorEnvelope(error))}\n`);
    return vaultFailure(error)?.exitCode ?? 1;
  }
}
