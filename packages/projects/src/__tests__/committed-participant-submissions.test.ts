import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  TenantIsolationError,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  captureCommittedParticipantSubmissionHead,
  InvalidParticipantSubmissionCheckpointError,
  type ParticipantSubmissionScope,
  readCommittedParticipantSubmissions,
} from '../services/committed-participant-submissions.js';
import { ParticipantDevelopmentRequestService } from '../services/participant-development-request-service.js';

const postgresUrl = process.env.SMRT_TEST_POSTGRES_URL;
const pglite = process.env.SMRT_TEST_PGLITE === '1';
const classes = [
  '@happyvertical/smrt-projects:ProjectIntegration',
  '@happyvertical/smrt-projects:DevelopmentRequest',
  '@happyvertical/smrt-projects:DevelopmentRequestHistory',
  '@happyvertical/smrt-projects:DevelopmentRequestWorkLink',
];

it('fails closed on engines that cannot expose committed snapshots', async () => {
  const query = vi.fn();
  await expect(
    captureCommittedParticipantSubmissionHead(
      { engine: 'sqlite', query },
      { tenantId: randomUUID(), projectId: 'project-test' },
    ),
  ).rejects.toThrow('require PostgreSQL snapshots');
  expect(query).not.toHaveBeenCalled();
});

