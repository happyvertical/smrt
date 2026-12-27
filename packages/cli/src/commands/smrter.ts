/**
 * `smrt smrter logs`, `smrt smrter triage`, `smrt smrter dataset`, &
 * `smrt smrter tracks` CLI subcommands (#6562, #6563, #6564, #6565).
 *
 * Dynamically resolves `@happyvertical/smrter/server` at runtime so
 * `@happyvertical/smrt-cli` avoids a static workspace build cycle.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

interface SmrterTriageItemLike {
  id?: string | null;
  fingerprint: string;
  scope: string;
  projectId: string;
  category: string;
  rung: number;
  packageOrClass: string;
  promptKey: string;
  failureCode: string;
  status: string;
  occurrences: number;
  windowRate: number;
  baselineRate: number;
  snoozedUntil: string | null;
  summary: string;
}

interface SmrterTriageServiceLike {
  runTriagePass(input: {
    tenantId: string | null;
    projectId?: string;
    windowKey?: string;
  }): Promise<{
    mode: string;
    scope: string;
    windowKey: string;
    createdCount: number;
    updatedCount: number;
    reopenedCount: number;
    suppressedCount: number;
    issuesFiledCount: number;
    proposalsCreatedCount: number;
  }>;
  listItems(
    tenantId: string | null,
    options?: {
      projectId?: string;
      status?: 'open' | 'dismissed' | 'snoozed' | 'all';
      category?: 'bug' | 'instruction' | 'tier-drift' | 'model-gap';
      limit?: number;
    },
  ): Promise<SmrterTriageItemLike[]>;
  dismissItem(
    tenantId: string | null,
    idOrFingerprint: string,
  ): Promise<SmrterTriageItemLike | null>;
  snoozeItem(
    tenantId: string | null,
    idOrFingerprint: string,
    snoozedUntil: Date | string,
  ): Promise<SmrterTriageItemLike | null>;
}

interface SmrterDatasetRevisionLike {
  id?: string | null;
  projectId: string;
  trackKey: string;
  title: string;
  exportMode: 'full' | 'training-only';
  digest: string;
  outerDigest: string;
  caseCount: number;
  trainCount: number;
  developmentCount: number;
  testCount: number;
  needsCleanRebuild: boolean;
  invalidatedReason: string;
  createdBy: string;
  publishedAt: string;
}

interface SmrterEvidenceEngineLike {
  summarizeProjectEvidence(
    tenantId: string | null,
    projectId: string,
  ): Promise<{
    nominated: number;
    reviewed: number;
    rejected: number;
    tombstoned: number;
    heldOut: number;
    revisionsTotal: number;
    revisionsNeedingRebuild: number;
  }>;
}

interface SmrterTrainingStudioExporterLike {
  getRevision?(
    tenantId: string | null,
    revisionId: string,
  ): Promise<SmrterDatasetRevisionLike | null>;
  listRevisions(
    tenantId: string | null,
    projectId: string,
    options?: {
      trackKey?: string;
      exportMode?: 'full' | 'training-only';
      includeInvalidated?: boolean;
      limit?: number;
    },
  ): Promise<SmrterDatasetRevisionLike[]>;
  publishDatasetRevision(input: {
    principal: unknown;
    tenantId: string | null;
    projectId: string;
    trackKey?: string;
    title: string;
    exportMode?: 'full' | 'training-only';
    revisionId?: string;
  }): Promise<{
    revision: SmrterDatasetRevisionLike;
    bundle: unknown;
    json: string;
  }>;
  exportDatasetRevision(input: {
    principal: unknown;
    tenantId: string | null;
    revisionId: string;
    exportMode?: 'full' | 'training-only';
  }): Promise<{
    revision: SmrterDatasetRevisionLike;
    bundle: unknown;
    json: string;
  }>;
}

interface SmrterLearningTrackLike {
  id?: string | null;
  projectId: string;
  trackKey: string;
  recipe: 'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe';
  route: 'generation' | 'decision';
  bindingRevision: number;
  status: 'draft' | 'active' | 'canary' | 'rolled-back' | 'needs-clean-rebuild';
  baseModelId: string;
  baseDigest: string;
  schemaFingerprint: string;
  datasetRevisionId: string;
  autoRollback: boolean;
  needsCleanRebuild: boolean;
  approvedBy: string;
  approvedAt: string;
  rollbackQuestionId: string;
  revision: number;
}

interface SmrterLearningTrackServiceLike {
  listTracks(
    tenantId: string | null,
    projectId: string,
    options?: {
      status?:
        | 'draft'
        | 'active'
        | 'canary'
        | 'rolled-back'
        | 'needs-clean-rebuild'
        | 'all';
      route?: 'generation' | 'decision';
      recipe?: 'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe';
      limit?: number;
    },
  ): Promise<SmrterLearningTrackLike[]>;
  getTrack(
    tenantId: string | null,
    projectId: string,
    trackKey: string,
  ): Promise<SmrterLearningTrackLike | null>;
  configureTrack(input: {
    principal: unknown;
    tenantId: string | null;
    projectId: string;
    trackKey: string;
    recipe: 'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe';
    selector?: Record<string, unknown>;
    datasetRevisionId?: string;
    baseModelId?: string;
    baseDigest?: string;
    schemaFingerprint?: string;
    autoRollback?: boolean;
    watchConfig?: Record<string, unknown>;
    expectedRevision?: number;
  }): Promise<SmrterLearningTrackLike>;
  promoteTrack(input: {
    principal: unknown;
    tenantId: string | null;
    projectId: string;
    trackKey: string;
    target: Record<string, unknown>;
    selector?: Record<string, unknown>;
    datasetRevisionId?: string;
    candidate?: unknown;
    adapterBytes?: Uint8Array;
    evaluation: unknown;
    bareBaseEvaluation?: unknown;
    baseModelId?: string;
    baseDigest?: string;
    schemaFingerprint?: string;
    autoRollback?: boolean;
    watchConfig?: Record<string, unknown>;
    expectedRevision?: number;
  }): Promise<SmrterLearningTrackLike>;
  startCanary(input: {
    principal: unknown;
    tenantId: string | null;
    projectId: string;
    trackKey: string;
    target: Record<string, unknown>;
    selector?: Record<string, unknown>;
    datasetRevisionId?: string;
    candidate?: unknown;
    adapterBytes?: Uint8Array;
    evaluation: unknown;
    bareBaseEvaluation?: unknown;
    baseModelId?: string;
    baseDigest?: string;
    schemaFingerprint?: string;
    autoRollback?: boolean;
    watchConfig?: Record<string, unknown>;
    expectedRevision?: number;
  }): Promise<SmrterLearningTrackLike>;
  rollbackTrack(input: {
    principal: unknown;
    tenantId: string | null;
    projectId: string;
    trackKey: string;
    expectedRevision?: number;
  }): Promise<{
    track: SmrterLearningTrackLike;
    rolledBack: boolean;
    replay: boolean;
  }>;
}

interface SmrterCanaryMonitorLike {
  evaluateCanary(input: {
    tenantId: string | null;
    projectId: string;
    trackKey: string;
    promptKey?: string;
    windowKey?: string;
  }): Promise<{
    status: string;
    breached: boolean;
    breaches: Array<{ kind: string; summary: string }>;
    action: string;
    track: SmrterLearningTrackLike;
    replay: boolean;
  }>;
}

export interface SmrterServerModuleLike {
  DailyLogService: {
    create(options: {
      db: DatabaseInterface;
    }): Promise<SmrterDailyLogServiceLike>;
  };
  TriageService: {
    create(options: {
      db: DatabaseInterface;
    }): Promise<SmrterTriageServiceLike>;
  };
  EvidenceEngine: {
    create(options: {
      db: DatabaseInterface;
    }): Promise<SmrterEvidenceEngineLike>;
  };
  TrainingStudioExporter: {
    create(options: {
      db: DatabaseInterface;
    }): Promise<SmrterTrainingStudioExporterLike>;
  };
  LearningTrackService: {
    create(options: {
      db: DatabaseInterface;
    }): Promise<SmrterLearningTrackServiceLike>;
  };
  CanaryMonitor: {
    create(
      options: { db: DatabaseInterface },
      monitorOptions?: { trackService?: SmrterLearningTrackServiceLike },
    ): Promise<SmrterCanaryMonitorLike>;
  };
  SMRTER_EVIDENCE_EXPORT_PERMISSION: string;
  SMRTER_TRACKS_MANAGE_PERMISSION: string;
  smrterPrincipalFromPermissions(
    permissions: Iterable<string>,
    options?: { id?: string; tenantId?: string | null },
  ): unknown;
}

let smrterServerLoaderOverride:
  | (() => SmrterServerModuleLike | Promise<SmrterServerModuleLike>)
  | undefined;

/**
 * Override the dynamic `@happyvertical/smrter/server` loader (used by CLI unit
 * tests so `@happyvertical/smrt-cli` tests remain independent of
 * `@happyvertical/smrter` build artifacts).
 */
