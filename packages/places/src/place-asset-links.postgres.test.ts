/**
 * Picture links on real PostgreSQL: `place_assets` (a place's pictures and its
 * one main picture) and `asset_tags` (smrt-assets tags), both tenant-scoped,
 * with the links going when the picture or the place is deleted. Gated on
 * `DATABASE_URL` (see `scripts/run-with-ci-postgres.mjs`).
 */

import { randomUUID } from 'node:crypto';
import {
  AssetCollection,
  AssetTagCollection,
} from '@happyvertical/smrt-assets';
import { GlobalInterceptors } from '@happyvertical/smrt-core';
import { readMetadata } from '@happyvertical/smrt-core/metadata';
import {
  createTenantInterceptor,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  createIsolatedTestDbFromManifest,
  type IsolatedTestDbResult,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import {
  PLACE_MAIN_ASSET_RELATIONSHIP,
  PlaceAssetCollection,
  PlaceCollection,
} from './index.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres('picture links on PostgreSQL', () => {
  let isolated: IsolatedTestDbResult | undefined;
  let assets: AssetCollection;
  let places: PlaceCollection;

  // Tenant isolation is what an app installs; enforce it here too.
  beforeAll(() => GlobalInterceptors.register(createTenantInterceptor()));
  afterAll(() => GlobalInterceptors.clear());

  beforeEach(async () => {
    isolated = await createIsolatedTestDbFromManifest({
      includeObjects: [
        '@happyvertical/smrt-places:Place',
        '@happyvertical/smrt-places:PlaceAsset',
        '@happyvertical/smrt-assets:Asset',
        '@happyvertical/smrt-assets:AssetTag',
        '@happyvertical/smrt-assets:AssetAssociation',
        '@happyvertical/smrt-tags:Tag',
      ],
    });
    assets = await AssetCollection.create({ db: isolated.db });
    places = await PlaceCollection.create({ db: isolated.db });
  });

  afterEach(async () => {
    await isolated?.cleanup();
    isolated = undefined;
  });

  function picture(tenantId: string, name: string) {
    return withTenant({ tenantId }, () =>
      assets.create({
        name,
        mimeType: 'image/jpeg',
        sourceUri: `file:///tmp/${name}`,
        tenantId,
      }),
    );
  }

  it('counts towns with qualifying metadata on the same map before paging', async () => {
    const links = await PlaceAssetCollection.create({ db: places.db });
    const tenantId = randomUUID();
    const search = {
      tenantId,
      fields: {
        population: { column: 'metadata', key: 'population', type: 'number' },
      },
      conditions: [
        {
          kind: 'condition',
          field: 'population',
          operator: 'gt',
          value: 10000,
        },
      ],
      related: [
        {
          collection: links,
          localField: 'id',
          foreignField: 'placeId',
          where: { relationship: 'map' },
          related: [
            {
              collection: assets,
              localField: 'assetId',
              foreignField: 'id',
              where: { mimeType: 'application/pdf' },
              fields: {
                adopted: {
                  column: 'metadata',
                  key: 'adopted',
                  type: 'boolean',
                },
              },
              conditions: [
                {
                  kind: 'condition',
                  field: 'adopted',
                  operator: 'eq',
                  value: true,
                },
              ],
            },
          ],
        },
      ],
    } as const;
    async function town(population: unknown, maps: string[]) {
      const place = await places.create({
        name: randomUUID(),
        metadata: { population },
      });
      await place.save();
      for (const version of maps) {
        const asset = await assets.create({
          name: randomUUID(),
          sourceUri: `file:///tmp/${randomUUID()}`,
          mimeType: version === 'image' ? 'image/png' : 'application/pdf',
          metadata: { adopted: version !== 'draft' },
        });
        await asset.save();
        await place.addAsset(asset, 'map');
      }
      return place.id;
    }
    await withTenant({ tenantId: randomUUID() }, () =>
      town(20000, ['adopted']),
    );
    await withTenant({ tenantId }, async () => {
      await town(9999, ['adopted']);
      await town(10000, ['adopted']);
      await town('20000', ['adopted']);
      await town(10001, ['draft', 'image']);
      await town(10001, []);
      const ids = [
        await town(10001, ['adopted', 'adopted']),
        await town(12000, ['adopted']),
      ].sort();
      expect(await places.queryMetadata(search)).toEqual({ ids, total: 2 });
      expect(
        await places.queryMetadata({ ...search, limit: 1, offset: 1 }),
      ).toEqual({ ids: ids.slice(1), total: 2 });
      expect(
        await places.queryMetadata({ ...search, limit: 1, offset: 2 }),
      ).toEqual({ ids: [], total: 2 });
    });
    await withTenant({ tenantId: randomUUID() }, async () => {
      expect(await places.queryMetadata(search)).toEqual({ ids: [], total: 0 });
    });
  });

  it('preserves the scope of an authorized shared place', async () => {
    const id = await withSystemContext(async () => {
      const place = await places.create({
        name: 'Shared town',
        tenantId: null,
      });
      place.setMetadata({ population: 0 });
      await place.save();
      return place.id;
    });
    if (!id) throw new Error('Missing shared place ID');
    const [place] = await withTenant({ tenantId: randomUUID() }, () =>
      places.findGlobal(),
    );
    expect(place.tenantId).toBeNull();
    const subject = {
      tenantId: null,
      type: '@happyvertical/smrt-places:Place',
      id,
    };
    const field = {
      id: 'population',
      type: 'number',
      subjectType: subject.type,
    } as const;
    if (!place.id) throw new Error('Missing persisted ID');
    const values = readMetadata(
      { subject, field, asOf: '2026-01-01T00:00:00Z' },
      [
        {
          subject: {
            type: subject.type,
            tenantId: place.tenantId,
            id: place.id,
          },
          field: field.id,
          value: place.getMetadata().population,
        },
      ],
    );
    expect(values).toEqual([{ value: 0, evidence: [] }]);
  });

  it('reads typed place metadata from PostgreSQL under the owning tenant', async () => {
    const tenantId = randomUUID();
    const id = await withTenant({ tenantId }, async () => {
      const place = await places.create({ name: 'Example Town', tenantId });
      place.setMetadata({ population: 10001 });
      await place.save();
      return place.id as string;
    });
    await withTenant({ tenantId }, async () => {
      const place = await places.get({ id });
      if (!place) throw new Error('Place was not persisted');
      const subject = {
        tenantId,
        type: '@happyvertical/smrt-places:Place',
        id,
      };
      const values = readMetadata(
        {
          subject,
          field: {
            id: 'population',
            subjectType: subject.type,
            type: 'number',
            unit: 'people',
          },
          asOf: '2026-01-01T00:00:00Z',
          condition: {
            kind: 'condition',
            field: 'population',
            operator: 'gt',
            value: 10000,
          },
        },
        [
          {
            subject: {
              ...subject,
              id: place.id as string,
              tenantId: place.tenantId,
            },
            field: 'population',
            unit: 'people',
            value: place.getMetadata().population,
          },
        ],
      );
      expect(values).toEqual([{ value: 10001, evidence: [] }]);
    });
    expect(
      await withTenant({ tenantId: randomUUID() }, () => places.get({ id })),
    ).toBeNull();
  });

  it('links pictures to a place, keeps one main picture, refuses other towns, cascades', async () => {
    const townA = randomUUID();
    const townB = randomUUID();
    const front = await picture(townA, 'front.jpg');
    const side = await picture(townA, 'side.jpg');
    const elsewhere = await picture(townB, 'elsewhere.jpg');

    await withTenant({ tenantId: townA }, async () => {
      const hall = await places.create({ name: 'Town Hall', tenantId: townA });
      await hall.addAsset(front, 'depicts');
      await hall.addAsset(side, 'depicts');
      await hall.setMainAsset(front);
      await hall.setMainAsset(side);
      await expect(hall.addAsset(elsewhere, 'depicts')).rejects.toThrow(
        /another tenant/,
      );

      expect((await hall.getMainAsset())?.id).toBe(side.id);
      expect((await hall.getAssets('depicts')).map((a) => a.id).sort()).toEqual(
        [front.id, side.id].sort(),
      );

      const rows = await isolated?.db.query(
        `SELECT relationship, CAST(tenant_id AS VARCHAR) AS tenant_id, slug, CAST(id AS VARCHAR) AS id
           FROM place_assets ORDER BY relationship`,
      );
      expect(rows?.rows.map((row) => row.relationship)).toEqual([
        'depicts',
        'depicts',
        PLACE_MAIN_ASSET_RELATIONSHIP,
      ]);
      for (const row of rows?.rows ?? []) {
        expect(row.tenant_id).toBe(townA);
        // Junction rows have no name: their slug is their id.
        expect(row.slug).toBe(row.id);
      }

      await side.delete();
      const links = await PlaceAssetCollection.create({ db: isolated?.db });
      expect((await links.list({})).map((l) => l.assetId)).toEqual([front.id]);
      await hall.delete();
      expect(await links.list({})).toEqual([]);
    });
  });

  it('tags pictures in their own town and drops tag links with the picture', async () => {
    const townA = randomUUID();
    const townB = randomUUID();
    const hall = await picture(townA, 'hall.jpg');
    const park = await picture(townA, 'park.jpg');
    const other = await picture(townB, 'other.jpg');

    const tag = await withTenant({ tenantId: townA }, async () => {
      const created = await assets.addTag(hall.id as string, 'Town hall');
      await assets.addTag(hall.id as string, 'town-hall');
      await assets.addTag(park.id as string, 'Town hall');
      return created;
    });
    const otherTag = await withTenant({ tenantId: townB }, () =>
      assets.addTag(other.id as string, 'Town hall'),
    );
    expect(otherTag.id).not.toBe(tag.id);
    expect(tag.tenantId).toBe(townA);

    await withTenant({ tenantId: townA }, async () => {
      expect(
        (await assets.getByTag('town-hall')).map((a) => a.id).sort(),
      ).toEqual([hall.id, park.id].sort());
      // Another town's picture is not visible here, so it cannot be tagged.
      await expect(assets.addTag(other.id as string, 'x')).rejects.toThrow(
        /not found/,
      );
    });

    const count = await isolated?.db.query(
      'SELECT COUNT(*) AS n FROM asset_tags',
    );
    expect(Number(count?.rows[0]?.n)).toBe(3);

    await withTenant({ tenantId: townA }, async () => {
      await hall.delete();
      const links = await AssetTagCollection.create({ db: isolated?.db });
      expect((await links.list({})).map((row) => row.assetId)).toEqual([
        park.id,
      ]);
    });
  });
});
