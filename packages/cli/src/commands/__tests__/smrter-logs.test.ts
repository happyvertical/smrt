import type { ReferenceViewer } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type SmrterServerModuleLike,
  setSmrterServerModuleLoader,
  smrterCommands,
} from '../smrter.js';

describe('smrt smrter logs CLI command (#6562)', () => {
  let db: DatabaseInterface;
  let storedLogs: Array<{
    tenantId: string | null;
    projectId: string;
    windowKey: string;
    status: string;
  }>;
  let seenViewers: ReferenceViewer[];

  beforeEach(() => {
    db = { query: vi.fn() } as unknown as DatabaseInterface;
    storedLogs = [];
    seenViewers = [];

    const stubServer: SmrterServerModuleLike = {
      DailyLogService: {
        async create() {
          return {
            async runDailyIntrospectionPass(input) {
              const windowKey = input.windowKey ?? '2026-12-27';
              const existing = storedLogs.find(
                (l) =>
                  l.tenantId === input.tenantId &&
                  l.projectId === input.projectId &&
                  l.windowKey === windowKey,
              );
              if (!existing) {
                storedLogs.push({
                  tenantId: input.tenantId,
                  projectId: input.projectId,
                  windowKey,
                  status: 'green',
                });
              }
              return { created: !existing };
            },
            async listLogs(tenantId, projectId) {
              return storedLogs
                .filter(
                  (l) => l.tenantId === tenantId && l.projectId === projectId,
                )
                .map((l) => ({ windowKey: l.windowKey }));
            },
            async renderDailyLogForViewer(viewer, options) {
              seenViewers.push(viewer);
              const found = storedLogs.find(
                (l) =>
                  l.tenantId === options.tenantId &&
                  l.projectId === options.projectId &&
                  l.windowKey === options.windowKey,
              );
              if (!found) return null;
              const hasProjectRead = (viewer.permissions ?? []).includes(
                `project:${options.projectId}:read`,
              );
              return {
                windowKey: found.windowKey,
                projectId: found.projectId,
                status: found.status,
                runCount: 0,
                callCount: 0,
                totalTokens: 0,
                outcomeCount: 0,
                openQuestionCount: 0,
                waitingApprovalCount: 0,
                introspectionLlmCalls: 0,
                evidence: hasProjectRead ? [{ sourceId: 'ev-1' }] : [],
                retrievalGaps: [],
              };
            },
          };
        },
      },
      TriageService: {
        async create() {
          throw new Error('unused');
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

  it('runs an incremental daily log pass and emits viewer-scoped JSON and text output', async () => {
    const command = smrterCommands['smrter logs'];
    expect(command?.aliases).toContain('smrter:logs');

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });

    await command?.handler?.(['proj-cli-1'], {
      tenant: 'tenant-cli',
      window: '2026-12-27',
      principal: 'operator-1',
      run: true,
      json: true,
      db,
    });

    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0] ?? '{}');
    expect(payload.tenantId).toBe('tenant-cli');
    expect(payload.projectId).toBe('proj-cli-1');
    expect(payload.logs).toHaveLength(1);
    expect(payload.logs[0]).toMatchObject({
      projectId: 'proj-cli-1',
      windowKey: '2026-12-27',
      status: 'green',
      introspectionLlmCalls: 0,
    });
    // Local CLI invocations without explicit --permissions receive `project:<projectId>:read`
    expect(seenViewers[0]?.permissions).toContain('project:proj-cli-1:read');

    lines.length = 0;
    await command?.handler?.(['proj-cli-1'], {
      tenant: 'tenant-cli',
      window: '2026-12-27',
      permissions: 'other.scope',
      db,
    });
    expect(seenViewers[1]?.permissions).toEqual(['other.scope']);
    expect(lines.join('\n')).toContain(
      '[2026-12-27] project=proj-cli-1 status=green',
    );
  });

  it('rejects missing projectId or missing tenant/--global scope with exitCode 2', async () => {
    const command = smrterCommands['smrter logs'];
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await command?.handler?.([], { tenant: 'tenant-cli', db });
    expect(process.exitCode).toBe(2);

    process.exitCode = undefined;
    await command?.handler?.(['proj-cli-1'], { db });
    expect(process.exitCode).toBe(2);
  });
});
