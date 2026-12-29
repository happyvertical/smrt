import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { syncSchema } from '@happyvertical/sql';
import type { RequestEvent } from '@sveltejs/kit';
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Contents } from './contents';
import {
  POST as createContent,
  GET as getList,
} from './routes/api/v1/contents/+server';
import {
  DELETE as deleteContent,
  GET as getSingle,
  PUT as updateContent,
} from './routes/api/v1/contents/[id]/+server';

let currentContents: Contents | undefined;

function getFixtureContents(): Contents {
  if (!currentContents) throw new Error('Test collection not initialized');
  return currentContents;
}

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

describe('Content API Endpoints', () => {
  let db: DatabaseInterface;
  let mockLocals: App.Locals;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    currentContents = await Contents.create({ db });
    await syncSchema({ db, schema: CONTENT_REFERENCES_SCHEMA });
    await syncSchema({ db, schema: CONTENT_VERSIONS_SCHEMA });

    mockLocals = {
      // Mark the request authenticated for the generated routes' fail-closed
      // auth guard (#1540). Content declares no `api.public`, so PUBLIC_ACCESS
      // is false and every route — read and write — requires a resolved
      // principal; `smrtAuth: true` is the guard's explicit opt-in marker.
      smrtAuth: true,
      // Generated write routes also require the operation permission from the
      // session snapshot (#2977).
      permissions: [
        'contents.read',
        'contents.create',
        'contents.update',
        'contents.delete',
      ],
      tenantId: 'test-tenant',
      profileId: 'test-user',
      // We pass the global test db down through a mocked context or expect getSmrtClient to pick up the global test registry
    };
  });

  afterEach(async () => {
    if (db && typeof (db as any).close === 'function') {
      await (db as any).close();
    }

    currentContents = undefined;
  });

  function routeEvent<
    Params extends Record<string, string>,
    RouteId extends '/api/v1/contents' | '/api/v1/contents/[id]',
  >(
    routeId: RouteId,
    params: Params,
    request: Request,
  ): RequestEvent<Params, RouteId> {
    return {
      get cookies(): never {
        throw new Error('The test route did not expect cookies');
      },
      fetch: () => Promise.reject(new Error('Unexpected route fetch')),
      getClientAddress: () => '127.0.0.1',
      locals: mockLocals,
      params,
      platform: undefined,
      request,
      route: { id: routeId },
      setHeaders: () => {},
      url: new URL(request.url),
      isDataRequest: false,
      isSubRequest: false,
      isRemoteRequest: false,
      get tracing(): never {
        throw new Error('The test route did not expect tracing');
      },
    };
  }

  function contentsEvent(request = new Request('http://localhost')) {
    return routeEvent('/api/v1/contents', {}, request);
  }

  function rowEvent(
    id: string | null | undefined,
    request = new Request('http://localhost'),
  ) {
    assert(typeof id === 'string');
    return routeEvent('/api/v1/contents/[id]', { id }, request);
  }

  function writeRequest(
    method: 'POST' | 'PUT',
    payload: unknown,
    url = 'http://localhost',
  ): Request {
    return new Request(url, {
      method,
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    });
  }

  // Helper to unwrap standard SvelteKit json() response
  async function unwrapJson(res: Response) {
    return res.json();
  }

  describe('POST /api/v1/contents', () => {
    it('creates a new content item', async () => {
      const payload = {
        name: 'my-first-post',
        title: 'My First Post',
        body: 'Hello World',
        type: 'article',
        status: 'draft',
      };

      const res = await createContent(
        contentsEvent(writeRequest('POST', payload)),
      );
      const data = await unwrapJson(res);

      expect(res.status).toBe(201);
      expect(data.title).toBe('My First Post');
      expect(data.id).toBeDefined();
    });

    it('creates content and links references', async () => {
      // Create a reference raw
      const ref1 = await getFixtureContents().create({
        name: 'Ref 1',
        title: 'Ref 1',
        tenantId: 'test-tenant',
      });

      const payload = {
        name: 'post-with-refs',
        title: 'Post with Refs',
        body: 'See references.',
        referenceIds: [ref1.id],
      };

      const res = await createContent(
        contentsEvent(writeRequest('POST', payload)),
      );
      const data = await unwrapJson(res);

      expect(res.status).toBe(201);

      // Verify via GET
      const getRes = await getSingle(rowEvent(data.id));
      const getData = await unwrapJson(getRes);

      expect(getData.referenceIds).toContain(ref1.id);
    });
  });

  describe('GET /api/v1/contents', () => {
    it('lists contents', async () => {
      await getFixtureContents().create({
        name: 'Post A',
        title: 'Post A',
        status: 'published',
        tenantId: 'test-tenant',
      });
      await getFixtureContents().create({
        name: 'Post B',
        title: 'Post B',
        status: 'draft',
        tenantId: 'test-tenant',
      });

      const res = await getList(contentsEvent());
      const data = await unwrapJson(res);

      expect(data.items).toHaveLength(2);
      expect(data.items.map((item: any) => item.title)).toEqual(
        expect.arrayContaining(['Post A', 'Post B']),
      );
      expect(data.count).toBe(2);
    });

    it('serves conditional GET: private ETag + 304 on If-None-Match (#1757)', async () => {
      await getFixtureContents().create({
        name: 'Post A',
        title: 'Post A',
        tenantId: 'test-tenant',
      });

      const first = await getList(contentsEvent());
      expect(first.status).toBe(200);
      // Content declares no api.public → private revalidatable policy.
      expect(first.headers.get('cache-control')).toBe('private, no-cache');
      const etag = first.headers.get('etag') as string;
      expect(etag).toMatch(/^"/);

      const revalidated = await getList(
        contentsEvent(
          new Request('http://localhost', {
            headers: { 'if-none-match': etag },
          }),
        ),
      );
      expect(revalidated.status).toBe(304);
      expect(await revalidated.text()).toBe('');
      expect(revalidated.headers.get('etag')).toBe(etag);
    });
  });

  describe('GET /api/v1/contents/[id]', () => {
    it('retrieves single content with references', async () => {
      const ref = await getFixtureContents().create({
        name: 'A ref',
        title: 'A ref',
      });

      const main = await getFixtureContents().create({
        name: 'Main',
        title: 'Main',
        tenantId: 'test-tenant',
      });
      await main.addReference(ref);

      const res = await getSingle(rowEvent(main.id));
      const data = await unwrapJson(res);

      expect(data.title).toBe('Main');
      expect(data.referenceIds).toBeDefined();
      expect(data.referenceIds.length).toBe(1);
      expect(data.referenceIds[0]).toBe(ref.id);
      expect(data.references).toHaveLength(1);
      expect(data.references[0].id).toBe(ref.id);
      expect(data.references[0].title).toBe('A ref');
    });

    it('returns 404 for missing content', async () => {
      await expect(getSingle(rowEvent('missing'))).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('PUT /api/v1/contents/[id]', () => {
    it('updates content properties and syncs references', async () => {
      const ref1 = await getFixtureContents().create({
        name: 'Ref 1',
        title: 'Ref 1',
      });
      const ref2 = await getFixtureContents().create({
        name: 'Ref 2',
        title: 'Ref 2',
      });

      const main = await getFixtureContents().create({
        name: 'Old Title',
        title: 'Old Title',
        tenantId: 'test-tenant',
      });
      await main.addReference(ref1);

      const payload = {
        title: 'New Title',
        referenceIds: [ref2.id], // Drop ref1, add ref2
      };

      const res = await updateContent(
        rowEvent(main.id, writeRequest('PUT', payload)),
      );
      const data = await unwrapJson(res);

      expect(data.title).toBe('New Title');
      expect(data.referenceIds).toContain(ref2.id);
      expect(data.referenceIds).not.toContain(ref1.id);
    });
  });

  describe('DELETE /api/v1/contents/[id]', () => {
    it('deletes content', async () => {
      const main = await getFixtureContents().create({
        name: 'To Delete',
        title: 'To Delete',
        tenantId: 'test-tenant',
      });

      const res = await deleteContent(rowEvent(main.id));
      const data = await unwrapJson(res);

      expect(data.success).toBe(true);

      // confirm 404
      await expect(getSingle(rowEvent(main.id))).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  // Promotion and feed sync write subtype rows, so the base routes serve them.
  describe.each([
    'Article',
    'ContentDocument',
    'Mirror',
  ])('a %s row through the Content routes', (subtype) => {
    it('is listed, read, updated and deleted', async () => {
      const row = await getFixtureContents().create({
        _meta_type: `@happyvertical/smrt-content:${subtype}`,
        title: `A ${subtype}`,
        tenantId: 'test-tenant',
      });
      await row.save();
      const url = 'http://localhost/api/v1/contents';
      const at = rowEvent(row.id, new Request(url));
      const list = await (
        await getList(contentsEvent(new Request(url)))
      ).json();
      expect(list.items.map((item: any) => item.id)).toContain(row.id);
      expect((await getSingle(at)).status).toBe(200);
      const updated = await updateContent(
        rowEvent(row.id, writeRequest('PUT', { title: 'Renamed' }, url)),
      );
      expect(updated.status).toBe(200);
      expect((await deleteContent(at)).status).toBe(200);
    });
  });
});
