import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getTestDatabase,
  MCPGenerator,
  ObjectRegistry,
  type SmartObjectManifest,
} from '@happyvertical/smrt-core';
import { APIGenerator } from '@happyvertical/smrt-core/generators';
import {
  buildWebMcpToolDefinitions,
  generateSvelteKitRoutes,
} from '@happyvertical/smrt-core/vite-plugin';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { PermissionCatalogService } from '@happyvertical/smrt-users';
import { getTestManifestPath } from '@happyvertical/smrt-vitest';
import { expect, it } from 'vitest';
import { PullRequestCollection } from '../collections/PullRequests.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { PullRequest } from '../models/PullRequest.js';

const MODEL_PREFIX = '@happyvertical/smrt-projects:';
const PR = `${MODEL_PREFIX}PullRequest`;
const WORK_ITEM = `${MODEL_PREFIX}WorkItem`;
const DISCUSSION = `${MODEL_PREFIX}RepositoryDiscussion`;

it('preserves legacy grants on the separate tenant-scoped PullRequest route', async () => {
  const db = await getTestDatabase({
    type: 'sqlite',
    url: ':memory:',
    classes: [
      WORK_ITEM,
      PR,
      `${MODEL_PREFIX}Project`,
      `${MODEL_PREFIX}Repository`,
    ],
  });
  enableTenancy();
  const owner = randomUUID();
  const foreign = randomUUID();
  const userId = randomUUID();
  let caller = owner;
  let permissions: string[] = [];
  const handler = new APIGenerator(
    {
      basePath: '/api',
      resolvePrincipal: () => ({
        tenantId: caller,
        userId,
        authenticated: true,
        permissions: new Set(permissions),
      }),
    },
    { db },
  ).generateHandler();
  const request = (
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ) =>
    handler(
      new Request(`https://host.test/api/${path}`, {
        method,
        ...(body && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      }),
    );

  try {
    const [pr, workItem] = await withTenant({ tenantId: owner }, async () => {
      const pullRequests = await PullRequestCollection.create({ db });
      const workItems = await WorkItemCollection.create({ db });
      return [
        await pullRequests.create({ title: 'Original PR' }),
        await workItems.create({ title: 'Original work item' }),
      ];
    });
    const prPath = `pullrequests/${pr.id}`;
    const itemPath = `issues/${workItem.id}`;
    const formerPrPath = `issues/${pr.id}`;
    for (const denied of [[], ['pullrequests.create', 'pullrequests.update']]) {
      permissions = denied;
      expect(
        (await request('POST', 'pullrequests', { title: 'Denied' })).status,
      ).toBe(403);
      expect((await request('PATCH', prPath, { title: 'Denied' })).status).toBe(
        403,
      );
    }
    permissions = ['pullrequests.read'];
    expect((await request('GET', prPath)).status).toBe(403);
    permissions = ['issues.read'];
    expect(await (await request('GET', prPath)).json()).toMatchObject({
      id: pr.id,
      title: 'Original PR',
    });

    permissions = ['issues.create'];
    const created = await request('POST', 'pullrequests', { title: 'New PR' });
    expect(created.status).toBe(201);
    const createdRecord = await created.json();
    expect(createdRecord).toMatchObject({
      id: expect.any(String),
      title: 'New PR',
    });
    await withTenant({ tenantId: owner }, async () => {
      const pullRequests = await PullRequestCollection.create({ db });
      expect(await pullRequests.get(createdRecord.id)).toBeInstanceOf(
        PullRequest,
      );
    });
    expect((await request('PATCH', prPath, { title: 'Denied' })).status).toBe(
      403,
    );
    permissions = ['issues.update'];
    expect(
      (await request('POST', 'pullrequests', { title: 'Denied' })).status,
    ).toBe(403);
    const updated = await request('PATCH', prPath, { title: 'Updated PR' });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      id: pr.id,
      title: 'Updated PR',
    });
    permissions = [
      'issues.read',
      'issues.create',
      'issues.update',
      'issues.delete',
    ];
    expect((await request('DELETE', prPath)).status).toBe(405);
    expect((await request('GET', formerPrPath)).status).toBe(404);
    expect(
      (await request('PATCH', formerPrPath, { title: 'Denied' })).status,
    ).toBe(405);
    expect((await request('PATCH', itemPath, { title: 'Denied' })).status).toBe(
      405,
    );
    expect((await request('POST', 'issues', { title: 'Denied' })).status).toBe(
      405,
    );
    expect(
      (await request('POST', 'issues', { title: 'Denied', createType: PR }))
        .status,
    ).toBe(405);

    caller = foreign;
    expect((await request('PATCH', prPath, { title: 'Denied' })).status).toBe(
      404,
    );
    expect(
      (
        await request('POST', 'pullrequests', {
          title: 'Denied',
          tenantId: owner,
        })
      ).status,
    ).toBe(403);
    caller = owner;
    expect(await (await request('GET', prPath)).json()).toMatchObject({
      title: 'Updated PR',
    });
    expect(await (await request('GET', itemPath)).json()).toMatchObject({
      title: 'Original work item',
    });
  } finally {
    disableTenancy();
    await db.close?.();
  }
});

