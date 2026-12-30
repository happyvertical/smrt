/**
 * The built-in member role does not get `create` on agent schedules or tenant
 * agent bindings by default: they make work run. Seeding stays additive, so a grant an
 * earlier seed made survives a re-seed.
 */

import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../models/index.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';

const createSlugs = [
  'agent_schedules.create',
  'agentschedules.create',
  'tenant_agents.create',
  'tenantagents.create',
];
const slugs = [...createSlugs, 'agentschedules.read', 'documents.create'];

describe('default agent schedule create grants', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await (await RoleCollection.create({ db })).seedSystemRoles();
    const permissions = await PermissionCollection.create({ db });
    for (const slug of slugs) {
      await permissions.create({ slug, name: slug });
    }
  });

  afterEach(async () => {
    await db?.close?.();
  });

  const seed = async (prune = false) =>
    (await RolePermissionCollection.create({ db })).seedRolePermissions(
      undefined,
      {
        catalog: { permissions: slugs.map((slug) => ({ slug })) },
        syncCatalog: false,
        prune,
      },
    );

  it('grants schedule and agent binding create to owner and admin only', async () => {
    const { added } = await seed();

    expect(added.owner).toEqual([...slugs].sort());
    expect(added.admin).toEqual([...slugs].sort());
    expect(added.member).toEqual(['agentschedules.read', 'documents.create']);
  });

  it('keeps an existing member grant unless the re-seed prunes', async () => {
    await seed();
    const member = await (
      await RoleCollection.create({ db })
    ).findSystemRoleBySlug('member');
    const permission = (
      await (
        await PermissionCollection.create({ db })
      ).list({
        where: { slug: 'agentschedules.create' },
      })
    )[0];
    const grants = await RolePermissionCollection.create({ db });
    await grants.addPermission(member?.id as string, permission.id as string);

    expect((await seed()).removed.member).toEqual([]);
    expect(
      await grants.hasPermission(member?.id as string, permission.id as string),
    ).toBe(true);

    expect((await seed(true)).removed.member).toEqual([
      'agentschedules.create',
    ]);
  });
});
