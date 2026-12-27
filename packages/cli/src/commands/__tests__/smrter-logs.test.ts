import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureSystemTables } from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { smrterCommands } from '../smrter.js';

describe('smrt smrter logs CLI command (#6562)', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    // Load built @happyvertical/smrter/server so its models are registered for getTestDatabase.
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

  it('runs an incremental daily log pass and emits viewer-scoped JSON and text output', async () => {
    const command = smrterCommands['smrter logs']!;
    expect(command.aliases).toContain('smrter:logs');

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });

    await command.handler!(['proj-cli-1'], {
      tenant: 'tenant-cli',
      window: '2026-12-27',
      principal: 'operator-1',
      run: true,
      json: true,
      db,
    });

    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0]!);
    expect(payload.tenantId).toBe('tenant-cli');
    expect(payload.projectId).toBe('proj-cli-1');
    expect(payload.logs).toHaveLength(1);
    expect(payload.logs[0]).toMatchObject({
      projectId: 'proj-cli-1',
      windowKey: '2026-12-27',
      status: 'green',
      introspectionLlmCalls: 0,
    });

    lines.length = 0;
    await command.handler!(['proj-cli-1'], {
      tenant: 'tenant-cli',
      window: '2026-12-27',
      db,
    });
    expect(lines.join('\n')).toContain(
      '[2026-12-27] project=proj-cli-1 status=green',
    );
  });

  it('rejects missing projectId or missing tenant/--global scope with exitCode 2', async () => {
    const command = smrterCommands['smrter logs']!;
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await command.handler!([], { tenant: 'tenant-cli', db });
    expect(process.exitCode).toBe(2);

    process.exitCode = undefined;
    await command.handler!(['proj-cli-1'], { db });
    expect(process.exitCode).toBe(2);
  });
});
