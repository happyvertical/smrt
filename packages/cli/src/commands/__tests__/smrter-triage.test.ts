import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureSystemTables } from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { smrterCommands } from '../smrter.js';

describe('smrt smrter triage CLI command (#6563)', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    await import(
      pathToFileURL(
        join(import.meta.dirname, '../../../../smrter/dist/server.js'),
      ).href
    );
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
  });

  afterEach(async () => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
    await db.close?.();
  });

  it('runs incremental triage, lists items in text and JSON, and supports --snooze and --dismiss', async () => {
    const command = smrterCommands['smrter triage']!;
    expect(command.aliases).toContain('smrter:triage');

    await db.query(
      `INSERT INTO _smrt_ai_usage (
         id, provider, model, operation, duration, class_name, tenant_id,
         tags, created_at, prompt_key, attempt
       ) VALUES (
         'cli-triage-blocked-1', 'openai', 'gpt-4o-mini', 'blocked', 0,
         '@happyvertical/smrt-projects:WorkItem', 'tenant-cli',
         $1, '2026-12-27T12:00:00.000Z', 'smrt.cli.prompt', 1
       )`,
      JSON.stringify({
        projectId: 'proj-cli-triage',
        missingCapability: 'json-schema',
      }),
    );

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });

    await command.handler!(['proj-cli-triage'], {
      tenant: 'tenant-cli',
      window: '2026-12-27',
      run: true,
      json: true,
      db,
    });

    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0]!);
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
    await command.handler!(['proj-cli-triage'], {
      tenant: 'tenant-cli',
      snooze: fp,
      until: '2026-12-29T00:00:00.000Z',
      json: true,
      db,
    });
    const snoozedPayload = JSON.parse(lines[0]!);
    expect(snoozedPayload.updated.status).toBe('snoozed');
    expect(snoozedPayload.updated.snoozedUntil).toBe(
      '2026-12-29T00:00:00.000Z',
    );

    // Dismiss item + text output:
    lines.length = 0;
    await command.handler!(['proj-cli-triage'], {
      tenant: 'tenant-cli',
      dismiss: fp,
      db,
    });
    expect(lines.join('\n')).toContain('status=dismissed');
  });

  it('supports --global smrt-internals triage and rejects invalid flag combinations with exitCode 2', async () => {
    const command = smrterCommands['smrter triage']!;
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await command.handler!([], {
      global: true,
      window: '2026-12-27',
      run: true,
      json: true,
      db,
    });
    const globalPayload = JSON.parse(lines[0]!);
    expect(globalPayload.tenantId).toBeNull();
    expect(globalPayload.pass.mode).toBe('smrt-internals');

    process.exitCode = undefined;
    await command.handler!([], { db });
    expect(process.exitCode).toBe(2);

    process.exitCode = undefined;
    await command.handler!([], {
      tenant: 'tenant-cli',
      global: true,
      db,
    });
    expect(process.exitCode).toBe(2);
  });
});
