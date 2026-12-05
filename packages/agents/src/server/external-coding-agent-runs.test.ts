import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import {
  ensureSystemTables,
  getAiRun,
  summarizeExternalAgentUsage,
  withAiRunTransaction,
} from '@happyvertical/smrt-core';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EXTERNAL_CODING_AGENT_ACTIVITY_MAX_BYTES,
  EXTERNAL_CODING_AGENT_RUN_TYPE,
  ExternalCodingAgentRuns,
  type ExternalCodingAgentRunsOptions,
} from './external-coding-agent-runs.js';

const pgUrl = process.env.SMRT_TEST_POSTGRES_URL;
const engines = [
  'sqlite',
  'duckdb',
  ...(pgUrl ? ['postgres' as const] : []),
] as const;

describe.each(engines)('ExternalCodingAgentRuns (%s)', (engine) => {
  let db: DatabaseInterface;
  let directory: string;
  let url: string;
  let tenantId: string;
  const connections: DatabaseInterface[] = [];

  async function connect() {
    // The native DuckDB adapter shares one handle per database file. PostgreSQL
    // and SQLite can arbitrate these callbacks across independent connections.
    if (engine === 'duckdb' && connections[0]) return connections[0];
    const connection = await getDatabase({
      type: engine,
      url,
      dbid: randomUUID(),
    } as Parameters<typeof getDatabase>[0]);
    connections.push(connection);
    return connection;
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'smrt-external-run-'));
    url =
      engine === 'postgres'
        ? (pgUrl as string)
        : join(directory, `runs.${engine}`);
    tenantId = randomUUID();
    db = await connect();
    await ensureSystemTables(db, engine);
  });

  afterEach(async () => {
    for (const connection of new Set(connections.splice(0)))
      await connection.close?.();
    await rm(directory, { recursive: true, force: true });
  });

  function client(
    actorId = 'supervisor',
    options: Partial<ExternalCodingAgentRunsOptions> = {},
  ) {
    return new ExternalCodingAgentRuns({
      db,
      tenantId,
      actorId,
      usageTracking: true,
      authorize: ({ subjectRef }) => subjectRef === 'project/task',
      ...options,
    });
  }

  async function sessionAndAttempt() {
    const supervisor = client();
    const runner = client('runner');
    const { sessionId } = await supervisor.openSession({
      supervisorId: 'supervisor',
      subjectRef: 'project/task',
    });
    const attempt = await supervisor.startAttempt({
      sessionId,
      runnerId: 'runner',
      replacesAttemptId: null,
    });
    return { supervisor, runner, attempt, sessionId };
  }

  it('opens typed durable sessions and attempts with distinct parents and scopes', async () => {
    const { supervisor, attempt, sessionId } = await sessionAndAttempt();
    const child = await supervisor.openSession({
      supervisorId: 'supervisor',
      parentSessionId: sessionId,
      subjectRef: 'project/task',
    });
    const childAttempt = await supervisor.startAttempt({
      sessionId: child.sessionId,
      runnerId: 'runner',
      replacesAttemptId: null,
    });
    for (const [id, parentRunId] of [
      [sessionId, null],
      [attempt.attemptId, sessionId],
      [child.sessionId, sessionId],
      [childAttempt.attemptId, child.sessionId],
    ] as const) {
      await expect(getAiRun(db, id, { tenantId })).resolves.toMatchObject({
        type: EXTERNAL_CODING_AGENT_RUN_TYPE,
        durable: true,
        parentRunId,
      });
    }
    for (const unauthorized of [
      client('supervisor', { tenantId: 'other-tenant' }),
      client('supervisor', {
        authorize: ({ action }) => action !== 'open-child-session',
      }),
    ]) {
      await expect(
        unauthorized.openSession({
          supervisorId: 'supervisor',
          parentSessionId: sessionId,
          subjectRef: 'project/task',
        }),
      ).rejects.toMatchObject({ reason: 'unavailable' });
    }
    await expect(supervisor.closeSession(sessionId, 0)).rejects.toMatchObject({
      reason: 'pending',
    });
  });

  it.each([
    'completed',
    'failed',
  ] as const)('stores one durable %s report under concurrent duplicate callbacks', async (outcome) => {
    const { runner, attempt, sessionId } = await sessionAndAttempt();
    const contender = client('runner', { db: await connect() });
    const report = { ...attempt, outcome };
    const receipts = await Promise.all([
      runner.report(report),
      contender.report(report),
    ]);
    expect(receipts[0]).toEqual(receipts[1]);
    await expect(
      runner.report({ ...report, payloadRef: 'conflicting-ref' }),
    ).rejects.toMatchObject({ reason: 'conflict' });
    if (engine === 'duckdb') {
      await connections.pop()?.close?.();
      db = await connect();
    }
    const reconnected = client('supervisor', { db: await connect() });
    await expect(reconnected.readOutcomes(sessionId)).resolves.toEqual([
      receipts[0],
    ]);
    await expect(reconnected.readOutcomes(sessionId)).resolves.toEqual([
      receipts[0],
    ]);
    await expect(reconnected.closeSession(sessionId, 0)).rejects.toMatchObject({
      reason: 'pending',
    });
    await reconnected.closeSession(sessionId, receipts[0].sequence);
    await expect(
      reconnected.readOutcomes(sessionId, { after: receipts[0].sequence }),
    ).resolves.toEqual([]);
    await expect(getAiRun(db, attempt.attemptId)).resolves.toMatchObject({
      status: outcome === 'completed' ? 'done' : 'failed',
    });
  });

  it('answers an exact waiting revision once and recovers its command after reconnect', async () => {
    const { supervisor, runner, attempt, sessionId } =
      await sessionAndAttempt();
    await expect(
      runner.report({ ...attempt, outcome: 'invalid' as 'failed' }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      runner.report({ ...attempt, outcome: 'needs-input' }),
    ).rejects.toBeInstanceOf(TypeError);
    const report = {
      ...attempt,
      outcome: 'needs-input' as const,
      payloadRef: 'question-1',
    };
    const worker = client('runner', { db: await connect() });
    const [pending, duplicate] = await Promise.all([
      runner.report(report),
      worker.report(report),
    ]);
    expect(pending).toEqual(duplicate);
    await expect(supervisor.readOutcomes(sessionId)).resolves.toEqual([
      pending,
    ]);
    const firstAnswer = { ...pending, answerRef: 'decision-1' };
    for (const unauthorized of [
      client('runner'),
      client('supervisor', { tenantId: 'other-tenant' }),
      client('supervisor', {
        authorize: ({ subjectRef }) => subjectRef === 'other-project/task',
      }),
    ]) {
      await expect(unauthorized.answer(firstAnswer)).rejects.toMatchObject({
        reason: 'unavailable',
      });
      await expect(unauthorized.readOutcomes(sessionId)).rejects.toMatchObject({
        reason: 'unavailable',
      });
    }
    const competingSupervisor = client('supervisor', { db: await connect() });
    const results = await Promise.allSettled([
      supervisor.answer(firstAnswer),
      competingSupervisor.answer({ ...firstAnswer, answerRef: 'decision-2' }),
    ]);
    const accepted = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    expect(accepted).toHaveLength(1);
    expect(
      results.find((result) => result.status === 'rejected'),
    ).toMatchObject({ reason: { reason: 'stale' } });
    await expect(worker.readAnswer(accepted[0])).resolves.toEqual(accepted[0]);
    await expect(
      client('unassigned-runner').readAnswer(accepted[0]),
    ).rejects.toMatchObject({ reason: 'unavailable' });

    const next = await worker.report({
      ...accepted[0],
      outcome: 'needs-input',
      payloadRef: 'question-2',
    });
    await expect(supervisor.answer(firstAnswer)).rejects.toMatchObject({
      reason: 'stale',
    });
    await expect(worker.readAnswer(accepted[0])).rejects.toMatchObject({
      reason: 'stale',
    });
    await expect(
      supervisor.readOutcomes(sessionId, { after: pending.sequence }),
    ).resolves.toEqual([next]);
    const newAttempt = {
      sessionId,
      runnerId: 'runner',
      replacesAttemptId: attempt.attemptId,
    };
    const replacements = await Promise.allSettled([
      supervisor.startAttempt(newAttempt),
      competingSupervisor.startAttempt(newAttempt),
    ]);
    expect(
      replacements.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    await expect(
      supervisor.answer({ ...next, answerRef: 'late' }),
    ).rejects.toMatchObject({ reason: 'stale' });
    await expect(worker.report(report)).resolves.toEqual(pending);
    await expect(getAiRun(db, attempt.attemptId)).resolves.toMatchObject({
      status: 'cancelled',
    });
  });

  it('checks the runner claim with the real attempt ID', async () => {
    const { attempt, supervisor, sessionId } = await sessionAndAttempt();
    const expired = client('runner', {
      runnerFence: async (_tx, id) => {
        expect(id).toBe(attempt.attemptId);
        return false;
      },
    });
    await expect(
      expired.report({ ...attempt, outcome: 'failed' }),
    ).rejects.toMatchObject({ code: 'AI_RUN_CLAIM_LOST' });
    await expect(supervisor.readOutcomes(sessionId)).resolves.toEqual([]);
  });

  it.skipIf(engine !== 'sqlite')(
    'rolls back the status and checkpoint on either side of the supervisor exchange',
    async () => {
      const { supervisor, runner, attempt, sessionId } =
        await sessionAndAttempt();
      await db.query(`CREATE TRIGGER reject_run_event BEFORE INSERT ON _smrt_ai_run_events
      WHEN NEW.name = 'external-coding-agent.outcome'
      BEGIN SELECT RAISE(ABORT, 'forced publication failure'); END`);
      const report = {
        ...attempt,
        outcome: 'needs-input' as const,
        payloadRef: 'question',
      };
      await expect(runner.report(report)).rejects.toThrow(
        'forced publication failure',
      );
      await expect(getAiRun(db, attempt.attemptId)).resolves.toMatchObject({
        status: 'running',
      });
      await expect(supervisor.readOutcomes(sessionId)).resolves.toEqual([]);
      await db.query('DROP TRIGGER reject_run_event');
      const pending = await runner.report(report);
      expect(pending.revision).toBe(1);

      await db.query(`CREATE TRIGGER reject_answer_event BEFORE INSERT ON _smrt_ai_run_events
      WHEN NEW.name = 'external-coding-agent.answer'
      BEGIN SELECT RAISE(ABORT, 'forced command failure'); END`);
      const answer = { ...pending, answerRef: 'decision' };
      await expect(supervisor.answer(answer)).rejects.toThrow(
        'forced command failure',
      );
      await expect(getAiRun(db, attempt.attemptId)).resolves.toMatchObject({
        status: 'waiting-approval',
      });
      await db.query('DROP TRIGGER reject_answer_event');
      const command = await supervisor.answer(answer);
      expect(command.revision).toBe(2);
      await expect(runner.readAnswer(command)).resolves.toEqual(command);
    },
  );

  it.skipIf(engine === 'postgres')(
    'never delivers a report before its transaction commits',
    async () => {
      const { supervisor, attempt, sessionId } = await sessionAndAttempt();
      let markWritten!: () => void;
      const written = new Promise<void>((resolve) => {
        markWritten = resolve;
      });
      let allowRollback!: () => void;
      const rollback = new Promise<void>((resolve) => {
        allowRollback = resolve;
      });
      const write = withAiRunTransaction(db, async (tx) => {
        await client('runner', { db: tx.db }).report({
          ...attempt,
          outcome: 'completed',
        });
        markWritten();
        await rollback;
        throw new TypeError('forced transaction rollback');
      }).catch((error: unknown) => error);

      await Promise.race([
        written,
        write.then((error) => {
          throw error;
        }),
      ]);
      const delivery = supervisor.readOutcomes(sessionId);
      try {
        const waiting = Symbol('waiting for the writer');
        await expect(
          Promise.race([delivery, setTimeout(100, waiting)]),
        ).resolves.toBe(waiting);
      } finally {
        allowRollback();
        await write;
      }
      await expect(write).resolves.toMatchObject({
        message: 'forced transaction rollback',
      });
      await expect(delivery).resolves.toEqual([]);
    },
  );

  it('attributes exclusive usage to each attempt run, including late usage, without duplicate charges', async () => {
    const { supervisor, runner, attempt, sessionId } =
      await sessionAndAttempt();
    const child = await supervisor.openSession({
      supervisorId: 'supervisor',
      parentSessionId: sessionId,
      subjectRef: 'project/task',
      usageScope: {
        workspaceId: tenantId,
        projectId: 'project',
        taskId: 'task',
        role: 'runner',
      },
    });
    const childAttempt = await supervisor.startAttempt({
      sessionId: child.sessionId,
      runnerId: 'runner',
      replacesAttemptId: null,
    });
    await runner.report({ ...attempt, outcome: 'completed' });
    const report = {
      version: 1,
      provider: 'fixture',
      model: 'fixture',
      provenance: {
        harness: 'fixture',
        source: 'fixture-counters',
        eventId: 'root-0',
      },
      observedAt: '2026-10-26T00:00:00Z',
      sequence: 0,
      epoch: 0,
      basis: 'delta',
      baseline: 'zero',
      scope: 'exclusive',
      inputIncludesCache: true,
      outputIncludesReasoning: true,
      counters: { totalTokens: 7 },
    } as const;
    const first = await runner.recordUsage(attempt, report);
    await expect(runner.recordUsage(attempt, report)).resolves.toEqual(first);
    await expect(
      runner.recordUsage(attempt, {
        ...report,
        scope: 'inclusive' as 'exclusive',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      runner.recordUsage(childAttempt, {
        ...report,
        provenance: { ...report.provenance, eventId: 'child-0' },
        counters: { totalTokens: 11 },
      }),
    ).resolves.toMatchObject({ runId: childAttempt.attemptId });
    await expect(
      client('other-runner').recordUsage(attempt, report),
    ).rejects.toMatchObject({ reason: 'unavailable' });
    const { rows } = await db.query(
      'SELECT run_id, total_tokens FROM _smrt_ai_usage WHERE tenant_id = $1 ORDER BY total_tokens',
      tenantId,
    );
    expect(rows.map((row) => [row.run_id, Number(row.total_tokens)])).toEqual([
      [attempt.attemptId, 7],
      [childAttempt.attemptId, 11],
    ]);
    for (const [projectId, expected] of [
      [null, attempt.attemptId],
      ['project', childAttempt.attemptId],
    ] as const) {
      const summaries = await summarizeExternalAgentUsage(db, {
        tenantId,
        workspaceId: tenantId,
        projectId,
      });
      expect(summaries.map((summary) => summary.binding.sessionId)).toEqual([
        expected,
      ]);
    }
  });

  it('reads activity and outcomes after a cursor without gaps or duplicates', async () => {
    const { supervisor, runner, attempt, sessionId } =
      await sessionAndAttempt();
    const append = (eventId: string) =>
      runner.appendActivity({ ...attempt, eventId, type: 'action' });
    await Promise.all(['a', 'b', 'c', 'd'].map(append));
    const first = await supervisor.readActivity(sessionId, { limit: 3 });
    expect(first.entries).toHaveLength(3);
    expect(first.hasMore).toBe(true);
    // A runner retrying after a lost acknowledgement adds nothing.
    await append('a');
    await runner.report({ ...attempt, outcome: 'completed' });
    // A reconnecting reader is a new client holding only the cursor.
    const rest = await client('viewer').readActivity(sessionId, {
      after: first.cursor,
    });
    const all = [...first.entries, ...rest.entries];
    expect(all.map((entry) => entry.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(all.map((entry) => entry.id)).size).toBe(5);
    expect(rest).toMatchObject({ hasMore: false, cursor: 5 });
    expect(rest.entries.at(-1)).toMatchObject({
      type: 'outcome',
      status: 'completed',
      attemptId: attempt.attemptId,
    });
    expect(rest.attempt?.state).toBe('ended');
    await expect(
      supervisor.readActivity(sessionId, { after: 6 }),
    ).rejects.toMatchObject({ reason: 'stale' });
    // A replay still answers after the attempt ended; new activity does not.
    await expect(append('a')).resolves.toMatchObject({ type: 'action' });
    await expect(append('e')).rejects.toMatchObject({ reason: 'stale' });
  });

  it('accepts activity only from the active runner and refuses conflicting replays', async () => {
    const { supervisor, runner, attempt, sessionId } =
      await sessionAndAttempt();
    const input = {
      ...attempt,
      eventId: 'tests',
      type: 'check' as const,
      status: 'passed' as const,
      payloadRef: 'evidence/1',
    };
    const stored = await runner.appendActivity(input);
    await expect(runner.appendActivity(input)).resolves.toEqual(stored);
    for (const change of [
      { status: 'failed' as const },
      { payloadRef: 'evidence/2' },
    ]) {
      await expect(
        runner.appendActivity({ ...input, ...change }),
      ).rejects.toMatchObject({ reason: 'conflict' });
    }
    for (const other of [
      client('intruder'),
      supervisor,
      client('runner', { tenantId: 'other-tenant' }),
      client('runner', {
        authorize: ({ action }) => action !== 'append-activity',
      }),
    ]) {
      await expect(
        other.appendActivity({ ...input, eventId: 'other' }),
      ).rejects.toMatchObject({ reason: 'unavailable' });
    }
    await expect(
      runner.appendActivity({ ...input, eventId: 'x', status: undefined }),
    ).rejects.toThrow(TypeError);
    await supervisor.startAttempt({
      sessionId,
      runnerId: 'runner',
      replacesAttemptId: attempt.attemptId,
    });
    await expect(
      runner.appendActivity({ ...input, eventId: 'late' }),
    ).rejects.toMatchObject({ reason: 'stale' });
    await expect(runner.heartbeat(attempt)).rejects.toMatchObject({
      reason: 'stale',
    });
    expect((await supervisor.readActivity(sessionId)).entries).toHaveLength(1);
  });

  it('redacts and caps activity before storage', async () => {
    const { attempt, sessionId } = await sessionAndAttempt();
    const secret = `ghp_${'a1B2'.repeat(9)}`;
    const runner = client('runner', {
      redactActivity: (payload) => ({
        ...(payload as object),
        internal: '[host]',
      }),
    });
    await runner.appendActivity({
      ...attempt,
      eventId: 'small',
      type: 'observation',
      payload: { summary: `token ${secret}`, internal: 'private-host-name' },
    });
    const large = await runner.appendActivity({
      ...attempt,
      eventId: 'large',
      type: 'observation',
      payload: { summary: 'word '.repeat(5000) },
    });
    expect(large.truncated).toBe(true);
    const rows = await db.query(
      'SELECT payload FROM _smrt_ai_run_events WHERE run_id = $1 ORDER BY seq',
      sessionId,
    );
    const stored = (rows.rows as { payload: string }[]).map((row) =>
      String(row.payload),
    );
    expect(stored[0]).toContain('[host]');
    expect(stored[0]).not.toContain(secret);
    expect(stored[0]).not.toContain('private-host-name');
    expect(Buffer.byteLength(stored[1] as string)).toBeLessThanOrEqual(
      EXTERNAL_CODING_AGENT_ACTIVITY_MAX_BYTES,
    );
    for (const leak of [{ eventId: secret }, { payloadRef: secret }]) {
      await expect(
        runner.appendActivity({
          ...attempt,
          eventId: 'ref',
          type: 'action',
          ...leak,
        }),
      ).rejects.toThrow('must not contain a secret');
    }
  });

  it('tells running, stale, disconnected and waiting attempts apart', async () => {
    const { attempt, sessionId } = await sessionAndAttempt();
    let offset = 0;
    const options = { now: () => new Date(Date.now() + offset) };
    const runner = client('runner', options);
    const reader = client('supervisor', options);
    const state = async () => (await reader.readActivity(sessionId)).attempt;
    expect(await state()).toMatchObject({
      state: 'running',
      lastHeartbeatAt: null,
      lastProgressAt: null,
    });
    offset = 2 * 60_000;
    expect((await state())?.state).toBe('disconnected');
    await runner.heartbeat(attempt);
    expect((await state())?.state).toBe('running');
    // Heartbeats keep it connected but are not progress.
    offset = 10 * 60_000;
    await runner.heartbeat(attempt);
    await runner.heartbeat(attempt);
    expect(await state()).toMatchObject({
      state: 'stale',
      lastProgressAt: null,
    });
    const page = await reader.readActivity(sessionId);
    expect(page).toMatchObject({ entries: [], cursor: 0 });
    await runner.appendActivity({ ...attempt, eventId: 'p', type: 'action' });
    expect((await state())?.state).toBe('running');
    await runner.report({
      ...attempt,
      outcome: 'needs-input',
      payloadRef: 'question',
    });
    offset = 60 * 60_000;
    expect((await state())?.state).toBe('waiting');
    await runner.heartbeat(attempt);
    await reader.answer({ ...attempt, revision: 1, answerRef: 'answer' });
    offset = 0;
    expect((await state())?.state).toBe('running');
    const beats = await db.query(
      "SELECT id FROM _smrt_ai_run_events WHERE run_id = $1 AND name = 'smrt.heartbeat'",
      attempt.attemptId,
    );
    expect(beats.rows).toHaveLength(1);
  });

  it('streams only to authorized subscribers and resumes from a cursor', async () => {
    const { supervisor, runner, attempt, sessionId } =
      await sessionAndAttempt();
    await runner.appendActivity({ ...attempt, eventId: '1', type: 'action' });
    for (const denied of [
      client('viewer', { tenantId: 'other-tenant' }),
      client('viewer', { authorize: () => false }),
    ]) {
      await expect(
        denied.streamActivity(sessionId).next(),
      ).rejects.toMatchObject({ reason: 'unavailable' });
    }
    let allowed = true;
    const stream = client('viewer', {
      authorize: () => allowed,
    }).streamActivity(sessionId, { pollIntervalMs: 50, limit: 1 });
    expect((await stream.next()).value?.entries).toHaveLength(1);
    await runner.appendActivity({ ...attempt, eventId: '2', type: 'action' });
    const second = (await stream.next()).value;
    expect(second?.entries.map((entry) => entry.sequence)).toEqual([2]);
    allowed = false;
    await runner.appendActivity({ ...attempt, eventId: '3', type: 'action' });
    await expect(stream.next()).rejects.toMatchObject({
      reason: 'unavailable',
    });

    const abort = new AbortController();
    const idle = supervisor.streamActivity(sessionId, {
      after: 3,
      signal: abort.signal,
      pollIntervalMs: 60_000,
    });
    await idle.next();
    const waiting = idle.next();
    await setTimeout(20);
    abort.abort();
    await expect(waiting).resolves.toMatchObject({ done: true });

    await runner.report({ ...attempt, outcome: 'completed' });
    await supervisor.closeSession(sessionId, 4);
    const resumed: number[] = [];
    for await (const page of supervisor.streamActivity(sessionId, {
      after: 2,
      limit: 1,
    })) {
      resumed.push(...page.entries.map((entry) => entry.sequence));
    }
    expect(resumed).toEqual([3, 4]);
  });
});