export function setSmrterServerModuleLoader(
  loader:
    | (() => SmrterServerModuleLike | Promise<SmrterServerModuleLike>)
    | undefined,
): void {
  smrterServerLoaderOverride = loader;
}

async function loadSmrterServerModule(): Promise<SmrterServerModuleLike> {
  if (smrterServerLoaderOverride) {
    return await smrterServerLoaderOverride();
  }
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
    'Package @happyvertical/smrter is not installed in this project. Install @happyvertical/smrter to use `smrt smrter` commands.',
  );
}

async function resolveCliDatabase(injected?: DatabaseInterface): Promise<{
  db: DatabaseInterface;
  ownsDb: boolean;
  displayDb: string;
}> {
  if (injected) {
    return { db: injected, ownsDb: false, displayDb: 'injected' };
  }
  const { getPackageConfig } = await import('@happyvertical/smrt-config');
  const { DEFAULT_CLI_CONFIG } = await import('../config.js');
  const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);
  const dbUrl = config.database?.url || process.env.DATABASE_URL || ':memory:';
  const dbType = config.database?.type || 'sqlite';
  const displayDb = formatDatabaseDisplayUrl(dbType, dbUrl);
  const { getDatabase } = await import('@happyvertical/sql');
  const db = await getDatabase({ type: dbType, url: dbUrl });
  return { db, ownsDb: true, displayDb };
}

export interface SmrterLogsCliOptions {
  tenant?: string;
  global?: boolean;
  project?: string;
  window?: string;
  principal?: string;
  permissions?: string;
  run?: boolean;
  limit?: string | number;
  json?: boolean;
  db?: DatabaseInterface;
}