it('separates generated routes and storage while sharing the existing catalog namespace', async () => {
  const manifest: SmartObjectManifest = JSON.parse(
    await readFile(getTestManifestPath(), 'utf8'),
  );
  expect(manifest.objects[PR]).toMatchObject({
    collection: 'pullrequests',
    decoratorConfig: { permissionCollection: 'issues' },
    schema: { tableName: 'pull_requests' },
  });
  expect(ObjectRegistry.getClass(PR)?.collection).toBe('pullrequests');
  expect(ObjectRegistry.getTableName(PR)).toBe('pull_requests');
  expect(ObjectRegistry.getClass(WORK_ITEM)?.collection).toBe('issues');
  expect(ObjectRegistry.getTableName(WORK_ITEM)).toBe('work_items');
  expect(ObjectRegistry.getTableName(DISCUSSION)).toBeUndefined();

  const catalogService = new PermissionCatalogService();
  expect(
    catalogService.deriveOperationPermissionSlug(PullRequest, 'update'),
  ).toBe('issues.update');
  const issues = catalogService
    .getCatalog()
    .manifestPermissions.filter(
      ({ collection }) =>
        collection === 'issues' || collection === 'pullrequests',
    );
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        slug: 'issues.read',
        qualifiedName: WORK_ITEM,
      }),
      expect.objectContaining({ slug: 'issues.create', qualifiedName: PR }),
      expect.objectContaining({ slug: 'issues.update', qualifiedName: PR }),
    ]),
  );
  expect(
    issues.some(
      ({ slug }) =>
        slug === 'issues.delete' || slug.startsWith('pullrequests.'),
    ),
  ).toBe(false);
  expect(issues.every(({ postgres }) => !postgres?.bindings?.length)).toBe(
    true,
  );

  const tools = buildWebMcpToolDefinitions(manifest);
  expect(
    tools
      .filter(({ className }) => className === 'PullRequest')
      .map(({ name, endpoint }) => [name, endpoint])
      .sort(),
  ).toEqual(
    ['create', 'get', 'list', 'update'].map((operation) => [
      `pullrequest_${operation}`,
      '/pullrequests',
    ]),
  );
  const mcp = new MCPGenerator({ classNames: [PR, WORK_ITEM, DISCUSSION] });
  expect((await mcp.generateTools()).map(({ name }) => name).sort()).toEqual([
    'pullrequest_get',
    'pullrequest_list',
    'pullrequest_merge',
    'pullrequest_summarize',
    'pullrequest_sync',
    'workitem_get',
    'workitem_incorporatefeedback',
    'workitem_list',
    'workitem_sync',
  ]);

  const root = await mkdtemp(join(tmpdir(), 'smrt-pr-permission-'));
  try {
    const routesDir = 'src/routes/api';
    await generateSvelteKitRoutes(root, manifest, {
      enabled: true,
      routesDir,
      objectsDir: 'src/lib/objects',
      rejectRouteCollisions: true,
    });
    const route = (path: string) =>
      readFile(join(root, routesDir, path, '+server.ts'), 'utf8');
    const createRoute = await route('pullrequests');
    const updateRoute = await route('pullrequests/[id]');
    expect(createRoute).toContain('const PERMISSION_COLLECTION = "issues"');
    expect(createRoute).toContain('export const POST:');
    expect(updateRoute).toContain('const PERMISSION_COLLECTION = "issues"');
    expect(updateRoute).toContain('export const PUT:');
    expect(updateRoute).not.toContain('export const DELETE:');
    expect(await route('issues')).not.toContain('export const POST:');
    expect(await route('issues/[id]')).not.toContain('export const PUT:');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