describe.runIf(Boolean(postgresUrl) || pglite)(
  'committed participant submission reader',
  () => {
    let reader: DatabaseInterface;
    const tenants = new Set<string>();
    const requesterId = randomUUID();

    function scope(): ParticipantSubmissionScope {
      const tenantId = randomUUID();
      tenants.add(tenantId);
      return { tenantId, projectId: `test-project:${randomUUID()}` };
    }

    function submission(
      db: DatabaseInterface,
      { tenantId, projectId }: ParticipantSubmissionScope,
      type: 'bug' | 'feature' | 'task' = 'feature',
    ) {
      const input = {
        tenantId,
        projectId,
        requesterId,
        requestKey: randomUUID(),
        type,
        description: 'A description that cannot appear in feed metadata',
        title: 'An existing participant title',
      };
      return {
        input,
        submit: () =>
          withTenant({ tenantId }, async () => {
            const service = await ParticipantDevelopmentRequestService.create({
              db,
            });
            return service.submit(input);
          }),
      };
    }

    beforeAll(async () => {
      reader = await getTestDatabase(
        postgresUrl
          ? { type: 'postgres', url: postgresUrl, classes }
          : { type: 'pglite', classes },
      );
      enableTenancy({ mode: 'required' });
    });

    afterAll(async () => {
      disableTenancy();
      if (!reader) return;
      try {
        for (const tenantId of tenants) {
          await reader.query(
            'DELETE FROM development_request_histories WHERE tenant_id = ?',
            tenantId,
          );
          await reader.query(
            'DELETE FROM development_requests WHERE tenant_id = ?',
            tenantId,
          );
        }
      } finally {
        await reader.close?.();
      }
    });

    it('does not replay historical rows and emits only scoped initial submission metadata', async () => {
      const project = scope();
      const selection = { ...project, types: ['feature'] as const };
      await submission(reader, project).submit();
      const head = await captureCommittedParticipantSubmissionHead(
        reader,
        selection,
      );
      const selected = submission(reader, project);
      const request = await selected.submit();
      expect((await selected.submit()).id).toBe(request.id);
      await submission(reader, project, 'bug').submit();
      await submission(reader, scope()).submit();
      await submission(reader, {
        ...project,
        projectId: 'wrong-project',
      }).submit();

      const read = (checkpoint = head) =>
        readCommittedParticipantSubmissions(reader, {
          scope: selection,
          checkpoint,
          limit: 10,
        });
      const page = await read();
      expect(page.rows).toEqual([
        {
          id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          tenantId: project.tenantId,
          projectId: project.projectId,
          requestId: request.id,
          occurredAt: expect.stringMatching(
            /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/,
          ),
          checkpoint: page.checkpoint,
        },
      ]);
      expect((await read()).rows[0].id).toBe(page.rows[0].id);

      await withTenant({ tenantId: project.tenantId }, async () => {
        const service = await ParticipantDevelopmentRequestService.create({
          db: reader,
        });
        const identity = { ...selected.input, requestId: String(request.id) };
        await service.update({ ...identity, title: 'Edited title' });
        await service.withdraw(identity);
      });
      expect((await read(page.checkpoint)).rows).toEqual([]);
    });

    it('skips history on an unchanged snapshot and refuses foreign tenant and invalid horizons', async () => {
      const project = scope();
      let captured = await captureCommittedParticipantSubmissionHead(
        reader,
        project,
      );
      const query = vi.fn(reader.query.bind(reader));
      const observed = { engine: reader.engine, query };
      const read = (checkpoint = captured) =>
        readCommittedParticipantSubmissions(observed, {
          scope: project,
          checkpoint,
          limit: 1,
        });

      // The snapshot is the whole server's, so a commit by another package's
      // suite can land between the two reads (#6353). Any quiet moment will do.
      await vi.waitFor(
        async () => {
          captured = await captureCommittedParticipantSubmissionHead(
            reader,
            project,
          );
          query.mockClear();
          expect(await read()).toEqual({
            rows: [],
            checkpoint: captured,
            hasMore: false,
          });
        },
        { timeout: 15_000 },
      );
      expect(query).toHaveBeenCalledOnce();
      expect(query.mock.calls[0][0]).toContain('pg_current_snapshot()');
      await expect(
        withTenant({ tenantId: randomUUID() }, () => read()),
      ).rejects.toBeInstanceOf(TenantIsolationError);
      await expect(
        read({ ...captured, completed: 'invalid' }),
      ).rejects.toBeInstanceOf(InvalidParticipantSubmissionCheckpointError);
      await expect(
        read({ ...captured, completed: '9000000000:9000000000:' }),
      ).rejects.toBeInstanceOf(InvalidParticipantSubmissionCheckpointError);
      await expect(
        read({
          ...captured,
          position: {
            snap: captured.completed,
            t: '2026-02-31T00:00:00.000000Z',
            id: randomUUID(),
          },
        }),
      ).rejects.toBeInstanceOf(InvalidParticipantSubmissionCheckpointError);

      const advanced = {
        engine: reader.engine,
        query: vi.fn(async () => ({
          rows: [
            {
              snapshot: '9000000000:9000000000:',
              observed_at: captured.time,
              has_assigned_xid: false,
            },
          ],
        })),
      } as unknown as Pick<DatabaseInterface, 'engine' | 'query'>;
      await expect(
        readCommittedParticipantSubmissions(advanced, {
          scope: project,
          checkpoint: captured,
          limit: 1,
        }),
      ).rejects.toBeInstanceOf(InvalidParticipantSubmissionCheckpointError);
      expect(advanced.query).toHaveBeenCalledOnce();
    });

    it('allows an unassigned transaction and refuses it after the writer receives an XID', async () => {
      if (!reader.transaction) throw new Error('Transactions unavailable.');
      const project = scope();
      const capture = (db: DatabaseInterface) =>
        captureCommittedParticipantSubmissionHead(db, project);
      const checkpoint = await capture(reader);
      const observe = (db: DatabaseInterface) =>
        readCommittedParticipantSubmissions(db, {
          scope: project,
          checkpoint,
          limit: 1,
        });
      const requestId = await reader.transaction(async (tx) => {
        // Accepted. Not compared with the checkpoint: another package's commit
        // on the same server may have advanced the snapshot since (#6353).
        await expect(capture(tx)).resolves.toMatchObject({
          completed: expect.any(String),
        });
        await expect(observe(tx)).resolves.toMatchObject({ rows: [] });
        const request = await submission(tx, project).submit();
        await expect(capture(tx)).rejects.toThrow('read-only executor');
        await expect(observe(tx)).rejects.toThrow('read-only executor');
        return request.id;
      });
      expect((await observe(reader)).rows.map((row) => row.requestId)).toEqual([
        requestId,
      ]);
    });

    it.runIf(Boolean(postgresUrl))(
      'refuses a writer executor after another connection advances the snapshot',
      async () => {
        if (!postgresUrl)
          throw new Error('The native PostgreSQL test URL is required.');
        const writer = await getDatabase({
          type: 'postgres',
          url: postgresUrl,
          dbid: randomUUID(),
        });
        try {
          await getTestDatabase({ db: writer, classes });
          if (!writer.transaction) throw new Error('Transactions unavailable.');
          const project = scope();
          const checkpoint = await captureCommittedParticipantSubmissionHead(
            reader,
            project,
          );
          const observe = (db: DatabaseInterface) =>
            readCommittedParticipantSubmissions(db, {
              scope: project,
              checkpoint,
              limit: 1,
            });
          const rollback = new Error('rollback writer fixture');
          await expect(
            writer.transaction(async (tx) => {
              await submission(tx, project).submit();
              // A later committed XID puts the still-open writer's XID below xmax.
              await submission(reader, scope()).submit();
              expect((await observe(reader)).rows).toEqual([]);
              await expect(observe(tx)).rejects.toThrow('read-only executor');
              await expect(
                captureCommittedParticipantSubmissionHead(tx, project),
              ).rejects.toThrow('read-only executor');
              throw rollback;
            }),
          ).rejects.toBe(rollback);
          expect((await observe(reader)).rows).toEqual([]);
        } finally {
          await writer.close?.();
        }
      },
    );

    it.runIf(Boolean(postgresUrl))(
      'resumes equal-time pages after disconnect and delivers an older late commit once',
      async () => {
        if (!postgresUrl)
          throw new Error('The native PostgreSQL test URL is required.');
        const writer = await getDatabase({
          type: 'postgres',
          url: postgresUrl,
          dbid: randomUUID(),
        });
        const project = scope();
        const inserted = Promise.withResolvers<string>();
        const finish = Promise.withResolvers<void>();
        await getTestDatabase({ db: writer, classes });
        if (!writer.transaction || !reader.transaction)
          throw new Error('Transactions unavailable.');
        const late = writer
          .transaction(async (tx) => {
            const request = await submission(tx, project).submit();
            inserted.resolve(String(request.id));
            await finish.promise;
          })
          .catch((error) => {
            inserted.reject(error);
            throw error;
          });

        try {
          const lateId = await inserted.promise;
          const checkpoint = await captureCommittedParticipantSubmissionHead(
            reader,
            project,
          );
          const newIds = await reader.transaction(async (tx) => {
            const ids: string[] = [];
            for (let index = 0; index < 3; index += 1) {
              ids.push(String((await submission(tx, project).submit()).id));
            }
            return ids;
          });
          await expect(
            reader.transaction(async (tx) => {
              await submission(tx, project).submit();
              throw new Error('rolled back fixture');
            }),
          ).rejects.toThrow('rolled back fixture');
          const read = (db: DatabaseInterface, position = checkpoint) =>
            readCommittedParticipantSubmissions(db, {
              scope: project,
              checkpoint: position,
              limit: 1,
            });
          const first = await read(reader);
          expect(first.hasMore).toBe(true);
          finish.resolve();
          await late;
          const latest = await submission(reader, project).submit();

          const second = await read(writer, first.rows[0].checkpoint);
          expect(second.hasMore).toBe(true);
          const third = await read(writer, second.rows[0].checkpoint);
          expect(third.hasMore).toBe(false);
          const firstWindow = [first, second, third].map(({ rows }) => rows[0]);
          expect(
            new Set(firstWindow.map(({ requestId }) => requestId)),
          ).toEqual(new Set(newIds));
          expect(
            new Set(firstWindow.map(({ occurredAt }) => occurredAt)).size,
          ).toBe(1);
          const historyIds = firstWindow.map(({ id }) => id);
          expect(historyIds).toEqual([...historyIds].sort());

          const fourth = await read(writer, third.checkpoint);
          expect(fourth.rows.map(({ requestId }) => requestId)).toEqual([
            lateId,
          ]);
          expect(fourth.rows[0].occurredAt < firstWindow[0].occurredAt).toBe(
            true,
          );
          const fifth = await read(writer, fourth.checkpoint);
          expect(fifth.rows.map(({ requestId }) => requestId)).toEqual([
            latest.id,
          ]);
          expect((await read(writer, fifth.checkpoint)).rows).toEqual([]);
        } finally {
          finish.resolve();
          try {
            await late;
          } finally {
            await writer.close?.();
          }
        }
      },
    );
  },
);