export interface SmrterTriageCliOptions {
  tenant?: string;
  global?: boolean;
  project?: string;
  window?: string;
  run?: boolean;
  dismiss?: string;
  snooze?: string;
  until?: string;
  status?: string;
  category?: string;
  limit?: string | number;
  json?: boolean;
  db?: DatabaseInterface;
}

export interface SmrterDatasetCliOptions {
  tenant?: string;
  global?: boolean;
  project?: string;
  action?: string;
  track?: string;
  revision?: string;
  mode?: string;
  title?: string;
  output?: string;
  principal?: string;
  permissions?: string;
  limit?: string | number;
  json?: boolean;
  db?: DatabaseInterface;
}

export interface SmrterTracksCliOptions {
  tenant?: string;
  global?: boolean;
  project?: string;
  action?: string;
  track?: string;
  recipe?: string;
  status?: string;
  selector?: string;
  target?: string;
  candidate?: string;
  adapter?: string;
  evaluation?: string;
  'bare-base-evaluation'?: string;
  bareBaseEvaluation?: string;
  'dataset-revision'?: string;
  datasetRevision?: string;
  'base-model'?: string;
  baseModel?: string;
  'base-digest'?: string;
  baseDigest?: string;
  'schema-fingerprint'?: string;
  schemaFingerprint?: string;
  watch?: string;
  'auto-rollback'?: boolean;
  autoRollback?: boolean;
  'expected-revision'?: string | number;
  expectedRevision?: string | number;
  evaluate?: boolean;
  prompt?: string;
  window?: string;
  principal?: string;
  permissions?: string;
  limit?: string | number;
  json?: boolean;
  db?: DatabaseInterface;
}

export function formatSmrterTracksSummary(
  tracks: ReadonlyArray<SmrterLearningTrackLike>,
): string {
  if (tracks.length === 0) {
    return 'No smrter learning tracks found for the requested scope.';
  }
  const lines: string[] = [];
  for (const track of tracks) {
    const basePart = track.baseModelId ? ` base=${track.baseModelId}` : '';
    const autoRbPart = track.autoRollback ? ' autoRollback=true' : '';
    const dirtyPart = track.needsCleanRebuild ? ' dirty=true' : '';
    lines.push(
      `[${track.trackKey}] project=${track.projectId} recipe=${track.recipe} route=${track.route} status=${track.status} bindingRev=${track.bindingRevision} rev=${track.revision}${basePart}${autoRbPart}${dirtyPart}`,
    );
  }
  return lines.join('\n');
}

function readJsonOrFileOption(raw: string, flagName: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new TypeError(`${flagName} requires a JSON string or file path.`);
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  const fullPath = resolve(process.cwd(), trimmed);
  if (!existsSync(fullPath)) {
    throw new Error(`File not found for ${flagName}: ${fullPath}`);
  }
  return readFileSync(fullPath, 'utf8');
}

