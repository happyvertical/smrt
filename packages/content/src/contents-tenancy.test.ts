/**
 * Tenant isolation of the subtype rows the Content routes serve, through the
 * generated route files with the real tenant interceptor enabled.
 */
import { AsyncResource } from 'node:async_hooks';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { syncSchema } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Contents } from './contents';
import { GET as getList } from './routes/api/v1/contents/+server';
import {
  DELETE as deleteContent,
  GET as getSingle,
  PUT as updateContent,
} from './routes/api/v1/contents/[id]/+server';
import { GET as getBySlug } from './routes/api/v1/contents/by-slug/+server';

let currentContents: Contents | undefined;

const CONTENT_REFERENCES_SCHEMA = `
CREATE TABLE IF NOT EXISTS content_references (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  context TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  tenant_id TEXT,
  source_id TEXT,
  target_id TEXT,
  target_version INTEGER
);
CREATE INDEX IF NOT EXISTS content_references_id_idx ON content_references (id);
CREATE UNIQUE INDEX IF NOT EXISTS content_references_source_id_target_id_idx ON content_references (source_id, target_id);
`;

const CONTENT_VERSIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS content_versions (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  content_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  kind TEXT DEFAULT 'manual',
  title TEXT,
  description TEXT,
  body TEXT,
  status TEXT,
  summary TEXT,
  snapshot TEXT,
  metadata TEXT,
  tenant_id TEXT
);
CREATE INDEX IF NOT EXISTS content_versions_id_idx ON content_versions (id);
CREATE UNIQUE INDEX IF NOT EXISTS content_versions_content_id_version_idx ON content_versions (content_id, version);
`;

vi.mock('#lib/server/smrt.js', () => {
  return {
    // Defined but absent, as in the real module: generated routes probe the
    // deprecated accessors before falling back to `runtime`.
    getCollection: undefined,
    getSmrtConfig: undefined,
    runtime: {
      getCollection: async () => {
        if (!currentContents) {
          throw new Error('Test collection not initialized');
        }

        return currentContents;
      },
      classOptions: () => ({}),
    },
  };
});

vi.mock('#lib/server/seed-contents.js', () => ({
  seedContents: async () => {},
}));

vi.mock('#lib/server/seed-images.js', () => ({
  seedImages: async () => {},
}));

// Mock SvelteKit json as just a plain Response
vi.mock('@sveltejs/kit', () => {
  return {
    json: (data: any, init?: any) => {
      return new Response(JSON.stringify(data), {
        status: init?.status || 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    error: (status: number, body?: any) =>
      Object.assign(
        new Error(typeof body === 'string' ? body : body?.message || 'Error'),
        {
          status,
          body,
        },
      ),
  };
});

const TENANT_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1';
const TENANT_B = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2';
const ALL = [
  'contents.read',
  'contents.create',
  'contents.update',
  'contents.delete',
];

type Row = { id: string; slug: string };

describe.each([
  'Article',
  'ContentDocument',
  'Mirror',
])('tenant isolation of a %s row through the Content routes', (subtype) => {
  let db: DatabaseInterface;
  let mine: Row;
  let theirs: Row;
  let ownerless: Row;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    currentContents = await Contents.create({ db });
    await syncSchema({ db, schema: CONTENT_REFERENCES_SCHEMA });
    await syncSchema({ db, schema: CONTENT_VERSIONS_SCHEMA });
    const seed = async (title: string, tenantId: string | null) => {
      const row = await currentContents!.create({
        _meta_type: `@happyvertical/smrt-content:${subtype}`,
        title,
        slug: title,
        tenantId,
      });
      await row.save();
      return { id: row.id as string, slug: row.slug as string };
    };
    mine = await seed('mine', TENANT_A);
    theirs = await seed('theirs', TENANT_B);
    ownerless = await seed('ownerless', null);
    enableTenancy();
  });

  afterEach(async () => {
    disableTenancy();
    await (db as { close?: () => Promise<void> }).close?.();
    currentContents = undefined;
  });

  const event = (
    tenantId: string,
    {
      id,
      body,
      query = '',
      permissions = ALL,
    }: {
      id?: string;
      body?: unknown;
      query?: string;
      permissions?: string[];
    } = {},
  ) => {
    const url = new URL(`http://localhost/api/v1/contents${query}`);
    return {
      url,
      params: id ? { id } : {},
      request: new Request(url, {
        method: body === undefined ? 'GET' : 'PUT',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      locals: {
        smrtAuth: true,
        user: { id: 'user' },
        tenantId,
        permissions,
      },
    } as any;
  };

  // Each call is its own request: a route enters the caller's tenant for the
  // rest of its async scope, as one served request does.
  const answer = (handler: (input: any) => unknown, input: unknown) =>
    new AsyncResource('request').runInAsyncScope(async () => {
      try {
        const res = (await handler(input)) as Response;
        const body = await res.json();
        return { status: res.status, code: body?.code, body };
      } catch (cause: any) {
        return { status: cause?.status, code: cause?.body?.code, body: cause };
      }
    });

  const stored = async (row: Row) => {
    const { rows } = await db.query(
      'SELECT title, tenant_id, _meta_type FROM contents WHERE id = ?',
      [row.id],
    );
    return rows[0];
  };

  const update = (tenant: string, row: Row, body: unknown, rest = {}) =>
    answer(updateContent, event(tenant, { id: row.id, body, ...rest }));
  const remove = (tenant: string, row: Row, rest = {}) =>
    answer(deleteContent, event(tenant, { id: row.id, ...rest }));
  const read = (tenant: string, row: Row, rest = {}) =>
    answer(getSingle, event(tenant, { id: row.id, ...rest }));
  const bySlug = (tenant: string, row: Row, rest = {}) =>
    answer(getBySlug, event(tenant, { query: `?slug=${row.slug}`, ...rest }));
  const listed = async (tenant: string) => {
    const { status, body } = await answer(getList, event(tenant));
    expect(status).toBe(200);
    return {
      ids: body.items.map((item: Row) => item.id),
      count: body.count,
    };
  };

  it('lists and counts only the caller tenant rows', async () => {
    expect(await listed(TENANT_A)).toEqual({ ids: [mine.id], count: 1 });
    expect(await listed(TENANT_B)).toEqual({ ids: [theirs.id], count: 1 });
  });

  it('lets a tenant read, update and delete its own row', async () => {
    expect((await read(TENANT_A, mine)).status).toBe(200);
    expect((await bySlug(TENANT_A, mine)).body.result.id).toBe(mine.id);
    expect((await update(TENANT_A, mine, { title: 'renamed' })).status).toBe(
      200,
    );
    expect((await stored(mine)).title).toBe('renamed');
    expect((await remove(TENANT_A, mine)).status).toBe(200);
    expect(await stored(mine)).toBeUndefined();
  });

  // A row of another tenant, and a row without an owner, do not exist here.
  it.each([
    ['another tenant', () => theirs],
    ['no tenant', () => ownerless],
  ])('refuses a row of %s by id and by slug', async (_owner, row) => {
    const before = await stored(row());

    expect((await read(TENANT_A, row())).status).toBe(404);
    expect((await update(TENANT_A, row(), { title: 'taken' })).status).toBe(
      404,
    );
    expect((await remove(TENANT_A, row())).status).toBe(404);
    expect(await bySlug(TENANT_A, row())).toMatchObject({
      status: 200,
      body: { result: null },
    });

    expect(await stored(row())).toEqual(before);
  });

  it('refuses moving a row to another tenant', async () => {
    const before = await stored(mine);

    expect(await update(TENANT_A, mine, { tenantId: TENANT_B })).toMatchObject({
      status: 403,
      code: 'TENANT_MISMATCH',
    });

    expect(await stored(mine)).toEqual(before);
  });

  // A subtype row has no permission name of its own: `contents.*` covers it.
  it('reads with contents.read alone, and only that', async () => {
    const reader = { permissions: ['contents.read'] };
    expect((await read(TENANT_A, mine, reader)).status).toBe(200);
    expect((await bySlug(TENANT_A, mine, reader)).body.result.id).toBe(mine.id);
    const list = await answer(getList, event(TENANT_A, reader));
    expect(list.body.items.map((item: Row) => item.id)).toEqual([mine.id]);
    expect((await read(TENANT_A, theirs, reader)).status).toBe(404);

    const denied = { status: 403, code: 'PERMISSION_DENIED' };
    for (const permissions of [
      [],
      ALL.filter((slug) => slug !== 'contents.read'),
      ['articles.read', 'contentdocuments.read', 'mirrors.read'],
    ]) {
      expect(await read(TENANT_A, mine, { permissions })).toMatchObject(denied);
      expect(await bySlug(TENANT_A, mine, { permissions })).toMatchObject(
        denied,
      );
      expect(
        await answer(getList, event(TENANT_A, { permissions })),
      ).toMatchObject(denied);
    }
    expect(await update(TENANT_A, mine, { title: 'x' }, reader)).toMatchObject(
      denied,
    );
  });

  it('refuses a caller without the update and delete permissions', async () => {
    const before = await stored(mine);
    const none = { permissions: [] };
    const denied = { status: 403, code: 'PERMISSION_DENIED' };

    expect(await update(TENANT_A, mine, { title: 'x' }, none)).toMatchObject(
      denied,
    );
    expect(await remove(TENANT_A, mine, none)).toMatchObject(denied);

    expect(await stored(mine)).toEqual(before);
  });
});
