/**
 * Regression tests for the T3 images remediation finding (#1407, top item):
 * tenant-isolation on ImageCollection's orientation/resolution helpers.
 *
 * Image inherits Asset's `@TenantScoped({ mode: 'optional' })`, and the
 * interceptor's default `rawQueryPolicy` is `'throw'`. The original
 * implementations of `getLandscape` / `getPortrait` / `getSquare` /
 * `getHighResolution` / `getByAspectRatio` / `findWithGlobals` issued raw
 * `this.query("SELECT * FROM assets ...")`, which — under any tenant context —
 * either threw `TenantIsolationError` (the orientation/resolution `+server.ts`
 * endpoints were broken) or, under a `'warn'`/`'allow'` policy, returned rows
 * across all tenants AND across sibling Asset subclasses (no `_meta_type`
 * scope).
 *
 * Each test below runs the method inside `withTenant()` with tenancy enabled
 * (default throw policy) and asserts (a) it does not throw and (b) it returns
 * only the current tenant's Image rows — never another tenant's images and
 * never a non-Image Asset. Real in-memory SQLite, no DB mocking, per
 * `.claude/rules/testing.md`.
 */

import {
  AssetCollection,
  withPrivateAssetAccess,
} from '@happyvertical/smrt-assets';
import type { SmrtCollection, SmrtObject } from '@happyvertical/smrt-core';
import { MCPGenerator } from '@happyvertical/smrt-core/generators/mcp';
import { APIGenerator } from '@happyvertical/smrt-core/generators/rest';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Image } from '../image';
import { ImageCollection } from '../images';

