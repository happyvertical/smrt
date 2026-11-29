// Engine-level guest authorization, SQLite fail-closed guard, and no-read-back
// `guestCreate` (#5197 G1).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importPGlite } from '@happyvertical/sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { authorizeOp } from './authorize.ts';
import type { PGliteClient } from './db/index.ts';
import {
  AppHost,
  type Command,
  EngineError,
  enginePrincipal,
  MemoryVersionStore,
  OWNER_SLUG,
  PermissionDeniedError,
} from './index.ts';
import { slugFor } from './permissions.ts';
import { WORKER_OPS } from './worker-protocol.ts';

const TENANT = '11111111-1111-4111-8111-111111111111';

describe('guest engine principal invariants (#5197 G1)', () => {
  it('refuses a guest principal carrying a userId or _engine.owner', () => {
    expect(() =>
      enginePrincipal({
        kind: 'guest',
        tenantId: TENANT,
        userId: 'u1',
        permissions: ['orders.list'],
      }),
    ).toThrow(/cannot carry a userId/);

    const stripped = enginePrincipal({
      kind: 'guest',
      tenantId: TENANT,
      userId: null,
      permissions: [OWNER_SLUG, 'orders.list'],
    });
    expect(stripped.permissions).toEqual(['orders.list']);
    expect(stripped.authenticated).toBe(false);

    const ok = enginePrincipal({
      kind: 'guest',
      tenantId: TENANT,
      userId: null,
      permissions: ['orders.list', 'orders.create'],
    });
    expect(ok.kind).toBe('guest');
    expect(ok.userId).toBeNull();
    expect(ok.permissions).toEqual(['orders.list', 'orders.create']);
  });
});

