import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureSystemTables } from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { smrterCommands } from '../smrter.js';

function sha256(input: string | Uint8Array): string {
  return `sha256:${createHash('sha256').update(input).digest('hex')}`;
}

describe('smrt smrter tracks CLI command (#6565)', () => {
  let db: DatabaseInterface;
  let tempDir: string;
  // biome-ignore lint/suspicious/noExplicitAny: dynamically imported smrter server module in CLI tests
  let smrterServer: any;

  beforeEach(async () => {
    smrterServer = await import(
      pathToFileURL(
        join(import.meta.dirname, '../../../../smrter/dist/server.js'),
      ).href
    );
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
    await smrterServer.LearningTrackCollection.create({ db });
    tempDir = mkdtempSync(join(tmpdir(), 'smrter-cli-tracks-'));
  });

  afterEach(async () => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
    await db?.close?.();
  });

  it('promotes, launches & evaluates a canary, lists, and rolls back learning tracks via CLI', async () => {
    const command = smrterCommands['smrter tracks']!;
    expect(command.aliases).toContain('smrter:tracks');

    const adapterBytes = new Uint8Array(64).fill(0x42);
    const adapterPath = join(tempDir, 'adapters.safetensors');
    writeFileSync(adapterPath, adapterBytes);

    const baseDigest = sha256('cli-frozen-base');
    const datasetDigest = sha256('cli-clean-dataset');
    const candidate = {
      version: 1,
      status: 'qualified-local-smoke',
      runId: 'cli-qual-run-1',
      startedAt: '2026-12-27T10:00:00.000Z',
      finishedAt: '2026-12-27T10:04:00.000Z',
      host: { hardware: 'Apple-M3' },
      backend: { name: 'mlx-lm', version: '0.32.2', mlxVersion: '0.32.2' },
      model: {
        id: 'mlx-community/Qwen2.5-0.5B-Instruct-4bit',
        revision: 'a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3',
        digest: baseDigest,
        tokenizerDigest: sha256('cli-tokenizer'),
      },
      dataset: { digest: datasetDigest },
      recipe: {
        digest: sha256('cli-recipe'),
        rank: 8,
        numLayers: 8,
        scale: 16,
        dropout: 0.05,
        steps: 10,
        seed: 107,
      },
      qualification: { durationMs: 4200, peakMemoryBytes: 128000000 },
      checkpoint: {
        digest: sha256('cli-ckpt'),
        resumedFromStep: 5,
        completedStep: 10,
      },
      reload: {
        durationMs: 300,
        outputDigest: sha256('cli-reload'),
        generatedTokens: 32,
      },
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
    await command.handler!(['promote', 'proj-cli-tracks'], {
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
    await command.handler!(['canary', 'proj-cli-tracks'], {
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
    const canaryJson = JSON.parse(lines[0]!);
    expect(canaryJson.track).toMatchObject({
      trackKey: 'brief-sft',
      status: 'canary',
      bindingRevision: 2,
      autoRollback: true,
    });

    // 3. Evaluate canary before calls arrive -> insufficient-samples:
    lines.length = 0;
    await command.handler!(['canary', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      evaluate: true,
      json: true,
      db,
    });
    expect(JSON.parse(lines[0]!).status).toBe('insufficient-samples');

    // 4. List tracks in text and JSON:
    lines.length = 0;
    await command.handler!(['list', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(lines.join('\n')).toContain('[brief-sft]');
    expect(lines.join('\n')).toContain('status=canary');

    // 5. Roll back via CLI:
    lines.length = 0;
    await command.handler!(['rollback', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      json: true,
      db,
    });
    const rolledJson = JSON.parse(lines[0]!);
    expect(rolledJson.rolledBack).toBe(true);
    expect(rolledJson.track.status).toBe('rolled-back');

    // 6. Permission denial when caller holds only `smrter.evidence.export`:
    lines.length = 0;
    errors.length = 0;
    await command.handler!(['rollback', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      track: 'brief-sft',
      permissions: 'smrter.evidence.export',
      db,
    });
    expect(process.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('smrter.tracks.manage');

    // 7. Invalid action sets exitCode = 2:
    process.exitCode = undefined;
    await command.handler!(['bad-action', 'proj-cli-tracks'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(process.exitCode).toBe(2);
  });
});
