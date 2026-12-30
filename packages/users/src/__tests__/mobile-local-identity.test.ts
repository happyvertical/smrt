import { getTestDatabase } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { describe, expect, it } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { provisionLocalPasswordOwner } from '../services/LocalIdentityService.js';
import {
  PasswordCredentialError,
  PasswordCredentialService,
} from '../services/PasswordCredentialService.js';
import { SessionService } from '../services/SessionService.js';

const password = 'a locally owned long password';
const passwordPolicy = {
  allowUnpepperedPasswords: true,
  scrypt: { N: 1024, r: 8, p: 1 },
};

describe('local canonical identity', () => {
  it('sets up once, authenticates real credentials and reloads live membership', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const tenantId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const input = {
      db,
      transaction: 'caller' as const,
      tenantId,
      userId,
      name: 'Guardian',
      familyName: 'Family',
      email: 'guardian@example.com',
      password,
      passwordPolicy,
    };
    await UserCollection.create({ db });
    await TenantCollection.create({ db });
    await withTenant({ tenantId, userId }, async () => {
      await expect(
        db.transaction(async (tx) => {
          await provisionLocalPasswordOwner({ ...input, db: tx });
          throw new Error('interrupted setup');
        }),
      ).rejects.toThrow('interrupted setup');
      expect(await db.get('users', { id: userId })).toBeFalsy();
      expect(await db.get('tenants', { id: tenantId })).toBeFalsy();
      const result = await db.transaction(async (tx) =>
        provisionLocalPasswordOwner({ ...input, db: tx }),
      );
      expect(result).toMatchObject({ userId, tenantId });
      expect(await db.get('profiles', { id: result.profileId })).toMatchObject({
        tenant_id: tenantId,
        _meta_type: '@happyvertical/smrt-profiles:Person',
      });
      await expect(
        db.transaction(async (tx) =>
          provisionLocalPasswordOwner({ ...input, db: tx }),
        ),
      ).rejects.toThrow('empty installation');
      const credentials = await PasswordCredentialService.create({
        db,
        localTenantId: tenantId,
        password: passwordPolicy,
        limiter: { audit: false },
      });
      await expect(
        credentials.signIn({
          identifier: input.email,
          password: 'wrong password',
          tenantId,
        }),
      ).rejects.toBeInstanceOf(PasswordCredentialError);
      const login = await credentials.signIn({
        identifier: input.email,
        password,
        tenantId,
      });
      const wrongScopeCredentials = await PasswordCredentialService.create({
        db,
        localTenantId: crypto.randomUUID(),
        password: passwordPolicy,
        limiter: { audit: false },
      });
      await expect(
        wrongScopeCredentials.signIn({
          identifier: input.email,
          password,
          tenantId,
        }),
      ).rejects.toBeInstanceOf(PasswordCredentialError);
      const sessions = await SessionService.create({
        db,
        localTenantId: tenantId,
      });
      const actor = await sessions.loadSessionContextByToken(
        login.sessionToken,
      );
      expect(actor?.user.id).toBe(userId);
      expect(actor?.membership?.id).toBe(result.membershipId);
      expect(actor?.permissions.length).toBeGreaterThan(0);
      const foreign = await SessionService.create({
        db,
        localTenantId: crypto.randomUUID(),
      });
      await expect(
        foreign.loadSessionContextByToken(login.sessionToken),
      ).rejects.toThrow('Local permission scope');
      const memberships = await MembershipCollection.create({ db });
      const membership = await memberships.get(result.membershipId);
      if (!membership) throw new Error('missing membership');
      await membership.delete();
      expect(
        await sessions.loadSessionContextByToken(login.sessionToken),
      ).toBeNull();
    });
  });

  it('refuses setup outside the trusted local identity without writing', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await expect(
      provisionLocalPasswordOwner({
        db,
        transaction: 'caller',
        tenantId: crypto.randomUUID(),
        userId: crypto.randomUUID(),
        name: 'Owner',
        username: 'owner',
        password,
        passwordPolicy,
      }),
    ).rejects.toThrow('trusted installation context');
  });
});