export function formatSmrterDatasetRevisionsSummary(
  revisions: ReadonlyArray<SmrterDatasetRevisionLike>,
): string {
  if (revisions.length === 0) {
    return 'No smrter dataset revisions found for the requested scope.';
  }
  const lines: string[] = [];
  for (const rev of revisions) {
    const shortDigest = rev.digest ? rev.digest.slice(0, 19) : 'unassigned';
    const trackPart = rev.trackKey ? ` track=${rev.trackKey}` : '';
    const dirtyPart = rev.needsCleanRebuild
      ? ` status=needs-clean-rebuild(${rev.invalidatedReason || 'invalidated'})`
      : ' status=ready';
    lines.push(
      `[${String(rev.id ?? 'unknown')}] project=${rev.projectId}${trackPart} mode=${rev.exportMode} cases=${rev.caseCount} (train=${rev.trainCount},dev=${rev.developmentCount},test=${rev.testCount}) digest=${shortDigest}${dirtyPart}`,
    );
  }
  return lines.join('\n');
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

export function formatSmrterTriageSummary(
  items: ReadonlyArray<{
    fingerprint: string;
    rung: number;
    category: string;
    status: string;
    failureCode: string;
    packageOrClass: string;
    promptKey: string;
    occurrences: number;
    windowRate: number;
    snoozedUntil: string | null;
  }>,
): string {
  if (items.length === 0) {
    return 'No smrter triage items found for the requested scope.';
  }
  const lines: string[] = [];
  for (const item of items) {
    const shortFp = item.fingerprint.slice(0, 12);
    const ratePct = (item.windowRate * 100).toFixed(1);
    const snoozeSuffix = item.snoozedUntil
      ? ` snoozedUntil=${item.snoozedUntil}`
      : '';
    const promptSuffix = item.promptKey ? ` prompt=${item.promptKey}` : '';
    lines.push(
      `[rung-${item.rung}:${item.category}] fp=${shortFp} status=${item.status} code=${item.failureCode} target=${item.packageOrClass}${promptSuffix} occurrences=${item.occurrences} rate=${ratePct}%${snoozeSuffix}`,
    );
  }
  return lines.join('\n');
}

const VALID_TRIAGE_STATUSES = new Set(['open', 'dismissed', 'snoozed', 'all']);
const VALID_TRIAGE_CATEGORIES = new Set([
  'bug',
  'instruction',
  'tier-drift',
  'model-gap',
]);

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
      const permissions =
        options.permissions !== undefined
          ? options.permissions
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [`project:${projectId}:read`];
      const viewer: ReferenceViewer = {
        tenantId,
        principalId,
        projectId,
        permissions,
      };

      let db: DatabaseInterface | undefined;
      let ownsDb = false;

      try {
        const resolved = await resolveCliDatabase(options.db);
        db = resolved.db;
        ownsDb = resolved.ownsDb;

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

        console.log(`\nsmrter daily logs (${resolved.displayDb})\n`);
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

  'smrter triage': {
    name: 'smrter triage',
    aliases: ['smrter:triage'],
    description:
      'Run, list, dismiss, or snooze 4-rung periodic introspection triage items',
    args: ['[projectId]'],
    options: {
      tenant: {
        type: 'string',
        description: 'Tenant ID for tenant-scoped operational triage',
      },
      global: {
        type: 'boolean',
        description:
          'Use global zero-PII smrt-internals scope (tenantId: null)',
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
      run: {
        type: 'boolean',
        description: 'Execute an incremental 4-rung triage pass before listing',
        default: false,
      },
      dismiss: {
        type: 'string',
        description: 'Dismiss a triage item by ID or SHA-256 fingerprint',
      },
      snooze: {
        type: 'string',
        description: 'Snooze a triage item by ID or SHA-256 fingerprint',
      },
      until: {
        type: 'string',
        description:
          'ISO-8601 UTC timestamp for --snooze (defaults to 24h from now)',
      },
      status: {
        type: 'string',
        description:
          'Filter by status: open, dismissed, snoozed, or all (default open)',
      },
      category: {
        type: 'string',
        description:
          'Filter by category: bug, instruction, tier-drift, or model-gap',
      },
      limit: {
        type: 'string',
        description: 'Maximum number of triage items to list (default 50)',
      },
      json: {
        type: 'boolean',
        description: 'Output machine-readable JSON',
        default: false,
      },
    },
    handler: async (args: string[], rawOptions: unknown) => {
      const options = (rawOptions ?? {}) as SmrterTriageCliOptions;
      if (!options.global && !options.tenant?.trim()) {
        console.error(
          'Usage: smrt smrter triage [projectId] (--tenant <id> | --global) [--run] [--dismiss <id|fp>] [--snooze <id|fp> --until <ISO>] [--json]',
        );
        process.exitCode = 2;
        return;
      }
      if (options.global && options.tenant?.trim()) {
        console.error('Cannot combine --tenant and --global.');
        process.exitCode = 2;
        return;
      }
      if (options.dismiss?.trim() && options.snooze?.trim()) {
        console.error('Cannot combine --dismiss and --snooze in one command.');
        process.exitCode = 2;
        return;
      }

      const statusRaw = options.status?.trim();
      if (statusRaw && !VALID_TRIAGE_STATUSES.has(statusRaw)) {
        console.error(
          `Invalid --status "${statusRaw}". Expected open, dismissed, snoozed, or all.`,
        );
        process.exitCode = 2;
        return;
      }

      const categoryRaw = options.category?.trim();
      if (categoryRaw && !VALID_TRIAGE_CATEGORIES.has(categoryRaw)) {
        console.error(
          `Invalid --category "${categoryRaw}". Expected bug, instruction, tier-drift, or model-gap.`,
        );
        process.exitCode = 2;
        return;
      }

      const tenantId = options.global ? null : (options.tenant?.trim() ?? null);
      const projectId = (options.project ?? args[0] ?? '').trim() || undefined;

      let db: DatabaseInterface | undefined;
      let ownsDb = false;

      try {
        const resolved = await resolveCliDatabase(options.db);
        db = resolved.db;
        ownsDb = resolved.ownsDb;

        const { TriageService } = await loadSmrterServerModule();
        const service = await TriageService.create({ db });

        let passSummary:
          | Awaited<ReturnType<SmrterTriageServiceLike['runTriagePass']>>
          | undefined;
        if (options.run) {
          passSummary = await service.runTriagePass({
            tenantId,
            ...(projectId ? { projectId } : {}),
            ...(options.window ? { windowKey: options.window.trim() } : {}),
          });
        }

        let mutatedItem: SmrterTriageItemLike | null = null;
        if (options.dismiss?.trim()) {
          mutatedItem = await service.dismissItem(
            tenantId,
            options.dismiss.trim(),
          );
          if (!mutatedItem) {
            console.error(
              `Triage item not found in scope: ${options.dismiss.trim()}`,
            );
            process.exitCode = 1;
            return;
          }
        } else if (options.snooze?.trim()) {
          const defaultUntil = new Date(
            Date.now() + 24 * 60 * 60 * 1000,
          ).toISOString();
          const snoozedUntil = options.until?.trim() || defaultUntil;
          mutatedItem = await service.snoozeItem(
            tenantId,
            options.snooze.trim(),
            snoozedUntil,
          );
          if (!mutatedItem) {
            console.error(
              `Triage item not found in scope: ${options.snooze.trim()}`,
            );
            process.exitCode = 1;
            return;
          }
        }

        const parsedLimit = Number(options.limit ?? 50);
        const limit = Number.isFinite(parsedLimit) ? parsedLimit : 50;
        const effectiveStatus = (statusRaw ?? (mutatedItem ? 'all' : 'open')) as
          | 'open'
          | 'dismissed'
          | 'snoozed'
          | 'all';

        const items = await service.listItems(tenantId, {
          ...(projectId ? { projectId } : {}),
          status: effectiveStatus,
          ...(categoryRaw
            ? {
                category: categoryRaw as
                  | 'bug'
                  | 'instruction'
                  | 'tier-drift'
                  | 'model-gap',
              }
            : {}),
          limit,
        });

        if (options.json) {
          console.log(
            JSON.stringify(
              {
                tenantId,
                projectId: projectId ?? null,
                ...(passSummary ? { pass: passSummary } : {}),
                ...(mutatedItem ? { updated: mutatedItem } : {}),
                items,
              },
              null,
              2,
            ),
          );
          return;
        }

        console.log(`\nsmrter triage (${resolved.displayDb})\n`);
        console.log(formatSmrterTriageSummary(items));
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

  'smrter dataset': {
    name: 'smrter dataset',
    aliases: ['smrter:dataset'],
    description:
      'List curated dataset revisions or export deterministic Training Studio v1 JSON bundles',
    args: ['[action]', '[projectId]'],
    options: {
      tenant: {
        type: 'string',
        description: 'Tenant ID for tenant-scoped curated datasets',
      },
      global: {
        type: 'boolean',
        description: 'Use global scope (tenantId: null)',
        default: false,
      },
      project: {
        type: 'string',
        description: 'Project ID (may also be passed as positional arg)',
      },
      track: {
        type: 'string',
        description: 'Optional learning track key filter',
      },
      revision: {
        type: 'string',
        description: 'Existing published SmrterDatasetRevision ID to export',
      },
      mode: {
        type: 'string',
        description:
          'Export mode: full (Studio import) or training-only (MLX qualification, zero test cases)',
      },
      title: {
        type: 'string',
        description:
          'Dataset manifest title when publishing a new revision on export',
      },
      output: {
        type: 'string',
        description: 'Write canonical Studio v1 UTF-8 JSON export to file path',
      },
      principal: {
        type: 'string',
        description: 'Operator principal ID recorded on published revisions',
      },
      permissions: {
        type: 'string',
        description:
          'Comma-separated permission slugs held by principal (defaults to smrter.evidence.export for local CLI operator)',
      },
      limit: {
        type: 'string',
        description: 'Maximum revisions to list (default 25)',
      },
      json: {
        type: 'boolean',
        description: 'Output machine-readable JSON',
        default: false,
      },
    },
    handler: async (args: string[], rawOptions: unknown) => {
      const options = (rawOptions ?? {}) as SmrterDatasetCliOptions;
      const firstArg = (args[0] ?? '').trim();
      const secondArg = (args[1] ?? '').trim();
      const hasExplicitAction =
        Boolean(secondArg) || firstArg === 'list' || firstArg === 'export';
      const action = (
        options.action?.trim() || (hasExplicitAction ? firstArg : 'list')
      ).toLowerCase();

      if (action !== 'list' && action !== 'export') {
        console.error(
          `Invalid dataset action "${action}". Expected "list" or "export".`,
        );
        process.exitCode = 2;
        return;
      }

      const positionalProject = hasExplicitAction
        ? (args[1] ?? '').trim()
        : firstArg;
      const projectId = (options.project ?? positionalProject).trim();

      if (!options.global && !options.tenant?.trim()) {
        console.error(
          'Usage: smrt smrter dataset <list|export> <projectId> (--tenant <id> | --global) [--mode full|training-only] [--revision <id>] [--output <path>] [--json]',
        );
        process.exitCode = 2;
        return;
      }
      if (options.global && options.tenant?.trim()) {
        console.error('Cannot combine --tenant and --global.');
        process.exitCode = 2;
        return;
      }
      if (action === 'list' && !projectId) {
        console.error(
          'Specify <projectId> (or --project <id>) for `smrt smrter dataset list`.',
        );
        process.exitCode = 2;
        return;
      }
      if (action === 'export' && !projectId && !options.revision?.trim()) {
        console.error(
          'Specify <projectId> (to publish and export reviewed cases) or --revision <id> (to export an existing revision).',
        );
        process.exitCode = 2;
        return;
      }

      const modeRaw = options.mode?.trim();
      if (modeRaw && modeRaw !== 'full' && modeRaw !== 'training-only') {
        console.error(
          `Invalid --mode "${modeRaw}". Expected "full" or "training-only".`,
        );
        process.exitCode = 2;
        return;
      }
      const exportMode = modeRaw as 'full' | 'training-only' | undefined;
      const tenantId = options.global ? null : (options.tenant?.trim() ?? null);
      const principalId = (options.principal ?? 'cli-operator').trim();

      let db: DatabaseInterface | undefined;
      let ownsDb = false;

      try {
        const resolved = await resolveCliDatabase(options.db);
        db = resolved.db;
        ownsDb = resolved.ownsDb;

        const mod = await loadSmrterServerModule();
        const exporter = await mod.TrainingStudioExporter.create({ db });

        if (action === 'list') {
          const engine = await mod.EvidenceEngine.create({ db });
          const parsedLimit = Number(options.limit ?? 25);
          const limit = Number.isFinite(parsedLimit) ? parsedLimit : 25;
          const [revisions, summary] = await Promise.all([
            exporter.listRevisions(tenantId, projectId, {
              ...(options.track?.trim()
                ? { trackKey: options.track.trim() }
                : {}),
              ...(exportMode ? { exportMode } : {}),
              limit,
            }),
            engine.summarizeProjectEvidence(tenantId, projectId),
          ]);

          if (options.json) {
            console.log(
              JSON.stringify(
                {
                  tenantId,
                  projectId,
                  summary,
                  revisions,
                },
                null,
                2,
              ),
            );
            return;
          }

          console.log(`\nsmrter dataset revisions (${resolved.displayDb})\n`);
          console.log(
            `cases: nominated=${summary.nominated} reviewed=${summary.reviewed} heldOut=${summary.heldOut} tombstoned=${summary.tombstoned} dirtyRevisions=${summary.revisionsNeedingRebuild}`,
          );
          console.log(formatSmrterDatasetRevisionsSummary(revisions));
          return;
        }

        let effectiveProjectId = projectId;
        if (
          !effectiveProjectId &&
          options.revision?.trim() &&
          typeof exporter.getRevision === 'function'
        ) {
          const foundRev = await exporter.getRevision(
            tenantId,
            options.revision.trim(),
          );
          if (foundRev?.projectId) {
            effectiveProjectId = foundRev.projectId.trim();
          }
        }
        const permissionSlugs =
          options.permissions !== undefined
            ? options.permissions
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [
                mod.SMRTER_EVIDENCE_EXPORT_PERMISSION,
                ...(effectiveProjectId
                  ? [`project:${effectiveProjectId}:read`]
                  : []),
              ];

        const principal = mod.smrterPrincipalFromPermissions(permissionSlugs, {
          id: principalId,
          tenantId,
        });

        const exported = options.revision?.trim()
          ? await exporter.exportDatasetRevision({
              principal,
              tenantId,
              revisionId: options.revision.trim(),
              ...(exportMode ? { exportMode } : {}),
            })
          : await exporter.publishDatasetRevision({
              principal,
              tenantId,
              projectId,
              ...(options.track?.trim()
                ? { trackKey: options.track.trim() }
                : {}),
              title:
                options.title?.trim() ||
                `${projectId}${options.track?.trim() ? ` ${options.track.trim()}` : ''} curated dataset`.slice(
                  0,
                  120,
                ),
              exportMode: exportMode ?? 'full',
            });

        if (options.output?.trim()) {
          const outPath = resolve(process.cwd(), options.output.trim());
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, exported.json, 'utf8');
          if (!options.json) {
            console.log(
              `Exported Studio v1 dataset revision ${String(exported.revision.id)} (${exported.revision.caseCount} cases, mode=${exported.revision.exportMode}) to ${outPath}`,
            );
            return;
          }
        }

        // Canonical Studio v1 compact UTF-8 JSON directly to stdout.
        console.log(exported.json);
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

  'smrter tracks': {
    name: 'smrter tracks',
    aliases: ['smrter:tracks'],
    description:
      'List, promote, canary, or roll back governed per-project learning tracks',
    args: ['[action]', '[projectId]'],
    options: {
      tenant: {
        type: 'string',
        description: 'Tenant ID for tenant-scoped learning tracks',
      },
      global: {
        type: 'boolean',
        description: 'Use global structural scope (tenantId: null)',
        default: false,
      },
      project: {
        type: 'string',
        description: 'Project ID (may also be passed as positional arg)',
      },
      track: {
        type: 'string',
        description:
          'Learning track key (required for promote/canary/rollback)',
      },
      recipe: {
        type: 'string',
        description:
          'Track recipe when creating/filtering: prompt-only, sft-lora, dpo-lora, or decision-probe',
      },
      status: {
        type: 'string',
        description:
          'Status filter for list: draft, active, canary, rolled-back, needs-clean-rebuild, or all',
      },
      selector: {
        type: 'string',
        description: 'JSON selector object or path to JSON file',
      },
      target: {
        type: 'string',
        description:
          'JSON target binding object or path to JSON file (required for promote/canary)',
      },
      candidate: {
        type: 'string',
        description:
          'Training Studio v1 ModelCandidate JSON string or file path',
      },
      adapter: {
        type: 'string',
        description:
          'Optional adapters.safetensors file path verified against candidate.adapter SHA-256',
      },
      evaluation: {
        type: 'string',
        description:
          'Held-out evaluation report JSON string or file path (required for promote/canary)',
      },
      'bare-base-evaluation': {
        type: 'string',
        description:
          'Bare-base held-out evaluation JSON string or file path (required on base/schema drift)',
      },
      'dataset-revision': {
        type: 'string',
        description: 'Linked SmrterDatasetRevision ID',
      },
      'base-model': {
        type: 'string',
        description: 'Base model ID (when promoting non-MLX recipes)',
      },
      'base-digest': {
        type: 'string',
        description:
          'Base model SHA-256 digest (when promoting non-MLX recipes)',
      },
      'schema-fingerprint': {
        type: 'string',
        description: 'Target contract/output schema fingerprint',
      },
      watch: {
        type: 'string',
        description:
          'JSON canary watch thresholds (minCalls, maxRepairRate, ...)',
      },
      'auto-rollback': {
        type: 'boolean',
        description:
          'Opt into automatic atomic single-track rollback on canary breach',
      },
      'expected-revision': {
        type: 'string',
        description: 'Optional optimistic-concurrency revision guard',
      },
      evaluate: {
        type: 'boolean',
        description:
          'Evaluate the active canary watch window via CanaryMonitor',
        default: false,
      },
      prompt: {
        type: 'string',
        description: 'Prompt key override for --evaluate canary comparison',
      },
      window: {
        type: 'string',
        description: 'UTC calendar day window (YYYY-MM-DD) for canary alerts',
      },
      principal: {
        type: 'string',
        description: 'Operator principal ID recorded on approvals',
      },
      permissions: {
        type: 'string',
        description:
          'Comma-separated permission slugs held by principal (defaults to smrter.tracks.manage for local CLI operator)',
      },
      limit: {
        type: 'string',
        description: 'Maximum tracks to list (default 50)',
      },
      json: {
        type: 'boolean',
        description: 'Output machine-readable JSON',
        default: false,
      },
    },
    handler: async (args: string[], rawOptions: unknown) => {
      const options = (rawOptions ?? {}) as SmrterTracksCliOptions;
      const firstArg = (args[0] ?? '').trim();
      const secondArg = (args[1] ?? '').trim();
      const knownActions = new Set(['list', 'promote', 'canary', 'rollback']);
      const hasExplicitAction =
        Boolean(secondArg) || knownActions.has(firstArg.toLowerCase());
      const action = (
        options.action?.trim() || (hasExplicitAction ? firstArg : 'list')
      ).toLowerCase();

      if (!knownActions.has(action)) {
        console.error(
          `Invalid tracks action "${action}". Expected "list", "promote", "canary", or "rollback".`,
        );
        process.exitCode = 2;
        return;
      }

      const positionalProject = hasExplicitAction ? secondArg : firstArg;
      const projectId = (options.project ?? positionalProject).trim();

      if (!options.global && !options.tenant?.trim()) {
        console.error(
          'Usage: smrt smrter tracks <list|promote|canary|rollback> <projectId> (--tenant <id> | --global) [--track <key>] [--json]',
        );
        process.exitCode = 2;
        return;
      }
      if (options.global && options.tenant?.trim()) {
        console.error('Cannot combine --tenant and --global.');
        process.exitCode = 2;
        return;
      }
      if (!projectId) {
        console.error(
          'Specify <projectId> (or --project <id>) for `smrt smrter tracks`.',
        );
        process.exitCode = 2;
        return;
      }

      const trackKey = (options.track ?? '').trim();
      if (action !== 'list' && !trackKey) {
        console.error(
          `Specify --track <trackKey> for \`smrt smrter tracks ${action}\`.`,
        );
        process.exitCode = 2;
        return;
      }

      const tenantId = options.global ? null : (options.tenant?.trim() ?? null);
      const principalId = (options.principal ?? 'cli-operator').trim();

      let db: DatabaseInterface | undefined;
      let ownsDb = false;

      try {
        const resolved = await resolveCliDatabase(options.db);
        db = resolved.db;
        ownsDb = resolved.ownsDb;

        const mod = await loadSmrterServerModule();
        const trackService = await mod.LearningTrackService.create({ db });

        if (action === 'list') {
          const parsedLimit = Number(options.limit ?? 50);
          const limit = Number.isFinite(parsedLimit) ? parsedLimit : 50;
          const tracks = await trackService.listTracks(tenantId, projectId, {
            ...(options.status?.trim()
              ? {
                  status: options.status.trim() as
                    | 'draft'
                    | 'active'
                    | 'canary'
                    | 'rolled-back'
                    | 'needs-clean-rebuild'
                    | 'all',
                }
              : {}),
            ...(options.recipe?.trim()
              ? {
                  recipe: options.recipe.trim() as
                    | 'prompt-only'
                    | 'sft-lora'
                    | 'dpo-lora'
                    | 'decision-probe',
                }
              : {}),
            limit,
          });

          if (options.json) {
            console.log(
              JSON.stringify({ tenantId, projectId, tracks }, null, 2),
            );
            return;
          }

          console.log(`\nsmrter learning tracks (${resolved.displayDb})\n`);
          console.log(formatSmrterTracksSummary(tracks));
          return;
        }

        // Optional canary watch-window evaluation (`smrt smrter tracks canary <projectId> --track <k> --evaluate`).
        if (action === 'canary' && options.evaluate) {
          const monitor = await mod.CanaryMonitor.create(
            { db },
            { trackService },
          );
          const result = await monitor.evaluateCanary({
            tenantId,
            projectId,
            trackKey,
            ...(options.prompt?.trim()
              ? { promptKey: options.prompt.trim() }
              : {}),
            ...(options.window?.trim()
              ? { windowKey: options.window.trim() }
              : {}),
          });
          if (options.json) {
            console.log(JSON.stringify(result, null, 2));
            return;
          }
          console.log(
            `[canary:${trackKey}] status=${result.status} breached=${result.breached} action=${result.action} trackStatus=${result.track.status}`,
          );
          return;
        }

        const permissionSlugs =
          options.permissions !== undefined
            ? options.permissions
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [mod.SMRTER_TRACKS_MANAGE_PERMISSION];

        const principal = mod.smrterPrincipalFromPermissions(permissionSlugs, {
          id: principalId,
          tenantId,
        });

        const rawExpectedRev =
          options['expected-revision'] ?? options.expectedRevision;
        const expectedRevision =
          rawExpectedRev !== undefined && String(rawExpectedRev).trim() !== ''
            ? Number(rawExpectedRev)
            : undefined;

        if (action === 'rollback') {
          const rolled = await trackService.rollbackTrack({
            principal,
            tenantId,
            projectId,
            trackKey,
            ...(expectedRevision !== undefined ? { expectedRevision } : {}),
          });
          if (options.json) {
            console.log(JSON.stringify(rolled, null, 2));
            return;
          }
          console.log(
            `Rolled back track "${trackKey}" in project "${projectId}" (status=${rolled.track.status}, bindingRev=${rolled.track.bindingRevision}, replay=${rolled.replay})`,
          );
          return;
        }

        // `promote` or `canary`
        if (!options.target?.trim()) {
          console.error(
            `Specify --target <json|file> for \`smrt smrter tracks ${action}\`.`,
          );
          process.exitCode = 2;
          return;
        }
        if (!options.evaluation?.trim()) {
          console.error(
            `Specify --evaluation <json|file> for \`smrt smrter tracks ${action}\`.`,
          );
          process.exitCode = 2;
          return;
        }

        const parsedTargetRaw = readJsonOrFileOption(
          options.target,
          '--target',
        );
        const parsedTarget = (
          typeof parsedTargetRaw === 'string'
            ? JSON.parse(parsedTargetRaw)
            : parsedTargetRaw
        ) as Record<string, unknown>;

        const parsedSelector = options.selector?.trim()
          ? ((typeof readJsonOrFileOption(options.selector, '--selector') ===
            'string'
              ? JSON.parse(
                  readJsonOrFileOption(
                    options.selector,
                    '--selector',
                  ) as string,
                )
              : readJsonOrFileOption(options.selector, '--selector')) as Record<
              string,
              unknown
            >)
          : undefined;

        const parsedWatch = options.watch?.trim()
          ? ((typeof readJsonOrFileOption(options.watch, '--watch') === 'string'
              ? JSON.parse(
                  readJsonOrFileOption(options.watch, '--watch') as string,
                )
              : readJsonOrFileOption(options.watch, '--watch')) as Record<
              string,
              unknown
            >)
          : undefined;

        const candidate = options.candidate?.trim()
          ? readJsonOrFileOption(options.candidate, '--candidate')
          : undefined;
        const adapterBytes = options.adapter?.trim()
          ? new Uint8Array(
              readFileSync(resolve(process.cwd(), options.adapter.trim())),
            )
          : undefined;
        const evaluation = readJsonOrFileOption(
          options.evaluation,
          '--evaluation',
        );
        const rawBareBase =
          options['bare-base-evaluation'] ?? options.bareBaseEvaluation;
        const bareBaseParsed = rawBareBase?.trim()
          ? readJsonOrFileOption(rawBareBase, '--bare-base-evaluation')
          : undefined;
        const bareBaseEvaluation =
          typeof bareBaseParsed === 'string'
            ? JSON.parse(bareBaseParsed)
            : bareBaseParsed;

        const datasetRevisionId = (
          options['dataset-revision'] ??
          options.datasetRevision ??
          ''
        ).trim();
        const baseModelId = (
          options['base-model'] ??
          options.baseModel ??
          ''
        ).trim();
        const baseDigest = (
          options['base-digest'] ??
          options.baseDigest ??
          ''
        ).trim();
        const schemaFingerprint = (
          options['schema-fingerprint'] ??
          options.schemaFingerprint ??
          ''
        ).trim();
        const autoRollback = options['auto-rollback'] ?? options.autoRollback;

        // If the track does not exist yet and `--recipe` was provided, create it as draft first.
        const existingTrack = await trackService.getTrack(
          tenantId,
          projectId,
          trackKey,
        );
        if (!existingTrack && options.recipe?.trim()) {
          await trackService.configureTrack({
            principal,
            tenantId,
            projectId,
            trackKey,
            recipe: options.recipe.trim() as
              | 'prompt-only'
              | 'sft-lora'
              | 'dpo-lora'
              | 'decision-probe',
            ...(parsedSelector ? { selector: parsedSelector } : {}),
            ...(datasetRevisionId ? { datasetRevisionId } : {}),
            ...(baseModelId ? { baseModelId } : {}),
            ...(baseDigest ? { baseDigest } : {}),
            ...(schemaFingerprint ? { schemaFingerprint } : {}),
            ...(autoRollback !== undefined ? { autoRollback } : {}),
            ...(parsedWatch ? { watchConfig: parsedWatch } : {}),
          });
        }

        const promotionPayload = {
          principal,
          tenantId,
          projectId,
          trackKey,
          target: parsedTarget,
          ...(parsedSelector ? { selector: parsedSelector } : {}),
          ...(datasetRevisionId ? { datasetRevisionId } : {}),
          ...(candidate !== undefined ? { candidate } : {}),
          ...(adapterBytes ? { adapterBytes } : {}),
          evaluation,
          ...(bareBaseEvaluation !== undefined ? { bareBaseEvaluation } : {}),
          ...(baseModelId ? { baseModelId } : {}),
          ...(baseDigest ? { baseDigest } : {}),
          ...(schemaFingerprint ? { schemaFingerprint } : {}),
          ...(autoRollback !== undefined ? { autoRollback } : {}),
          ...(parsedWatch ? { watchConfig: parsedWatch } : {}),
          ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        };

        const updated =
          action === 'canary'
            ? await trackService.startCanary(promotionPayload)
            : await trackService.promoteTrack(promotionPayload);

        if (options.json) {
          console.log(JSON.stringify({ track: updated }, null, 2));
          return;
        }

        console.log(
          `${action === 'canary' ? 'Started canary on' : 'Promoted'} track "${updated.trackKey}" in project "${updated.projectId}" (status=${updated.status}, bindingRev=${updated.bindingRevision}, rev=${updated.revision})`,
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
