/** #6217: membership loss and session writes share the PostgreSQL row lock. */
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import {
  createIsolatedTestDbFromManifest,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import { describe, expect, it } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { SessionService } from '../services/SessionService.js';
import { MembershipStatus, SessionStatus } from '../types/index.js';
import { enrollmentTestObjects } from './terminal-enrollment-fixture.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres('membership loss and session writes on PostgreSQL', () => {
  it.each([
    ['mint', 'remove', true],
    ['mint', 'suspend', false],
    ['switch', 'remove', false],
    ['switch', 'suspend', true],
    ['mint', 'remove', false],
    ['mint', 'suspend', true],
    ['switch', 'remove', true],
    ['switch', 'suspend', false],
  ] as const)('%s versus %s (session write first: %s)', async (kind, loss, mintFirst) => {
    const isolated = await createIsolatedTestDbFromManifest({
      includeObjects: enrollmentTestObjects,
    });
    const options = { db: isolated.config };
    const db = isolated.baseDb;
    const userId = randomUUID();
    const tenantId = randomUUID();
    const otherTenantId = randomUUID();
    const roleId = randomUUID();
    const membershipId = randomUUID();
    try {
      const users = await UserCollection.create(options);
      const tenants = await TenantCollection.create(options);
      const roles = await RoleCollection.create(options);
      const memberships = await MembershipCollection.create(options);
      const service = await SessionService.create(options);
      const sessions = await SessionCollection.create(options);
      await users.create({ id: userId, email: `${userId}@example.com` });
      await tenants.create({ id: tenantId, name: tenantId });
      await tenants.create({ id: otherTenantId, name: otherTenantId });
      await roles.create({ id: roleId, name: roleId });
      await memberships.create({ id: membershipId, userId, tenantId, roleId });
      await memberships.create({ userId, tenantId: otherTenantId, roleId });
      const { sessionId: other } = await service.createSession(
        userId,
        otherTenantId,
      );
      const { sessionId: original } = await service.createSession(userId);
      let issued: string | null = null;
      let refused = false;
      const issue = async (service: SessionService) => {
        if (kind === 'switch') {
          const result = await service.switchTenant(original, tenantId);
          issued = result.sessionId;
          refused = !result.switched;
        } else {
          try {
            issued = (await service.createSession(userId, tenantId)).sessionId;
          } catch (error) {
            if (
              !(error instanceof Error) ||
              !error.message.includes('active membership')
            )
              throw error;
            refused = true;
          }
        }
      };
      const lose = async (memberships: MembershipCollection) => {
        const row = await memberships.get(membershipId, { cache: false });
        if (!row) throw new Error('Expected membership');
        if (loss === 'remove') await row.delete();
        else {
          row.status = MembershipStatus.INACTIVE;
          await row.save();
        }
      };
      // Hold the first transaction open after the actual service/model write.
      // The opposing operation must wait for that transaction's membership
      // lock before deciding authority or sweeping session rows.
      let firstWritten!: () => void;
      const written = new Promise<void>((resolve) => {
        firstWritten = resolve;
      });
      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const first = db.transaction(async (tx) => {
        try {
          if (mintFirst) await issue(await SessionService.create({ db: tx }));
          else await lose(await MembershipCollection.create({ db: tx }));
        } finally {
          firstWritten();
        }
        await hold;
      });
      await written;
      const second = mintFirst ? lose(memberships) : issue(service);
      let secondFinished = false;
      void second.then(
        () => {
          secondFinished = true;
        },
        () => {
          secondFinished = true;
        },
      );
      await setTimeout(100);
      const waited = !secondFinished;
      release();
      await Promise.all([first, second]);
      expect(waited).toBe(true);
      if (mintFirst) {
        expect(issued).not.toBeNull();
        expect((await sessions.get(issued as string))?.status).toBe(
          SessionStatus.REVOKED,
        );
      } else {
        expect(refused).toBe(true);
        expect(issued).toBeNull();
        expect(await service.loadSessionContextById(original)).not.toBeNull();
      }
      const row = await memberships.get(membershipId, { cache: false });
      if (row) {
        row.status = MembershipStatus.ACTIVE;
        await row.save();
      } else
        await memberships.create({
          id: membershipId,
          userId,
          tenantId,
          roleId,
        });
      if (issued)
        expect(await service.loadSessionContextById(issued)).toBeNull();
      expect(await service.loadSessionContextById(other)).not.toBeNull();
      expect(
        await service.loadSessionContextById(
          (await service.createSession(userId, tenantId)).sessionId,
        ),
      ).not.toBeNull();
    } finally {
      await db.query('DELETE FROM sessions WHERE user_id = ?', userId);
      await db.query('DELETE FROM memberships WHERE user_id = ?', userId);
      await db.query('DELETE FROM users WHERE id = ?', userId);
      await db.query(
        'DELETE FROM tenants WHERE id IN (?, ?)',
        tenantId,
        otherTenantId,
      );
      await db.query('DELETE FROM roles WHERE id = ?', roleId);
      await isolated.cleanup();
    }
  });
});