describe('ImageCollection tenant isolation (#1407)', () => {
  let db: DatabaseInterface;
  let images: ImageCollection;
  let assets: AssetCollection;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    images = await ImageCollection.create({ db });
    assets = await AssetCollection.create({ db });
    enableTenancy(); // default rawQueryPolicy: 'throw'
  });

  afterEach(async () => {
    disableTenancy();
    if (db && typeof db.close === 'function') {
      await db.close();
    }
  });

  /**
   * Seed a fixed fixture spanning two tenants plus a non-Image Asset.
   * Created under each tenant's context so the interceptor auto-populates
   * tenant_id; the non-Image Asset is created under tenant-1 too.
   */
  async function seed() {
    await withTenant({ tenantId: 'tenant-1' }, async () => {
      // Landscape, portrait, square, 4K, and a non-Image asset.
      await (
        await images.create({ name: 't1-land.jpg', width: 1920, height: 1080 })
      ).save();
      await (
        await images.create({ name: 't1-port.jpg', width: 1080, height: 1920 })
      ).save();
      await (
        await images.create({ name: 't1-square.jpg', width: 512, height: 512 })
      ).save();
      await (
        await images.create({ name: 't1-4k.jpg', width: 3840, height: 2160 })
      ).save();
      await (
        await assets.create({
          name: 't1-doc.pdf',
          mimeType: 'application/pdf',
        })
      ).save();
    });

    await withTenant({ tenantId: 'tenant-2' }, async () => {
      // Tenant-2 has one of every shape so a leak would be obvious.
      await (
        await images.create({ name: 't2-land.jpg', width: 2560, height: 1440 })
      ).save();
      await (
        await images.create({ name: 't2-port.jpg', width: 720, height: 1280 })
      ).save();
      await (
        await images.create({ name: 't2-square.jpg', width: 256, height: 256 })
      ).save();
      await (
        await images.create({ name: 't2-4k.jpg', width: 4096, height: 2160 })
      ).save();
    });
  }

  it('global helpers retain STI isolation and exclude private images', async () => {
    await seed();
    await withTenant({ tenantId: 'tenant-1', userId: 'actor' }, async () => {
      const id = '00000000-0000-4000-8000-000000000777';
      await withPrivateAssetAccess(
        {
          tenantId: 'tenant-1',
          actorUserId: 'actor',
          ownerProfileId: 'owner',
          assetIds: [id],
        },
        () =>
          images.create({
            id,
            name: 'private.jpg',
            accessMode: 'private',
            ownerProfileId: 'owner',
          }),
      );
      const result = await images.findWithGlobals('tenant-1');
      expect(result).toHaveLength(4);
      expect(result.every((image) => image instanceof Image)).toBe(true);
      expect(result.some((image) => image.id === id)).toBe(false);
      expect(await images.findGlobal()).toEqual([]);
      const api = new APIGenerator(
        {
          basePath: '/api/v1',
          authMiddleware: () => async (request) => request,
        },
        { db },
      );
      api.registerCollection(
        'images',
        images as unknown as SmrtCollection<SmrtObject>,
      );
      const rest = api.generateHandler();
      const listed = await rest(new Request('http://local/api/v1/images'));
      expect(listed.status).toBe(200);
      expect(await listed.text()).not.toContain('private.jpg');
      expect(
        (await rest(new Request(`http://local/api/v1/images/${id}`))).status,
      ).toBe(404);
      const mcp = new MCPGenerator(
        { classNames: ['Image'] },
        {
          db,
          tenantId: 'tenant-1',
          user: { id: 'actor' },
          permissions: ['images.read', 'assets.read'],
        },
      );
      const list = await mcp.handleToolCall({
        method: 'tools/call',
        params: { name: 'image_list', arguments: {} },
      });
      expect(list.isError).not.toBe(true);
      expect(JSON.stringify(list)).not.toContain('private.jpg');
      const get = await mcp.handleToolCall({
        method: 'tools/call',
        params: { name: 'image_get', arguments: { id } },
      });
      expect(get.isError).toBe(true);
    });
  });

  it('getLandscape() returns only the current tenant landscape images (no throw)', async () => {
    await seed();
    const result = await withTenant({ tenantId: 'tenant-1' }, () =>
      images.getLandscape(),
    );
    // Both t1-land (1920×1080) and t1-4k (3840×2160) are landscape; tenant-2's
    // landscape images must NOT appear, and the non-Image PDF must NOT appear.
    expect(result.map((i) => i.name).sort()).toEqual([
      't1-4k.jpg',
      't1-land.jpg',
    ]);
    // Every result is an Image (STI scope), not a sibling Asset.
    expect(result.every((i) => i instanceof Image)).toBe(true);
  });

  it('getPortrait() returns only the current tenant portrait images (no throw)', async () => {
    await seed();
    const result = await withTenant({ tenantId: 'tenant-2' }, () =>
      images.getPortrait(),
    );
    expect(result.map((i) => i.name)).toEqual(['t2-port.jpg']);
    expect(result.every((i) => i instanceof Image)).toBe(true);
  });

  it('getSquare() returns only the current tenant square images (no throw)', async () => {
    await seed();
    const result = await withTenant({ tenantId: 'tenant-1' }, () =>
      images.getSquare(),
    );
    expect(result.map((i) => i.name)).toEqual(['t1-square.jpg']);
  });

  it('getHighResolution() returns only the current tenant 4K images (no throw)', async () => {
    await seed();
    const result = await withTenant({ tenantId: 'tenant-1' }, () =>
      images.getHighResolution(),
    );
    expect(result.map((i) => i.name)).toEqual(['t1-4k.jpg']);
  });

  it('getByAspectRatio() returns only the current tenant images in range (no throw)', async () => {
    await seed();
    // [1.7, 1.9] matches both tenant-1 16:9-ish images (t1-land 1.78, t1-4k
    // 1.78) but not t1-square (1.0). Tenant-2 also has in-range landscapes
    // (t2-land 1.78, t2-4k 1.90) — a tenant leak would surface them, so an
    // exact tenant-1-only result proves isolation.
    const result = await withTenant({ tenantId: 'tenant-1' }, () =>
      images.getByAspectRatio(1.7, 1.9),
    );
    expect(result.map((i) => i.name).sort()).toEqual([
      't1-4k.jpg',
      't1-land.jpg',
    ]);
  });

  it('findWithGlobals() returns the tenant images plus globals, scoped to Images (no throw)', async () => {
    await seed();
    // Add a global (tenant-less) image and a global non-Image asset via system
    // context so no tenant id is auto-populated.
    const { withSystemContext } = await import('@happyvertical/smrt-tenancy');
    await withSystemContext(async () => {
      await (
        await images.create({ name: 'global.jpg', width: 800, height: 600 })
      ).save();
      await (
        await assets.create({
          name: 'global-doc.pdf',
          mimeType: 'application/pdf',
        })
      ).save();
    });

    const result = await withTenant({ tenantId: 'tenant-1' }, () =>
      images.findWithGlobals('tenant-1'),
    );
    const names = result.map((i) => i.name).sort();
    // tenant-1's four images + the one global image; NOT tenant-2's images and
    // NOT either non-Image PDF.
    expect(names).toEqual([
      'global.jpg',
      't1-4k.jpg',
      't1-land.jpg',
      't1-port.jpg',
      't1-square.jpg',
    ]);
    expect(result.every((i) => i instanceof Image)).toBe(true);
  });

  it('findGlobal() returns only global images under an active tenant context (no throw)', async () => {
    await seed();
    // Add a global (tenant-less) image and a global non-Image asset via system
    // context so no tenant id is auto-populated.
    const { withSystemContext } = await import('@happyvertical/smrt-tenancy');
    await withSystemContext(async () => {
      await (
        await images.create({ name: 'global.jpg', width: 800, height: 600 })
      ).save();
      await (
        await assets.create({
          name: 'global-doc.pdf',
          mimeType: 'application/pdf',
        })
      ).save();
    });

    // Regression: re-declaring `@TenantScoped` made `list({ where: { tenantId:
    // null } })` throw a TenantIsolationError under any active context (the
    // interceptor treats an explicit null tenant filter as a violation). Under
    // tenant-1, findGlobal must still return the tenant-less image — never a
    // tenant-scoped image and never the non-Image PDF.
    const result = await withTenant({ tenantId: 'tenant-1' }, () =>
      images.findGlobal(),
    );
    expect(result.map((i) => i.name)).toEqual(['global.jpg']);
    expect(result.every((i) => i instanceof Image)).toBe(true);
  });

  it('findWithGlobals() fails closed when asked for a tenant other than the active context (#1400)', async () => {
    await seed();
    // The raw bypass disables the interceptor's isolation guard, so the method
    // replicates it: under tenant-1, a caller must not be able to read
    // tenant-2's images by passing tenant-2's id (e.g. from untrusted params).
    await expect(
      withTenant({ tenantId: 'tenant-1' }, () =>
        images.findWithGlobals('tenant-2'),
      ),
    ).rejects.toThrow(/isolation/i);
  });

  it('findWithGlobals() still serves an arbitrary tenant under system context (admin path)', async () => {
    await seed();
    // No enforced tenant (system context) preserves the deliberate cross-tenant
    // capability: an admin path can fetch any tenant's images plus globals.
    const { withSystemContext } = await import('@happyvertical/smrt-tenancy');
    const result = await withSystemContext(() =>
      images.findWithGlobals('tenant-2'),
    );
    // tenant-2's four images (no globals seeded in this case); only Images.
    expect(result.map((i) => i.name).sort()).toEqual([
      't2-4k.jpg',
      't2-land.jpg',
      't2-port.jpg',
      't2-square.jpg',
    ]);
    expect(result.every((i) => i instanceof Image)).toBe(true);
  });
});
