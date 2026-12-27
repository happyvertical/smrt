/**
 * `smrt smrter logs` CLI subcommand (#6562).
 *
 * Runs an optional incremental daily introspection pass and lists or renders
 * viewer-scoped `SmrterDailyLog` entries for a project.
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReferenceViewer } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { CLICommand } from '../cli-generator.js';
import {
  closeDatabaseConnection,
  formatDatabaseDisplayUrl,
  redactDatabaseUrlsInText,
} from './db-command-utils.js';

interface SmrterDailyLogServiceLike {
  runDailyIntrospectionPass(input: {
    tenantId: string | null;
    projectId: string;
    windowKey?: string;
  }): Promise<unknown>;
  listLogs(
    tenantId: string | null,
    projectId: string,
    limit?: number,
  ): Promise<Array<{ windowKey: string }>>;
  renderDailyLogForViewer(
    viewer: ReferenceViewer,
    options: {
      tenantId: string | null;
      projectId: string;
      windowKey: string;
    },
  ): Promise<{
    windowKey: string;
    projectId: string;
    status: string;
    runCount: number;
    callCount: number;
    totalTokens: number;
    outcomeCount: number;
    openQuestionCount: number;
    waitingApprovalCount: number;
    introspectionLlmCalls: number;
    evidence: unknown[];
    retrievalGaps: unknown[];
  } | null>;
}

interface SmrterServerModuleLike {
  DailyLogService: {
    create(options: {
      db: DatabaseInterface;
    }): Promise<SmrterDailyLogServiceLike>;
  };
}

async function loadSmrterServerModule(): Promise<SmrterServerModuleLike> {
  const specifier = '@happyvertical/smrter/server';
  const cwdPkg = join(process.cwd(), 'package.json');
  if (existsSync(cwdPkg)) {
    try {
      const req = createRequire(cwdPkg);
      const resolved = req.resolve(specifier);
      return (await import(
        pathToFileURL(resolved).href
      )) as SmrterServerModuleLike;
    } catch {
      // Fall through to monorepo / CLI workspace resolution.
    }
  }

  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    resolve(here, '../../../smrter/dist/server.js'),
    resolve(here, '../../smrter/dist/server.js'),
    resolve(here, '../../../smrter/src/server.ts'),
  ]) {
    if (existsSync(candidate)) {
      return (await import(
        pathToFileURL(candidate).href
      )) as SmrterServerModuleLike;
    }
  }

  throw new Error(
    'Package @happyvertical/smrter is not installed in this project. Install @happyvertical/smrter to use `smrt smrter logs`.',
  );
}

export interface SmrterLogsCliOptions {
  tenant?: string;
  global?: boolean;
  project?: string;
  window?: string;
  principal?: string;
  run?: boolean;
  limit?: string | number;
  json?: boolean;
  db?: DatabaseInterface;
}

export function formatSmrterDailyLogSummary(
  views: ReadonlyArray<{
    windowKey: string;
    projectId: string;
    status: string;
    runCount: number;
    callCount: number;
    totalTokens: number;
    outcomeCount: number;
    openQuestionCount: number;
    waitingApprovalCount: number;
    introspectionLlmCalls: number;
    evidenceCount: number;
    retrievalGapCount: number;
  }>,
): string {
  if (views.length === 0) {
    return 'No smrter daily logs found for the requested scope.';
  }
  const lines: string[] = [];
  for (const view of views) {
    lines.push(
      `[${view.windowKey}] project=${view.projectId} status=${view.status} runs=${view.runCount} calls=${view.callCount} tokens=${view.totalTokens} outcomes=${view.outcomeCount} questions=${view.openQuestionCount} approvals=${view.waitingApprovalCount} evidence=${view.evidenceCount} gaps=${view.retrievalGapCount} llmCalls=${view.introspectionLlmCalls}`,
    );
  }
  return lines.join('\n');
}

export const smrterCommands: Record<string, CLICommand> = {
  'smrter logs': {
    name: 'smrter logs',
    aliases: ['smrter:logs'],
    description:
      'Inspect or run incremental daily introspection logs for a project',
    args: ['[projectId]'],
    options: {
      tenant: {
        type: 'string',
        description: 'Tenant ID for tenant-scoped project logs',
      },
      global: {
        type: 'boolean',
        description:
          'Use global structural scope (tenantId: null) instead of a tenant',
        default: false,
      },
      project: {
        type: 'string',
        description: 'Project ID (may also be passed as first positional arg)',
      },
      window: {
        type: 'string',
        description: 'UTC calendar day window (YYYY-MM-DD)',
      },
      principal: {
        type: 'string',
        description: 'Viewer principal ID for live reference resolution',
      },
      run: {
        type: 'boolean',
        description:
          'Execute an incremental daily introspection pass before reading',
        default: false,
      },
      limit: {
        type: 'string',
        description: 'Maximum number of daily windows to list (default 14)',
      },
      json: {
        type: 'boolean',
        description: 'Output machine-readable JSON',
        default: false,
      },
    },
    handler: async (args: string[], rawOptions: unknown) => {
      const options = (rawOptions ?? {}) as SmrterLogsCliOptions;
      const projectId = (options.project ?? args[0] ?? '').trim();
      if (!projectId) {
        console.error(
          'Usage: smrt smrter logs <projectId> (--tenant <id> | --global) [--window YYYY-MM-DD] [--principal <id>] [--run] [--json]',
        );
        process.exitCode = 2;
        return;
      }
      if (!options.global && !options.tenant?.trim()) {
        console.error(
          'Specify --tenant <id> for tenant-scoped logs or --global for structural global scope.',
        );
        process.exitCode = 2;
        return;
      }
      if (options.global && options.tenant?.trim()) {
        console.error('Cannot combine --tenant and --global.');
        process.exitCode = 2;
        return;
      }

      const tenantId = options.global ? null : (options.tenant?.trim() ?? null);
      const principalId = (options.principal ?? 'cli-operator').trim();
      const viewer: ReferenceViewer = {
        tenantId,
        principalId,
        projectId,
      };

      let db: DatabaseInterface | undefined = options.db;
      const ownsDb = !db;
      let displayDb = 'injected';

      try {
        if (!db) {
          const { getPackageConfig } = await import(
            '@happyvertical/smrt-config'
          );
          const { DEFAULT_CLI_CONFIG } = await import('../config.js');
          const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);
          const dbUrl =
            config.database?.url || process.env.DATABASE_URL || ':memory:';
          const dbType = config.database?.type || 'sqlite';
          displayDb = formatDatabaseDisplayUrl(dbType, dbUrl);
          const { getDatabase } = await import('@happyvertical/sql');
          db = await getDatabase({ type: dbType, url: dbUrl });
        }

        const { DailyLogService } = await loadSmrterServerModule();
        const service = await DailyLogService.create({ db });

        if (options.run) {
          await service.runDailyIntrospectionPass({
            tenantId,
            projectId,
            ...(options.window ? { windowKey: options.window } : {}),
          });
        }

        const windows: string[] = [];
        if (options.window) {
          windows.push(options.window.trim());
        } else {
          const parsedLimit = Number(options.limit ?? 14);
          const limit = Number.isFinite(parsedLimit) ? parsedLimit : 14;
          const listed = await service.listLogs(tenantId, projectId, limit);
          for (const row of listed) windows.push(row.windowKey);
        }

        const rendered: NonNullable<
          Awaited<
            ReturnType<SmrterDailyLogServiceLike['renderDailyLogForViewer']>
          >
        >[] = [];
        for (const windowKey of windows) {
          const view = await service.renderDailyLogForViewer(viewer, {
            tenantId,
            projectId,
            windowKey,
          });
          if (view) rendered.push(view);
        }

        if (options.json) {
          console.log(
            JSON.stringify(
              {
                tenantId,
                projectId,
                principalId,
                logs: rendered,
              },
              null,
              2,
            ),
          );
          return;
        }

        console.log(`\nsmrter daily logs (${displayDb})\n`);
        console.log(
          formatSmrterDailyLogSummary(
            rendered.map((view) => ({
              windowKey: view.windowKey,
              projectId: view.projectId,
              status: view.status,
              runCount: view.runCount,
              callCount: view.callCount,
              totalTokens: view.totalTokens,
              outcomeCount: view.outcomeCount,
              openQuestionCount: view.openQuestionCount,
              waitingApprovalCount: view.waitingApprovalCount,
              introspectionLlmCalls: view.introspectionLlmCalls,
              evidenceCount: view.evidence.length,
              retrievalGapCount: view.retrievalGaps.length,
            })),
          ),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(redactDatabaseUrlsInText(message));
        process.exitCode = 1;
      } finally {
        if (ownsDb && db) {
          await closeDatabaseConnection(db);
        }
      }
    },
  },
};
