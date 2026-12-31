import { getTestDatabase, withPageReadScope } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CatalogAuthorizationError } from '../catalog-service.js';
import {
  LearnerAuthorizationError,
  LearnerService,
} from '../learner-service.js';
import {
  assertCatalogRequestWhitelist,
  assertHostileLearnerLinks,
  assertInflightRollback,
  assertLearnerAuthorization,
  assertLearnerModels,
  assertLearnerRollback,
  assertLearnerSetupStatus,
  assertProgressHistory,
  assertQueuedRollbackAndClosure,
  assertTransactionDrain,
  learnerClasses,
  learnerFixture,
} from './learner-workflows.js';

beforeAll(() => enableTenancy());
afterAll(() => disableTenancy());
describe('LearnerService SQLite', () => {
  it('shares exact page facts while reevaluating learner and catalog policy', async () => {
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: learnerClasses,
    });
    try {
      const f = await learnerFixture(db);
      let allowLearner = true;
      let allowCatalog = true;
      const authorize = vi.fn(() => allowLearner);
      const authorizeCatalog = vi.fn(() => allowCatalog);
      const service = new LearnerService(db, authorize, authorizeCatalog);
      const request = { ...f.parent, enrollmentId: f.enrollment.id };
      const get = vi.spyOn(db, 'get');
      const query = vi.spyOn(db, 'query');
      const list = () => service.assignmentLessons(request);
      await f.as(request, () =>
        withPageReadScope(async () => {
          const [first, second] = await Promise.all([list(), list()]);
          expect(first).toEqual(second);
          expect(first).toHaveLength(2);
          const title = first[0].lesson.title;
          first[0].lesson.title = 'changed';
          expect(second[0].lesson.title).toBe(title);
          expect(authorize).toHaveBeenCalledTimes(2);
          expect(authorizeCatalog).toHaveBeenCalledTimes(4);
          for (const [table, calls] of [
            ['memberships', 2],
            ['profiles', 1],
            ['profile_relationships', 1],
            ['curricula', 1],
          ] as const)
            expect(
              get.mock.calls.filter(([name]) => name === table),
            ).toHaveLength(calls);
          for (const table of [
            'learners',
            'enrollments',
            'courses',
            'lessons',
          ]) {
            const select = new RegExp(`\\bFROM ["\\x60]?${table}\\b`, 'i');
            expect(
              query.mock.calls.filter(([sql]) => select.test(sql)),
            ).toHaveLength(1);
          }

          await service.getLearnerSetupStatus({
            ...request,
            learnerUserId: f.own.actorUserId,
          });
          expect(
            get.mock.calls.filter(([name]) => name === 'memberships'),
          ).toHaveLength(2);
          await expect(
            service.getLearner({ ...request, learnerId: String(f.sibling.id) }),
          ).rejects.toBeInstanceOf(LearnerAuthorizationError);
          allowCatalog = false;
          await expect(list()).rejects.toBeInstanceOf(
            CatalogAuthorizationError,
          );
          allowLearner = false;
          await expect(list()).rejects.toBeInstanceOf(
            LearnerAuthorizationError,
          );
        }),
      );
    } finally {
      await db.close?.();
    }
  });

  it('uses fresh membership facts in a borrowed transaction and the next page', async () => {
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: learnerClasses,
    });
    try {
      const { as, own, service } = await learnerFixture(db);
      const member = await db.get('memberships', {
        tenant_id: own.tenantId,
        user_id: own.actorUserId,
      });
      expect(member).toBeTruthy();
      await as(own, () =>
        withPageReadScope(async () => {
          await expect(service.getLearner(own)).resolves.toMatchObject({
            id: own.learnerId,
          });
          // Simulate revocation after the page has already read the membership.
          await db.update(
            'memberships',
            { id: member?.id },
            { status: 'suspended' },
          );
          await expect(
            service.withExecutor(db, (transaction) =>
              transaction.getLearner(own),
            ),
          ).rejects.toBeInstanceOf(LearnerAuthorizationError);
        }),
      );
      await expect(
        as(own, () => withPageReadScope(() => service.getLearner(own))),
      ).rejects.toBeInstanceOf(LearnerAuthorizationError);
    } finally {
      await db.close?.();
    }
  });

  for (const [name, assertion] of Object.entries({
    authorization: assertLearnerAuthorization,
    setupStatus: assertLearnerSetupStatus,
    history: assertProgressHistory,
    rollback: assertLearnerRollback,
    models: assertLearnerModels,
    assertHostileLearnerLinks,
    queuedRollback: assertQueuedRollbackAndClosure,
    transactionDrain: assertTransactionDrain,
    inflightRollback: assertInflightRollback,
    catalogRequestWhitelist: assertCatalogRequestWhitelist,
  })) {
    it(name, async () => {
      const db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: learnerClasses,
      });
      try {
        await assertion(await learnerFixture(db));
      } finally {
        await db.close?.();
      }
    });
  }
});
