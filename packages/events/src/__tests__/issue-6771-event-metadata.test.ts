import { randomUUID } from 'node:crypto';
import {
  ObjectRegistry,
  smrt,
  ValidationError,
} from '@happyvertical/smrt-core';
import { createRegisteredTables } from '@happyvertical/smrt-core/migrations';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { getDatabase as getPostgres } from '@happyvertical/sql/pglite';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';
import { Event, EventCollection } from '../index.js';

@smrt()
class Game extends Event {}

describe.each([
  'postgres',
  'sqlite',
  'duckdb',
] as const)('nullable Event metadata on %s (#6771)', (engine) => {
  let db: DatabaseInterface;

  beforeAll(async () => {
    db =
      engine === 'postgres'
        ? await getPostgres({ url: 'memory://' })
        : await getDatabase({ type: engine, url: ':memory:' });
    // Only PostgreSQL and SQLite enforce Event's physical foreign keys.
    const tables =
      engine === 'duckdb'
        ? ['events']
        : ['event_types', 'event_series', 'events'];
    await createRegisteredTables(db, tables, engine);
    enableTenancy();
  });

  afterAll(async () => {
    disableTenancy();
    await db?.close?.();
  });

  it.each([
    ['Event', 'omitted'],
    ['Event', 'SQL NULL'],
    ['Game', 'omitted'],
    ['Game', 'SQL NULL'],
  ] as const)('loads %s with %s metadata under its original tenant', async (name, mode) => {
    const model = name === 'Game' ? Game : Event;
    const id = randomUUID();
    const tenantId = randomUUID();
    const type = `@happyvertical/smrt-events:${name}`;
    const startDate = new Date('2027-01-15T01:30:00Z');
    await db.insert('events', {
      id,
      tenant_id: tenantId,
      context: tenantId,
      slug: id,
      _meta_type: type,
      name: 'Match',
      status: 'scheduled',
      start_date: new Date('2027-01-15T00:30:00Z'),
      ...(mode === 'SQL NULL' ? { metadata: null } : {}),
    });
    await db.query(
      'UPDATE events SET start_date = ? WHERE id = ? AND tenant_id = ?',
      startDate.toISOString(),
      id,
      tenantId,
    );
    expect(await db.get('events', { id })).toMatchObject({ metadata: null });

    const collection = await ObjectRegistry.getCollection<Event>(type, { db });
    await withTenant({ tenantId }, async () => {
      const event = await collection.get({ id });
      expect(event).toBeInstanceOf(model);
      expect(event).toMatchObject({ id, tenantId, startDate });
      assert.isOk(event);
      expect(event.getMetadata()).toEqual({});

      event.name = 'Corrected match';
      await event.save();
      expect(await db.get('events', { id })).toMatchObject({
        name: 'Corrected match',
        metadata: null,
      });

      // Capture a play under the corrected fixture using the Event hierarchy.
      const events = await EventCollection.create({ db });
      const play = await events.create({ name: 'Goal', parentId: event.id });
      await play.save();
      expect(await db.get('events', { id: play.id })).toMatchObject({
        parent_id: id,
        tenant_id: tenantId,
      });
    });
    await withTenant({ tenantId: randomUUID() }, async () => {
      expect(await collection.get({ id })).toBeNull();
    });
  });
});

it('still rejects non-record metadata inputs (#6771)', () => {
  for (const value of [false, 0, [], new Date()]) {
    const metadata = value as unknown as Record<string, unknown>;
    expect(() => new Event({ metadata })).toThrow(ValidationError);
    expect(() => new Game({ metadata })).toThrow(ValidationError);
  }
  expect(() => new Event().setMetadata(null as never)).toThrow(ValidationError);
});