describe('guest authorizeOp ceiling and SQLite fail-closed guard', () => {
  const sqliteDir = mkdtempSync(join(tmpdir(), 'engine-guest-sqlite-'));
  const pgDir = mkdtempSync(join(tmpdir(), 'engine-guest-pg-'));
  let sqliteHost: AppHost;
  let pgHost: AppHost;
  let pglite: PGliteClient;

  beforeAll(async () => {
    sqliteHost = await AppHost.open(sqliteDir, {
      store: new MemoryVersionStore(),
      database: { kind: 'sqlite' },
      tenantId: TENANT,
    });
    await sqliteHost.execute(
      hostOwner(sqliteHost),
      {
        type: 'defineModel',
        name: 'Order',
        fields: { customerEmail: { type: 'text', required: true } },
      },
      { author: 'test', approved: true },
    );

    const { PGlite } = await importPGlite();
    pglite = await PGlite.create();
    await pglite.exec('CREATE SCHEMA "app_guest_engine"');
    pgHost = await AppHost.open(pgDir, {
      allowUnfencedStore: true,
      store: new MemoryVersionStore(),
      database: { kind: 'pglite', schema: 'app_guest_engine', client: pglite },
      tenantId: TENANT,
    });
    const run = (cmd: Command) =>
      pgHost.execute(hostOwner(pgHost), cmd, {
        author: 'test',
        approved: true,
      });
    await run({
      type: 'defineModel',
      name: 'Order',
      fields: {
        customerEmail: { type: 'text', required: true },
        quantity: { type: 'integer' },
        internalNote: { type: 'text' },
      },
    });
    await run({
      type: 'defineModel',
      name: 'Secret',
      fields: { note: { type: 'text' } },
    });
    await run({
      type: 'addMethod',
      model: 'Order',
      name: 'approve',
      method: { description: 'approve', code: 'return 1;' },
    });
    await run({
      type: 'enableRecipe',
      recipe: 'profiles',
    });
  });

  afterAll(async () => {
    await sqliteHost?.close();
    await pgHost?.close();
    await pglite?.close?.();
    rmSync(sqliteDir, { recursive: true, force: true });
    rmSync(pgDir, { recursive: true, force: true });
  });

  it('unconditionally refuses guest principals on a SQLite host', async () => {
    const guest = enginePrincipal({
      kind: 'guest',
      tenantId: TENANT,
      userId: null,
      permissions: [
        slugFor(sqliteHost.def, 'Order', 'list'),
        slugFor(sqliteHost.def, 'Order', 'get'),
        slugFor(sqliteHost.def, 'Order', 'create'),
      ],
    });
    await expect(sqliteHost.list(guest, 'Order')).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(
      sqliteHost.guestCreate(guest, 'Order', ['customerEmail'], {
        customerEmail: 'a@b.test',
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it('allows only list, get, countRows, and guestCreate on own unshared models', () => {
    const maximalGuest = enginePrincipal({
      kind: 'guest',
      tenantId: TENANT,
      userId: null,
      permissions: [
        slugFor(pgHost.def, 'Order', 'list'),
        slugFor(pgHost.def, 'Order', 'get'),
        slugFor(pgHost.def, 'Order', 'create'),
        slugFor(pgHost.def, 'Order', 'update'),
        slugFor(pgHost.def, 'Order', 'delete'),
        slugFor(pgHost.def, 'Order', 'approve'),
      ],
    });

    expect(() =>
      authorizeOp(pgHost.def, maximalGuest, 'list', ['Order', 10]),
    ).not.toThrow();
    expect(() =>
      authorizeOp(pgHost.def, maximalGuest, 'get', ['Order', 'id-1']),
    ).not.toThrow();
    expect(() =>
      authorizeOp(pgHost.def, maximalGuest, 'countRows', ['u_orders']),
    ).not.toThrow();
    expect(() =>
      authorizeOp(pgHost.def, maximalGuest, 'guestCreate', [
        'Order',
        ['customerEmail'],
        { customerEmail: 'a@b.test' },
      ]),
    ).not.toThrow();

    // Every other worker op is unconditionally denied to guests, even with slugs.
    for (const op of WORKER_OPS) {
      if (
        op === 'list' ||
        op === 'get' ||
        op === 'countRows' ||
        op === 'guestCreate'
      )
        continue;
      expect(
        () => authorizeOp(pgHost.def, maximalGuest, op, ['Order', 'id-1', {}]),
        op,
      ).toThrow(PermissionDeniedError);
    }

    // Shipped recipe / STI models and ungranted/unknown models fail identically.
    const recipeModels = Object.keys(pgHost.def.models).filter(
      (m) => m !== 'Order' && m !== 'Secret',
    );
    expect(recipeModels.length).toBeGreaterThan(0);
    for (const model of [...recipeModels, 'Secret', 'DoesNotExist']) {
      expect(() =>
        authorizeOp(pgHost.def, maximalGuest, 'list', [model, 10]),
      ).toThrow(PermissionDeniedError);
    }
  });

  it('persists allowedFields via guestCreate with no read-back and strips unallowed/system keys', async () => {
    const createOnlyGuest = enginePrincipal({
      kind: 'guest',
      tenantId: TENANT,
      userId: null,
      permissions: [slugFor(pgHost.def, 'Order', 'create')],
    });

    // Create-only guest cannot read or update or call methods.
    await expect(pgHost.list(createOnlyGuest, 'Order')).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(
      pgHost.runMethod(createOnlyGuest, 'Order', 'approve'),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    const out = await pgHost.guestCreate(
      createOnlyGuest,
      'Order',
      ['customerEmail', 'quantity'],
      {
        customerEmail: 'buyer@example.test',
        quantity: 3,
        internalNote: 'injected secret',
        id: '00000000-0000-4000-8000-000000000099',
        tenantId: '99999999-9999-4999-8999-999999999999',
        tenant_id: '99999999-9999-4999-8999-999999999999',
        _smrt_internal: 'spoof',
      },
    );
    expect(out).toBeUndefined();

    const rows = await pgHost.list(hostOwner(pgHost), 'Order');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      customerEmail: 'buyer@example.test',
      quantity: 3,
      internalNote: '',
    });
    expect(rows[0].id).not.toBe('00000000-0000-4000-8000-000000000099');

    // Missing required field fails validation cleanly (400 EngineError invalid).
    await expect(
      pgHost.guestCreate(
        createOnlyGuest,
        'Order',
        ['customerEmail', 'quantity'],
        { quantity: 1 },
      ),
    ).rejects.toBeInstanceOf(EngineError);
  });

  it('refuses both guest reads and creates queued behind a model recreation via expectedVersion', async () => {
    const oldVersion = pgHost.version;
    const pinnedGuest = enginePrincipal({
      kind: 'guest',
      tenantId: TENANT,
      userId: null,
      permissions: [
        slugFor(pgHost.def, 'Order', 'list'),
        slugFor(pgHost.def, 'Order', 'get'),
        slugFor(pgHost.def, 'Order', 'create'),
      ],
      expectedVersion: oldVersion,
    });

    // Enqueue a remove + recreate on the change queue without awaiting first,
    // then immediately dispatch `list` and `guestCreate` carrying `expectedVersion: oldVersion`
    // so both block at `await this.queue` in `AppHost.onApp` while `Order` is replaced.
    const recreate = (async () => {
      await pgHost.execute(
        hostOwner(pgHost),
        { type: 'removeModel', model: 'Order' },
        { author: 'test', approved: true },
      );
      await pgHost.execute(
        hostOwner(pgHost),
        {
          type: 'defineModel',
          name: 'Order',
          fields: { customerEmail: { type: 'text', required: true } },
        },
        { author: 'test', approved: true },
      );
    })();
    const queuedRead = pgHost.list(pinnedGuest, 'Order');
    const queuedCreate = pgHost.guestCreate(
      pinnedGuest,
      'Order',
      ['customerEmail'],
      { customerEmail: 'queued@example.test' },
    );

    await recreate;
    await expect(queuedRead).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(queuedCreate).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(await pgHost.list(hostOwner(pgHost), 'Order')).toEqual([]);
  });
});
