import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type SmrterServerModuleLike,
  setSmrterServerModuleLoader,
  smrterCommands,
} from '../smrter.js';

describe('smrt smrter triage CLI command (#6563)', () => {
  let db: DatabaseInterface;

  beforeEach(() => {
    db = { query: vi.fn() } as unknown as DatabaseInterface;
    const items = new Map<
      string,
      {
        id: string;
        tenantId: string | null;
        fingerprint: string;
        scope: string;
        projectId: string;
        category: 'bug' | 'instruction' | 'tier-drift' | 'model-gap';
        rung: number;
        packageOrClass: string;
        promptKey: string;
        failureCode: string;
        status: 'open' | 'dismissed' | 'snoozed';
        occurrences: number;
        windowRate: number;
        baselineRate: number;
        snoozedUntil: string | null;
        summary: string;
      }
    >();

    const stubServer: SmrterServerModuleLike = {
      DailyLogService: {
        async create() {
          throw new Error('unused');
        },
      },
      TriageService: {
        async create() {
          return {
            async runTriagePass(input) {
              const mode =
                input.tenantId === null ? 'smrt-internals' : 'project';
              const projectId =
                mode === 'smrt-internals'
                  ? 'smrt-internals'
                  : (input.projectId ?? '');
              const scope =
                mode === 'smrt-internals'
                  ? 'smrt-internals'
                  : projectId
                    ? `project:${projectId}`
                    : `tenant:${input.tenantId}`;
              const fp = `fp-${scope}-missing-cap`;
              if (mode === 'project' && !items.has(fp)) {
                items.set(fp, {
                  id: 'triage-1',
                  tenantId: input.tenantId,
                  fingerprint: fp,
                  scope,
                  projectId,
                  category: 'bug',
                  rung: 1,
                  packageOrClass: '@happyvertical/smrt-projects:WorkItem',
                  promptKey: 'smrt.cli.prompt',
                  failureCode: 'missing-capability',
                  status: 'open',
                  occurrences: 1,
                  windowRate: 1,
                  baselineRate: 1,
                  snoozedUntil: null,
                  summary:
                    '[bug] missing-capability on @happyvertical/smrt-projects:WorkItem',
                });
              }
              return {
                mode,
                scope,
                windowKey: input.windowKey ?? '2026-12-27',
                createdCount: mode === 'project' ? 1 : 0,
                updatedCount: 0,
                reopenedCount: 0,
                suppressedCount: 0,
                issuesFiledCount: mode === 'project' ? 1 : 0,
                proposalsCreatedCount: 0,
              };
            },
            async listItems(tenantId, options = {}) {
              return [...items.values()].filter((item) => {
                if (item.tenantId !== tenantId) return false;
                if (options.projectId && item.projectId !== options.projectId) {
                  return false;
                }
                if (
                  options.status &&
                  options.status !== 'all' &&
                  item.status !== options.status
                ) {
                  return false;
                }
                return true;
              });
            },
            async snoozeItem(tenantId, idOrFingerprint, snoozedUntil) {
              const found = [...items.values()].find(
                (i) =>
                  i.tenantId === tenantId &&
                  (i.fingerprint === idOrFingerprint ||
                    i.id === idOrFingerprint),
              );
              if (!found) return null;
              found.status = 'snoozed';
              found.snoozedUntil =
                snoozedUntil instanceof Date
                  ? snoozedUntil.toISOString()
                  : String(snoozedUntil);
              return found;
            },
            async dismissItem(tenantId, idOrFingerprint) {
              const found = [...items.values()].find(
                (i) =>
                  i.tenantId === tenantId &&
                  (i.fingerprint === idOrFingerprint ||
                    i.id === idOrFingerprint),
              );
              if (!found) return null;
              found.status = 'dismissed';
              found.snoozedUntil = null;
              return found;
            },
          };
        },
      },
      EvidenceEngine: {
        async create() {
          throw new Error('unused');
        },
      },
      TrainingStudioExporter: {
        async create() {
          throw new Error('unused');
        },
      },
      LearningTrackService: {
        async create() {
          throw new Error('unused');
        },
      },
      CanaryMonitor: {
        async create() {
          throw new Error('unused');
        },
      },
      SMRTER_EVIDENCE_EXPORT_PERMISSION: 'smrter.evidence.export',
      SMRTER_TRACKS_MANAGE_PERMISSION: 'smrter.tracks.manage',
      smrterPrincipalFromPermissions: (permissions, options) => ({
        permissions: [...permissions],
        ...options,
      }),
    };

    setSmrterServerModuleLoader(() => stubServer);
  });

  afterEach(() => {
    setSmrterServerModuleLoader(undefined);
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it('runs incremental triage, lists items in text and JSON, and supports --snooze and --dismiss', async () => {
    const command = smrterCommands['smrter triage'];
    expect(command?.aliases).toContain('smrter:triage');

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });

    await command?.handler?.(['proj-cli-triage'], {
      tenant: 'tenant-cli',
      window: '2026-12-27',
      run: true,
      json: true,
      db,
    });

    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0] ?? '{}');
    expect(payload.tenantId).toBe('tenant-cli');
    expect(payload.projectId).toBe('proj-cli-triage');
    expect(payload.items).toHaveLength(1);
    const fp: string = payload.items[0].fingerprint;
    expect(payload.items[0]).toMatchObject({
      category: 'bug',
      rung: 1,
      failureCode: 'missing-capability',
      status: 'open',
      occurrences: 1,
    });

    // Snooze item:
    lines.length = 0;
    await command?.handler?.(['proj-cli-triage'], {
      tenant: 'tenant-cli',
      snooze: fp,
      until: '2026-12-29T00:00:00.000Z',
      json: true,
      db,
    });
    const snoozedPayload = JSON.parse(lines[0] ?? '{}');
    expect(snoozedPayload.updated.status).toBe('snoozed');
    expect(snoozedPayload.updated.snoozedUntil).toBe(
      '2026-12-29T00:00:00.000Z',
    );

    // Dismiss item + text output:
    lines.length = 0;
    await command?.handler?.(['proj-cli-triage'], {
      tenant: 'tenant-cli',
      dismiss: fp,
      db,
    });
    expect(lines.join('\n')).toContain('status=dismissed');
  });

  it('supports --global smrt-internals triage and rejects invalid flag combinations with exitCode 2', async () => {
    const command = smrterCommands['smrter triage'];
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await command?.handler?.([], {
      global: true,
      window: '2026-12-27',
      run: true,
      json: true,
      db,
    });
    const globalPayload = JSON.parse(lines[0] ?? '{}');
    expect(globalPayload.tenantId).toBeNull();
    expect(globalPayload.pass.mode).toBe('smrt-internals');

    process.exitCode = undefined;
    await command?.handler?.([], { db });
    expect(process.exitCode).toBe(2);

    process.exitCode = undefined;
    await command?.handler?.([], {
      tenant: 'tenant-cli',
      global: true,
      db,
    });
    expect(process.exitCode).toBe(2);
  });
});
