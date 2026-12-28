import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type SmrterServerModuleLike,
  setSmrterServerModuleLoader,
  smrterCommands,
} from '../smrter.js';

interface TestPrincipal {
  permissions: string[];
  id?: string;
  tenantId?: string | null;
}

describe('smrt smrter dataset CLI command (#6564)', () => {
  let db: DatabaseInterface;
  let tempDir: string;

  beforeEach(() => {
    db = { query: vi.fn() } as unknown as DatabaseInterface;
    tempDir = mkdtempSync(join(tmpdir(), 'smrter-cli-dataset-'));

    const revisions: Array<{
      id: string;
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
    }> = [];

    const assertExportAuthority = (
      rawPrincipal: unknown,
      projectId: string,
    ) => {
      const principal = rawPrincipal as TestPrincipal;
      const perms = new Set(principal?.permissions ?? []);
      if (!perms.has('smrter.evidence.export')) {
        throw new Error(
          'Missing required permission "smrter.evidence.export".',
        );
      }
      if (!perms.has(`project:${projectId}:read`)) {
        throw new Error(
          `Source access denied: missing "project:${projectId}:read".`,
        );
      }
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
          return {
            async summarizeProjectEvidence() {
              return {
                nominated: 0,
                reviewed: 3,
                rejected: 0,
                tombstoned: 0,
                heldOut: 1,
                revisionsTotal: revisions.length,
                revisionsNeedingRebuild: 0,
              };
            },
          };
        },
      },
      TrainingStudioExporter: {
        async create() {
          return {
            async getRevision(_tenantId, revisionId) {
              return revisions.find((r) => r.id === revisionId) ?? null;
            },
            async listRevisions(_tenantId, projectId) {
              return revisions.filter((r) => r.projectId === projectId);
            },
            async publishDatasetRevision(input) {
              assertExportAuthority(input.principal, input.projectId);
              const mode = input.exportMode ?? 'full';
              const cases =
                mode === 'training-only'
                  ? [
                      { id: 'c-train', split: 'train' },
                      { id: 'c-dev', split: 'development' },
                    ]
                  : [
                      { id: 'c-train', split: 'train' },
                      { id: 'c-dev', split: 'development' },
                      { id: 'c-test', split: 'test' },
                    ];
              const rev = {
                id: `rev-${revisions.length + 1}`,
                projectId: input.projectId,
                trackKey: input.trackKey ?? 'default',
                title: input.title,
                exportMode: mode,
                digest: `sha256:${'a'.repeat(64)}`,
                outerDigest: `sha256:${'b'.repeat(64)}`,
                caseCount: cases.length,
                trainCount: 1,
                developmentCount: 1,
                testCount: mode === 'full' ? 1 : 0,
                needsCleanRebuild: false,
                invalidatedReason: '',
                createdBy: 'cli-operator',
                publishedAt: '2026-12-27T17:00:00.000Z',
              };
              revisions.push(rev);
              const bundle = {
                version: 1,
                exportMode: mode,
                dataset: { manifest: { cases } },
              };
              return {
                revision: rev,
                bundle,
                json: JSON.stringify(bundle),
              };
            },
            async exportDatasetRevision(input) {
              const rev = revisions.find((r) => r.id === input.revisionId);
              if (!rev)
                throw new Error(`Revision not found: ${input.revisionId}`);
              assertExportAuthority(input.principal, rev.projectId);
              const mode = input.exportMode ?? rev.exportMode;
              const bundle = {
                version: 1,
                exportMode: mode,
                dataset: { manifest: { cases: [] } },
              };
              return {
                revision: rev,
                bundle,
                json: JSON.stringify(bundle),
              };
            },
          };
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
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('lists curated evidence summaries & revisions and exports full and training-only Studio v1 JSON bundles', async () => {
    const command = smrterCommands['smrter dataset'];
    expect(command?.aliases).toContain('smrter:dataset');

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    // 1. Export `training-only` to stdout (zero `test` cases):
    await command?.handler?.(['export', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      track: 'track-a',
      mode: 'training-only',
      title: 'CLI Qualification Bundle',
      db,
    });
    expect(process.exitCode).toBeUndefined();
    expect(lines).toHaveLength(1);
    const verifiedTrainOnly = JSON.parse(lines[0] ?? '{}');
    expect(verifiedTrainOnly.dataset.manifest.cases).toHaveLength(2);
    expect(
      verifiedTrainOnly.dataset.manifest.cases.some(
        (c: { split: string }) => c.split === 'test',
      ),
    ).toBe(false);

    // 2. Export `full` to `--output` file:
    lines.length = 0;
    const outFile = join(tempDir, 'studio-full.json');
    await command?.handler?.(['export', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      track: 'track-a',
      mode: 'full',
      title: 'CLI Full Studio Bundle',
      output: outFile,
      db,
    });
    expect(process.exitCode).toBeUndefined();
    const rawFile = readFileSync(outFile, 'utf8');
    const verifiedFull = JSON.parse(rawFile);
    expect(verifiedFull.dataset.manifest.cases).toHaveLength(3);

    // 3. List dataset revisions in JSON and text:
    lines.length = 0;
    await command?.handler?.(['list', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      json: true,
      db,
    });
    const listedJson = JSON.parse(lines[0] ?? '{}');
    expect(listedJson.summary).toMatchObject({
      nominated: 0,
      reviewed: 3,
      heldOut: 1,
      revisionsTotal: 2,
      revisionsNeedingRebuild: 0,
    });
    expect(listedJson.revisions).toHaveLength(2);

    lines.length = 0;
    await command?.handler?.(['list', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(lines.join('\n')).toContain('mode=training-only');
    expect(lines.join('\n')).toContain('mode=full');

    // 4. Permission denial when caller holds only `smrter.evidence.review`:
    lines.length = 0;
    errors.length = 0;
    await command?.handler?.(['export', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      permissions: 'smrter.evidence.review',
      db,
    });
    expect(process.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('smrter.evidence.export');

    // 5. Invalid flags set exitCode = 2:
    process.exitCode = undefined;
    await command?.handler?.(['unknown-action', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(process.exitCode).toBe(2);
  });
});
