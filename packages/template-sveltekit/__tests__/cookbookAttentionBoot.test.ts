// Boot and migration: the attention and approvals work adds no table. This
// boots the host on a file profile that already holds data, boots it again, and
// proves the existing rows and the schema are untouched.
//
// The profile is built by this test (a previous boot of this host plus seeded
// rows), not copied from a released 0.79.5 profile: it proves idempotence and
// preservation, not compatibility with bytes an older build wrote.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSqliteOwnerApprovalStore,
  OwnerApprovalAuthority,
} from '@happyvertical/smrt-app-runtime';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  initializeWorkbookApplyStore,
  workbookApplyStore,
} from '../host/workbook-apply-store.js';
import {
  type AttentionHarness,
  createAttentionHarness,
} from './support/cookbookAttentionHarness.js';

async function snapshot(db: DatabaseInterface) {
  const names = async (kind: string) =>
    (
      await db.query(
        `SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name`,
        kind,
      )
    ).rows.map((row) => String(row.name));
  const schema = (
    await db.query(
      `SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`,
    )
  ).rows.map((row) => JSON.stringify(row));
  const rows: Record<string, { count: number; digest: string }> = {};
  for (const table of await names('table')) {
    const read = (await db.query(`SELECT * FROM "${table}"`)).rows
      .map((row) => JSON.stringify(row))
      .sort();
    rows[table] = {
      count: read.length,
      digest: createHash('sha256').update(read.join('\n')).digest('hex'),
    };
  }
  return { schema, rows };
}

let directory: string;
let h: AttentionHarness | undefined;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'cookbook-attention-boot-'));
});
afterEach(async () => {
  await h?.dispose();
  h = undefined;
  await rm(directory, { recursive: true, force: true });
});

const profile = () => ({
  type: 'sqlite' as const,
  url: join(directory, 'profile.sqlite'),
});

describe('boot against a profile that already holds data', () => {
  it('leaves existing rows and the schema unchanged, and is idempotent', async () => {
    h = await createAttentionHarness({ database: profile() });
    // What a working profile holds: a pending owner approval and an unapplied import.
    const authority = new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(h.db),
      async () => true,
    );
    const approval = await authority.request({
      tenantId: h.tenantId,
      requestedBy: h.people.owner.id,
      tool: 'seed.tool',
      callId: randomUUID(),
      args: { keep: 'me' },
      summary: 'Seeded before the second boot',
      context: {},
    });
    await initializeWorkbookApplyStore(h.db);
    await workbookApplyStore(h.db, h.tenantId, h.people.owner.id).save({
      proposalId: 'seeded-import',
      digest: 'd',
      authority: 'a',
      plan: {
        filename: 'seeded.xlsx',
        openingOn: null,
        salesTotals: [],
        preview: { sourceKey: 'k', sourceDigest: 's' },
      } as never,
      receipt: null,
    });
    // The profile has served requests (the host's own first-request state).
    await h.through(h.event('/attention'), (e) => h.host.attention.list(e));

    // Compare only while the host is stopped: its background runner writes.
    await h.stop();
    const before = await snapshot(h.db);
    expect(before.rows._smrt_owner_tool_holds.count).toBe(1);
    expect(before.rows._smrt_cookbook_workbook_imports.count).toBe(1);

    await h.start();
    await h.through(h.event('/attention'), (e) => h.host.attention.list(e));
    await h.stop();
    const afterOnce = await snapshot(h.db);
    await h.start();
    await h.stop();
    const afterTwice = await snapshot(h.db);

    // Existing rows byte-identical, in every table, and no table or index added or changed.
    expect(afterOnce.schema).toEqual(before.schema);
    expect(afterOnce.rows).toEqual(before.rows);
    expect(afterTwice).toEqual(afterOnce);
    // Positive control for the comparison: a changed row would be seen.
    await h.db.query(
      `UPDATE _smrt_owner_tool_holds SET record = record || ' '`,
    );
    expect((await snapshot(h.db)).rows._smrt_owner_tool_holds.digest).not.toBe(
      before.rows._smrt_owner_tool_holds.digest,
    );
    await h.db.query(
      `UPDATE _smrt_owner_tool_holds SET record = substr(record, 1, length(record) - 1)`,
    );
    expect((await snapshot(h.db)).rows).toEqual(before.rows);
    await h.start();

    // And the rebooted host serves the existing rows through the new queue.
    const read = await h.through(h.event('/attention'), (e) =>
      h.host.attention.list(e),
    );
    expect(read.unavailable).toEqual([]);
    expect(read.items.map((item) => item.id)).toEqual([approval.id]);
  });

  it('boots a fresh profile with the same schema (positive control)', async () => {
    h = await createAttentionHarness({ database: profile() });
    const read = () =>
      h!.through(h!.event('/attention'), (e) => h!.host.attention.list(e));
    expect(await read()).toEqual({ items: [], unavailable: [] });
    await h.stop();
    const fresh = await snapshot(h.db);
    expect(fresh.schema.length).toBeGreaterThan(10);
    // A second boot of an unseeded profile changes nothing either.
    await h.start();
    expect(await read()).toEqual({ items: [], unavailable: [] });
    await h.stop();
    expect(await snapshot(h.db)).toEqual(fresh);
    await h.start();
  });
});
