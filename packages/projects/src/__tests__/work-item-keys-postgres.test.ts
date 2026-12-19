import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { expect, it, vi } from 'vitest';
import { dropScratchDatabase } from '../../../core/src/__tests__/fixtures/postgres-scratch-database.js';
import { ProjectCollection } from '../collections/Projects.js';
import { WorkItemCreateService } from '../work-items/create.js';
import { WorkItemKeySettingsService } from '../work-items/key-settings.js';

const pg = process.env.SMRT_TEST_POSTGRES_URL;
const tenantId = '11111111-1111-4111-8111-111111111111';
const caller = { tenantId, callerId: '33333333-3333-4333-8333-333333333333' };
const classes = [
  'Project',
  'WorkItemKeySettings',
  'WorkItem',
  'WorkItemEvent',
  'WorkItemRequest',
].map((name) => `@happyvertical/smrt-projects:${name}`);

/** Two native connections, so concurrent calls really contend for row locks. */
async function withScratchDatabase(
  run: (left: DatabaseInterface, right: DatabaseInterface) => Promise<void>,
) {
  if (!pg)
    throw new Error(
      'Set SMRT_TEST_POSTGRES_URL to a disposable server with CREATEDB.',
    );
  const name = `smrt_work_keys_${randomUUID().replaceAll('-', '')}`;
  const address = new URL(pg);
  address.pathname = `/${name}`;
  const { getDatabase } =
    await vi.importActual<typeof import('@happyvertical/sql')>(
      '@happyvertical/sql',
    );
  const admin = await getDatabase({
    type: 'postgres',
    url: pg,
    dbid: randomUUID(),
  });
  let left: DatabaseInterface | undefined;
  let right: DatabaseInterface | undefined;
  let created = false;
  enableTenancy();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    created = true;
    left = await getTestDatabase({
      type: 'postgres',
      url: address.href,
      classes,
    });
    right = await getDatabase({
      type: 'postgres',
      url: address.href,
      dbid: randomUUID(),
    });
    await run(left, right);
  } finally {
    disableTenancy();
    try {
      await Promise.allSettled([left?.close?.(), right?.close?.()]);
      if (created) await dropScratchDatabase(admin, name);
    } finally {
      await admin.close?.();
    }
  }
}

const creator = (db: DatabaseInterface) =>
  new WorkItemCreateService({
    db,
    authorize: () => true,
    authorizeExplicitKey: () => true,
  });
const settingsFor = (db: DatabaseInterface) =>
  new WorkItemKeySettingsService({ db, authorize: () => true });
const makeProject = (db: DatabaseInterface, prefix: string | null) =>
  withTenant({ tenantId }, async () =>
    String(
      (
        await (
          await ProjectCollection.create({ db })
        ).create({
          tenantId,
          title: `Project ${String(prefix)}`,
          workItemKeyPrefix: prefix,
        })
      ).id,
    ),
  );
const keys = (results: { key?: string | null }[]) =>
  results.map((result) => result.key).sort();

it.skipIf(!pg)(
  'issues distinct consecutive project keys across native connections',
  () =>
    withScratchDatabase(async (left, right) => {
      const projectId = await makeProject(left, 'WORK');
      const results = await Promise.all(
        [0, 1, 2, 3, 4, 5].map((n) =>
          creator(n % 2 ? left : right).create(caller, {
            requestKey: `p${String(n)}`,
            title: `Item ${String(n)}`,
            projectId,
          }),
        ),
      );
      expect(keys(results)).toEqual([
        'WORK-1',
        'WORK-2',
        'WORK-3',
        'WORK-4',
        'WORK-5',
        'WORK-6',
      ]);
    }),
);

it.skipIf(!pg)(
  'issues distinct consecutive workspace keys to project-less items',
  () =>
    withScratchDatabase(async (left, right) => {
      await settingsFor(left).setPrefix(caller, 'WORK');
      const results = await Promise.all(
        [0, 1, 2, 3, 4, 5].map((n) =>
          creator(n % 2 ? left : right).create(caller, {
            requestKey: `w${String(n)}`,
            title: `Loose ${String(n)}`,
          }),
        ),
      );
      expect(keys(results)).toEqual([
        'WORK-1',
        'WORK-2',
        'WORK-3',
        'WORK-4',
        'WORK-5',
        'WORK-6',
      ]);
    }),
);

it.skipIf(!pg)(
  'lets exactly one of a concurrent workspace and project save take a prefix',
  () =>
    withScratchDatabase(async (left, right) => {
      const outcomes = await Promise.allSettled([
        settingsFor(left).setPrefix(caller, 'RACE'),
        makeProject(right, 'RACE'),
      ]);
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    }),
);

it.skipIf(!pg)('survives a first-use race on the settings row', () =>
  withScratchDatabase(async (left, right) => {
    await Promise.all([
      settingsFor(left).setPrefix(caller, 'WORK'),
      settingsFor(right).setPrefix(caller, 'WORK'),
      makeProject(right, 'OPS'),
    ]);
    const { rows } = await left.query(
      'SELECT id FROM work_item_key_settings WHERE tenant_id = ?',
      tenantId,
    );
    expect(rows).toHaveLength(1);
    expect(await settingsFor(left).getPrefix(caller)).toBe('WORK');
  }),
);

it.skipIf(!pg)(
  'lets a trusted explicit key win without consuming the sequence',
  () =>
    withScratchDatabase(async (left, right) => {
      await settingsFor(left).setPrefix(caller, 'WORK');
      const carried = await creator(right).create(caller, {
        requestKey: 'carry',
        title: 'Carried',
        key: 'WORK-40',
      });
      expect(carried.key).toBe('WORK-40');
      const { rows } = await left.query(
        'SELECT sequence FROM work_item_key_settings WHERE tenant_id = ?',
        tenantId,
      );
      expect(Number(rows[0]?.sequence)).toBe(0);
      expect(
        (
          await creator(left).create(caller, {
            requestKey: 'after',
            title: 'After',
          })
        ).key,
      ).toBe('WORK-41');
    }),
);
