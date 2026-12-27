import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureSystemTables, getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as smrterServer from '../server.js';
import { sha256BytesHex, sha256Hex } from '../utils/sha256.js';

interface CliModuleShape {
  smrterCommands: Record<
    string,
    {
      aliases?: string[];
      handler?: (
        args: string[],
        options: Record<string, unknown>,
      ) => Promise<void>;
    }
  >;
  setSmrterServerModuleLoader: (loader: (() => unknown) | undefined) => void;
}

describe('End-to-end smrt smrter CLI command integration against live smrter services (#6562-#6565)', () => {
  let db: DatabaseInterface;
  let tempDir: string;
  let cliModule: CliModuleShape;

  beforeEach(async () => {
    cliModule = (await import(
      pathToFileURL(
        resolve(import.meta.dirname, '../../../cli/src/commands/smrter.ts'),
      ).href
    )) as CliModuleShape;
    cliModule.setSmrterServerModuleLoader(() => smrterServer);

    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
    await smrterServer.LearningTrackCollection.create({ db });
    tempDir = mkdtempSync(join(tmpdir(), 'smrter-e2e-cli-'));
  });

  afterEach(async () => {
    cliModule?.setSmrterServerModuleLoader(undefined);
    process.exitCode = undefined;
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
    await db?.close?.();
  });

  it('executes smrter logs, triage, dataset, and tracks CLI commands end-to-end against real SQLite collections', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. `smrter logs`
    await cliModule.smrterCommands['smrter logs']?.handler?.(['proj-e2e'], {
      tenant: 'tenant-e2e',
      window: '2026-12-27',
      run: true,
      json: true,
      db,
    });
    expect(JSON.parse(lines[0] ?? '{}').logs[0]).toMatchObject({
      projectId: 'proj-e2e',
      windowKey: '2026-12-27',
      status: 'green',
    });

    // 2. `smrter triage`
    await db.query(
      `INSERT INTO _smrt_ai_usage (
         id, provider, model, operation, duration, class_name, tenant_id,
         tags, created_at, prompt_key, attempt
       ) VALUES (
         'e2e-blocked-1', 'openai', 'gpt-4o-mini', 'blocked', 0,
         '@happyvertical/smrt-projects:WorkItem', 'tenant-e2e',
         $1, '2026-12-27T12:00:00.000Z', 'smrt.e2e.prompt', 1
       )`,
      JSON.stringify({
        projectId: 'proj-e2e',
        missingCapability: 'json-schema',
      }),
    );
    lines.length = 0;
    await cliModule.smrterCommands['smrter triage']?.handler?.(['proj-e2e'], {
      tenant: 'tenant-e2e',
      window: '2026-12-27',
      run: true,
      json: true,
      db,
    });
    const triagePayload = JSON.parse(lines[0] ?? '{}');
    expect(triagePayload.items).toHaveLength(1);
    expect(triagePayload.items[0].failureCode).toBe('missing-capability');

    // 3. `smrter dataset`
    const engine = await smrterServer.EvidenceEngine.create({ db });
    const reviewer = smrterServer.smrterPrincipalFromPermissions(
      [
        smrterServer.SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterServer.smrterProjectReadPermission('proj-e2e'),
      ],
      { id: 'rev-e2e', tenantId: 'tenant-e2e' },
    );
    for (const [grp, split, prompt, out] of [
      [
        'e2e-g1',
        'train',
        'How does smrter CLI avoid circular dependencies in Turbo?',
        'It loads @happyvertical/smrter/server dynamically at runtime.',
      ],
      [
        'e2e-g2',
        'development',
        'What splits appear in training-only Studio qualification bundles?',
        'Only train and development splits are included; test is omitted.',
      ],
    ] as const) {
      const { curatedCase } = await engine.nominateCase({
        tenantId: 'tenant-e2e',
        projectId: 'proj-e2e',
        trackKey: 'track-e2e',
        sourceGroup: grp,
        split,
        prompt,
        chosenOutput: out,
        sourceType: 'e2e:Doc',
        sourceId: grp,
        verificationKind: 'human',
      });
      await engine.reviewCase({
        principal: reviewer,
        tenantId: 'tenant-e2e',
        caseId: String(curatedCase.id),
        expectedRevision: 1,
        license: 'MIT',
        sourceLabel: grp,
        reviewedAt: '2026-12-27T13:00:00.000Z',
      });
    }

    const outPath = join(tempDir, 'bundle.json');
    lines.length = 0;
    await cliModule.smrterCommands['smrter dataset']?.handler?.(
      ['export', 'proj-e2e'],
      {
        tenant: 'tenant-e2e',
        track: 'track-e2e',
        mode: 'training-only',
        title: 'E2E Bundle',
        output: outPath,
        db,
      },
    );
    const verified = smrterServer.verifyStudioDatasetExport(
      readFileSync(outPath, 'utf8'),
      { mode: 'training-only' },
    );
    expect(verified.dataset.manifest.cases).toHaveLength(2);

    // 4. `smrter tracks`
    const adapterBytes = new Uint8Array(64).fill(0x2a);
    const adapterPath = join(tempDir, 'adapter.safetensors');
    writeFileSync(adapterPath, adapterBytes);
    const baseDigest = `sha256:${sha256Hex('e2e-base')}`;
    const datasetDigest = `sha256:${sha256Hex('e2e-ds')}`;
    const adapterDigest = `sha256:${sha256BytesHex(adapterBytes)}`;
    const candidatePath = join(tempDir, 'candidate.json');
    writeFileSync(
      candidatePath,
      JSON.stringify({
        version: 1,
        status: 'qualified-local-smoke',
        runId: 'e2e-qual-1',
        startedAt: '2026-12-27T14:00:00.000Z',
        finishedAt: '2026-12-27T14:04:00.000Z',
        host: { hardware: 'Apple-M3' },
        backend: { name: 'mlx-lm', version: '0.32.2', mlxVersion: '0.32.2' },
        model: {
          id: 'mlx-community/Qwen2.5-0.5B-Instruct-4bit',
          revision: 'a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3',
          digest: baseDigest,
          tokenizerDigest: `sha256:${sha256Hex('e2e-tok')}`,
        },
        dataset: { digest: datasetDigest },
        recipe: {
          digest: `sha256:${sha256Hex('e2e-recipe')}`,
          rank: 8,
          numLayers: 8,
          scale: 16,
          dropout: 0.05,
          steps: 10,
          seed: 7,
        },
        qualification: { durationMs: 3000, peakMemoryBytes: 64000000 },
        checkpoint: {
          digest: `sha256:${sha256Hex('e2e-ckpt')}`,
          resumedFromStep: 5,
          completedStep: 10,
        },
        reload: {
          durationMs: 200,
          outputDigest: `sha256:${sha256Hex('e2e-reload')}`,
          generatedTokens: 16,
        },
        adapter: {
          format: 'safetensors',
          digest: adapterDigest,
          byteLength: adapterBytes.byteLength,
        },
      }),
      'utf8',
    );
    const evalPath = join(tempDir, 'eval.json');
    writeFileSync(
      evalPath,
      JSON.stringify({
        version: 1,
        completed: true,
        finishedAt: '2026-12-27T14:06:00.000Z',
        candidateRunId: 'e2e-qual-1',
        candidateAdapterDigest: adapterDigest,
        baseModelId: 'mlx-community/Qwen2.5-0.5B-Instruct-4bit',
        baseDigest,
        datasetDigest,
        cases: 10,
        netWins: 3,
        pairedRegressions: 0,
        permissionViolations: 0,
      }),
      'utf8',
    );

    lines.length = 0;
    await cliModule.smrterCommands['smrter tracks']?.handler?.(
      ['promote', 'proj-e2e'],
      {
        tenant: 'tenant-e2e',
        track: 'track-e2e',
        recipe: 'sft-lora',
        target: JSON.stringify({ model: 'mlx-e2e-v1' }),
        candidate: candidatePath,
        adapter: adapterPath,
        evaluation: evalPath,
        json: true,
        db,
      },
    );
    expect(JSON.parse(lines[0] ?? '{}').track).toMatchObject({
      trackKey: 'track-e2e',
      status: 'active',
      bindingRevision: 1,
    });
  });
});
