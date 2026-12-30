import type { PrivateAssetByteDriver } from '@happyvertical/smrt-assets';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SubmissionService } from '../submission-service.js';
import { learnerFixture } from './learner-workflows.js';
import { submissionClasses } from './submission-workflows.js';

beforeAll(() => enableTenancy());
afterAll(() => disableTenancy());

describe('transaction-affine private submission bytes', () => {
  for (const fail of [false, true]) {
    it(
      fail
        ? 'rolls back bytes and metadata together after a failed write'
        : 'captures and replays Uint8Array pages through exact scoped executors',
      async () => {
        const db = await getTestDatabase({
          type: 'sqlite',
          url: ':memory:',
          classes: submissionClasses,
        });
        try {
          await db.query(
            'CREATE TABLE test_private_bytes (id TEXT PRIMARY KEY, bytes TEXT NOT NULL)',
          );
          const fixture = await learnerFixture(db);
          let writes = 0;
          const driver: PrivateAssetByteDriver = {
            maxAssetBytes: 3,
            async read(executor, key) {
              const row = await executor.get('test_private_bytes', { id: key });
              return row ? new Uint8Array(JSON.parse(String(row.bytes))) : null;
            },
            async write(executor, key, data) {
              writes++;
              await executor.insert('test_private_bytes', {
                id: key,
                bytes: JSON.stringify([...data]),
              });
              if (fail) throw new Error('Simulated storage exhaustion');
            },
            async remove() {
              throw new Error(
                'Transactional bytes must not use external compensation',
              );
            },
          };
          const service = new SubmissionService(
            db,
            ({ own }) => own,
            () => true,
            {
              storage: { type: 'private-bytes', driver },
            },
          );
          const request = {
            ...fixture.own,
            enrollmentId: String(fixture.enrollment.id),
            lessonId: String(fixture.lesson.id),
            requestKey: 'private-byte-capture',
            pages: [
              {
                name: 'page.png',
                mimeType: 'image/png' as const,
                data: new Uint8Array([0, 128, 255]),
              },
            ],
          };
          await expect(
            fixture.as(fixture.own, () =>
              service.captureSubmission({
                ...request,
                tenantId: 'unrelated-family',
              }),
            ),
          ).rejects.toThrow();
          expect(writes).toBe(0);
          // A later oversized page must fail before the first driver write.
          await expect(
            fixture.as(fixture.own, () =>
              service.captureSubmission({
                ...request,
                pages: [
                  ...request.pages,
                  { ...request.pages[0], data: new Uint8Array(4) },
                ],
              }),
            ),
          ).rejects.toThrow('Page exceeds the private storage limit');
          expect(writes).toBe(0);
          const capture = () =>
            fixture.as(fixture.own, () => service.captureSubmission(request));
          if (fail) {
            await expect(capture()).rejects.toThrow(
              'Simulated storage exhaustion',
            );
            expect(await db.list('test_private_bytes', {})).toHaveLength(0);
            expect(await db.list('assets', {})).toHaveLength(0);
          } else {
            const result = await capture();
            expect((await capture()).id).toBe(result.id);
            expect(writes).toBe(1);
            const retained = await db.list('test_private_bytes', {});
            expect(retained).toHaveLength(1);
            expect(JSON.parse(String(retained[0].bytes))).toEqual([
              0, 128, 255,
            ]);
            expect(result.pages).toHaveLength(1);
          }
        } finally {
          await db.close?.();
        }
      },
    );
  }
});
