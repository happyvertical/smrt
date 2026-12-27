import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type SmrterServerModuleLike,
  setSmrterServerModuleLoader,
  smrterCommands,
} from '../smrter.js';

function sha256(input: string | Uint8Array): string {
  return `sha256:${createHash('sha256').update(input).digest('hex')}`;
}

interface TestPrincipal {
  permissions: string[];
  id?: string;
  tenantId?: string | null;
}

describe('smrt smrter tracks CLI command (#6565)', () => {
  let db: DatabaseInterface;
  let tempDir: string;

  beforeEach(() => {
    db = { query: vi.fn() } as unknown as DatabaseInterface;
    tempDir = mkdtempSync(join(tmpdir(), 'smrter-cli-tracks-'));

    type StoredTrack = {
      id: string;
      tenantId: string | null;
      projectId: string;
      trackKey: string;
      recipe: 'prompt-only' | 'sft-lora' | 'dpo-lora' | 'decision-probe';
      route: 'generation' | 'decision';
      bindingRevision: number;
      status:
        | 'draft'
        | 'active'
        | 'canary'
        | 'rolled-back'
        | 'needs-clean-rebuild';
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
    };

    const tracks = new Map<string, StoredTrack>();
    const trackMapKey = (
      tenantId: string | null,
      projectId: string,
      trackKey: string,
    ) => `${String(tenantId)}\u0000${projectId}\u0000${trackKey}`;

    const assertManageAuthority = (rawPrincipal: unknown) => {
      const principal = rawPrincipal as TestPrincipal;
      const perms = new Set(principal?.permissions ?? []);
      if (!perms.has('smrter.tracks.manage')) {
        throw new Error('Missing required permission "smrter.tracks.manage".');
      }
      return principal?.id ?? 'cli-operator';
    };

    const stubServer: SmrterServerModuleLike = {
      DailyLogService: {
        async create() {
          throw new Error('unused');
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
          return {
            async listTracks(tenantId, projectId) {
              return [...tracks.values()].filter(
                (t) => t.tenantId === tenantId && t.projectId === projectId,
              );
            },
            async getTrack(tenantId, projectId, trackKey) {
              return (
                tracks.get(trackMapKey(tenantId, projectId, trackKey)) ?? null
              );
            },
            async configureTrack(input) {
              assertManageAuthority(input.principal);
              const key = trackMapKey(
                input.tenantId,
                input.projectId,
                input.trackKey,
              );
              const existing = tracks.get(key);
              const updated: StoredTrack = existing
                ? {
                    ...existing,
                    recipe: input.recipe,
                    route:
                      input.recipe === 'decision-probe'
                        ? 'decision'
                        : 'generation',
                    autoRollback: input.autoRollback ?? existing.autoRollback,
                    revision: existing.revision + 1,
                  }
                : {
                    id: `track-${tracks.size + 1}`,
                    tenantId: input.tenantId,
                    projectId: input.projectId,
                    trackKey: input.trackKey,
                    recipe: input.recipe,
                    route:
                      input.recipe === 'decision-probe'
                        ? 'decision'
                        : 'generation',
                    bindingRevision: 0,
                    status: 'draft',
                    baseModelId: input.baseModelId ?? '',
                    baseDigest: input.baseDigest ?? '',
                    schemaFingerprint: input.schemaFingerprint ?? '',
                    datasetRevisionId: input.datasetRevisionId ?? '',
                    autoRollback: input.autoRollback ?? false,
                    needsCleanRebuild: false,
                    approvedBy: '',
                    approvedAt: '',
                    rollbackQuestionId: '',
                    revision: 1,
                  };
              tracks.set(key, updated);
              return updated;
            },
            async promoteTrack(input) {
              const approver = assertManageAuthority(input.principal);
              expect(input.adapterBytes).toBeInstanceOf(Uint8Array);
              const key = trackMapKey(
                input.tenantId,
                input.projectId,
                input.trackKey,
              );
              const current = tracks.get(key);
              if (!current) throw new Error('Track not found');
              const updated: StoredTrack = {
                ...current,
                status: 'active',
                bindingRevision: current.bindingRevision + 1,
                autoRollback: input.autoRollback ?? current.autoRollback,
                approvedBy: approver,
                approvedAt: '2026-12-27T10:07:00.000Z',
                revision: current.revision + 1,
              };
              tracks.set(key, updated);
              return updated;
            },
            async startCanary(input) {
              const approver = assertManageAuthority(input.principal);
              expect(input.adapterBytes).toBeInstanceOf(Uint8Array);
              const key = trackMapKey(
                input.tenantId,
                input.projectId,
                input.trackKey,
              );
              const current = tracks.get(key);
              if (!current) throw new Error('Track not found');
              const updated: StoredTrack = {
                ...current,
                status: 'canary',
                bindingRevision: current.bindingRevision + 1,
                autoRollback: input.autoRollback ?? current.autoRollback,
                approvedBy: approver,
                approvedAt: '2026-12-27T10:08:00.000Z',
                revision: current.revision + 1,
              };
              tracks.set(key, updated);
              return updated;
            },
            async rollbackTrack(input) {
              assertManageAuthority(input.principal);
              const key = trackMapKey(
                input.tenantId,
                input.projectId,
                input.trackKey,
              );
              const current = tracks.get(key);
              if (!current) throw new Error('Track not found');
              const updated: StoredTrack = {
                ...current,
                status: 'rolled-back',
                revision: current.revision + 1,
              };
              tracks.set(key, updated);
              return { track: updated, rolledBack: true, replay: false };
            },
          };
        },
      },
      CanaryMonitor: {
        async create() {
          return {
            async evaluateCanary(input) {
              const current = tracks.get(
                trackMapKey(input.tenantId, input.projectId, input.trackKey),
              );
              if (!current) throw new Error('Track not found');
              return {
                status: 'insufficient-samples',
                breached: false,
                breaches: [],
                action: 'none',
                track: current,
                replay: false,
              };
            },
          };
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
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('promotes, launches & evaluates a canary, lists, and rolls back learning tracks via CLI', async () => {
    const command = smrterCommands['smrter tracks'];
    expect(command?.aliases).toContain('smrter:tracks');

    const adapterBytes = new Uint8Array(64).fill(0x42);
    const adapterPath = join(tempDir, 'adapters.safetensors');
    writeFileSync(adapterPath, adapterBytes);

    const baseDigest = sha256('cli-frozen-base');
    const datasetDigest = sha256('cli-clean-dataset');
    const candidate = {
      version: 1,
      status: 'qualified-local-smoke',
      runId: 'cli-qual-run-1',
      adapter: {
        format: 'safetensors',
        digest: sha256(adapterBytes),
        byteLength: adapterBytes.byteLength,
      },
    };
    const candidatePath = join(tempDir, 'candidate.json');
    writeFileSync(candidatePath, JSON.stringify(candidate), 'utf8');

    const evaluation = {
      version: 1,
      completed: true,
      finishedAt: '2026-12-27T10:06:00.000Z',
      candidateRunId: 'cli-qual-run-1',
      candidateAdapterDigest: sha256(adapterBytes),
      baseModelId: 'mlx-community/Qwen2.5-0.5B-Instruct-4bit',
      baseDigest,
      datasetDigest,
      cases: 10,
      netWins: 3,
      pairedRegressions: 0,
      permissionViolations: 0,
    };
    const evaluationPath = join(tempDir, 'evaluation.json');
    writeFileSync(evaluationPath, JSON.stringify(evaluation), 'utf8');

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    // 1. Promote initial track via file paths:
    await command?.handler?.(['promote', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      recipe: 'sft-lora',
      selector: JSON.stringify({ promptKey: 'cli.brief.prompt' }),
      target: JSON.stringify({ model: 'mlx-brief-v1' }),
      candidate: candidatePath,
      adapter: adapterPath,
      evaluation: evaluationPath,
      db,
    });
    expect(process.exitCode).toBeUndefined();
    expect(lines.join('\n')).toContain('Promoted track "brief-sft"');

    // 2. Launch v2 canary on the same track with auto-rollback:
    lines.length = 0;
    await command?.handler?.(['canary', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      target: JSON.stringify({ model: 'mlx-brief-v2-canary' }),
      candidate: candidatePath,
      adapter: adapterPath,
      evaluation: evaluationPath,
      watch: JSON.stringify({ minCalls: 2, maxP95Ms: 300 }),
      'auto-rollback': true,
      json: true,
      db,
    });
    expect(process.exitCode).toBeUndefined();
    const canaryJson = JSON.parse(lines[0] ?? '{}');
    expect(canaryJson.track).toMatchObject({
      trackKey: 'brief-sft',
      status: 'canary',
      bindingRevision: 2,
      autoRollback: true,
    });

    // 3. Evaluate canary before calls arrive -> insufficient-samples:
    lines.length = 0;
    await command?.handler?.(['canary', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      evaluate: true,
      json: true,
      db,
    });
    expect(JSON.parse(lines[0] ?? '{}').status).toBe('insufficient-samples');

    // 4. List tracks in text and JSON:
    lines.length = 0;
    await command?.handler?.(['list', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(lines.join('\n')).toContain('[brief-sft]');
    expect(lines.join('\n')).toContain('status=canary');

    // 5. Roll back via CLI:
    lines.length = 0;
    await command?.handler?.(['rollback', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      json: true,
      db,
    });
    const rolledJson = JSON.parse(lines[0] ?? '{}');
    expect(rolledJson.rolledBack).toBe(true);
    expect(rolledJson.track.status).toBe('rolled-back');

    // 6. Permission denial when caller holds only `smrter.evidence.export`:
    lines.length = 0;
    errors.length = 0;
    await command?.handler?.(['rollback', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      permissions: 'smrter.evidence.export',
      db,
    });
    expect(process.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('smrter.tracks.manage');

    // 7. Invalid action sets exitCode = 2:
    process.exitCode = undefined;
    await command?.handler?.(['bad-action', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(process.exitCode).toBe(2);
  });
});
