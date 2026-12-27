import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureSystemTables } from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { smrterCommands } from '../smrter.js';

describe('smrt smrter dataset CLI command (#6564)', () => {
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
    tempDir = mkdtempSync(join(tmpdir(), 'smrter-cli-dataset-'));
  });

  afterEach(async () => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
    await db?.close?.();
  });

  it('lists curated evidence summaries & revisions and exports full and training-only Studio v1 JSON bundles', async () => {
    const command = smrterCommands['smrter dataset']!;
    expect(command.aliases).toContain('smrter:dataset');

    const engine = await smrterServer.EvidenceEngine.create({ db });
    const reviewer = smrterServer.smrterPrincipalFromPermissions(
      [
        smrterServer.SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterServer.smrterProjectReadPermission('proj-cli-ds'),
      ],
      { id: 'cli-reviewer', tenantId: 'tenant-cli' },
    );

    const trainCase = (
      await engine.nominateCase({
        tenantId: 'tenant-cli',
        projectId: 'proj-cli-ds',
        trackKey: 'track-a',
        sourceGroup: 'cli-grp-train',
        split: 'train',
        prompt:
          'Explain how smrt CLI loads smrter without a cyclic dependency.',
        chosenOutput:
          'It resolves @happyvertical/smrter/server dynamically at command runtime.',
        sourceType: 'cli:Doc',
        sourceId: 'doc-cli-1',
        verificationKind: 'human',
      })
    ).curatedCase;

    const devCase = (
      await engine.nominateCase({
        tenantId: 'tenant-cli',
        projectId: 'proj-cli-ds',
        trackKey: 'track-a',
        sourceGroup: 'cli-grp-dev',
        split: 'development',
        prompt:
          'Which splits are permitted in training-only qualification exports?',
        chosenOutput:
          'Only train and development splits are permitted; test cases are excluded.',
        sourceType: 'cli:Doc',
        sourceId: 'doc-cli-2',
        verificationKind: 'human',
      })
    ).curatedCase;

    const testCase = (
      await engine.nominateCase({
        tenantId: 'tenant-cli',
        projectId: 'proj-cli-ds',
        trackKey: 'track-a',
        sourceGroup: 'cli-grp-test',
        isRegressionHoldout: true,
        prompt:
          'What happens when a contributing source is tombstoned after publish?',
        chosenOutput:
          'The revision flips needsCleanRebuild to true and refuses further export.',
        sourceType: 'cli:Doc',
        sourceId: 'doc-cli-3',
        verificationKind: 'human',
      })
    ).curatedCase;

    for (const c of [trainCase, devCase, testCase]) {
      await engine.reviewCase({
        principal: reviewer,
        tenantId: 'tenant-cli',
        caseId: String(c.id),
        expectedRevision: 1,
        license: 'MIT',
        sourceLabel: `CLI Doc ${c.sourceId}`,
        reviewedAt: '2026-12-27T17:00:00.000Z',
      });
    }

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    // 1. Export `training-only` to stdout (zero `test` cases):
    await command.handler!(['export', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      track: 'track-a',
      mode: 'training-only',
      title: 'CLI Qualification Bundle',
      db,
    });
    expect(process.exitCode).toBeUndefined();
    expect(lines).toHaveLength(1);
    const verifiedTrainOnly = smrterServer.verifyStudioDatasetExport(
      lines[0]!,
      {
        mode: 'training-only',
      },
    );
    expect(verifiedTrainOnly.dataset.manifest.cases).toHaveLength(2);
    expect(
      verifiedTrainOnly.dataset.manifest.cases.some(
        (c: { split: string }) => c.split === 'test',
      ),
    ).toBe(false);

    // 2. Export `full` to `--output` file:
    lines.length = 0;
    const outFile = join(tempDir, 'studio-full.json');
    await command.handler!(['export', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      track: 'track-a',
      mode: 'full',
      title: 'CLI Full Studio Bundle',
      output: outFile,
      db,
    });
    expect(process.exitCode).toBeUndefined();
    const rawFile = readFileSync(outFile, 'utf8');
    const verifiedFull = smrterServer.verifyStudioDatasetExport(rawFile, {
      mode: 'full',
    });
    expect(verifiedFull.dataset.manifest.cases).toHaveLength(3);

    // 3. List dataset revisions in JSON and text:
    lines.length = 0;
    await command.handler!(['list', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      json: true,
      db,
    });
    const listedJson = JSON.parse(lines[0]!);
    expect(listedJson.summary).toMatchObject({
      nominated: 0,
      reviewed: 3,
      heldOut: 1,
      revisionsTotal: 2,
      revisionsNeedingRebuild: 0,
    });
    expect(listedJson.revisions).toHaveLength(2);

    lines.length = 0;
    await command.handler!(['list', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(lines.join('\n')).toContain('mode=training-only');
    expect(lines.join('\n')).toContain('mode=full');

    // 4. Permission denial when caller holds only `smrter.evidence.review`:
    lines.length = 0;
    errors.length = 0;
    await command.handler!(['export', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      permissions: 'smrter.evidence.review',
      db,
    });
    expect(process.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('smrter.evidence.export');

    // 5. Invalid flags set exitCode = 2:
    process.exitCode = undefined;
    await command.handler!(['unknown-action', 'proj-cli-ds'], {
      tenant: 'tenant-cli',
      db,
    });
    expect(process.exitCode).toBe(2);
  });
});
