// Owner questions: the assistant raises a decision, only the owner's own
// session resolves it. The matrix below drives every actor through the real
// host surfaces (MCP, assistant catalog, owner session) and reads the
// database back after each refusal.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectQuestionsService } from '@happyvertical/smrt-projects/questions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  actorRoot,
  createCookbookQuestions,
  ownerAuthorizer,
  raiserActorId,
  toolAuthorizer,
  WAITING_TOOLS,
} from '../host/questions.js';
import {
  type Actor,
  type AttentionHarness,
  createAttentionHarness,
  ORIGIN,
  OTHER_TOKEN,
  OWNER_TOKEN,
  OWNER_TOKEN_2,
} from './support/cookbookAttentionHarness.js';

// The Attention page's own server module, against this file's host.
const page = vi.hoisted(() => ({ host: undefined as unknown }));
vi.mock('#lib/server/smrt.js', () => ({
  get host() {
    return page.host;
  },
}));

let h: AttentionHarness;
beforeEach(async () => {
  h = await createAttentionHarness();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await h.dispose();
});

const RAISE = {
  prompt: 'Which supplier should the reorder go to?',
  waiting: {
    brief: 'Two suppliers quote the same flour.\nOne is cheaper but slower.',
    recommendation: 'Use the cheaper supplier; the delay does not matter.',
    urgency: 'high',
    link: '/m/customers',
    spend: {
      amountMinor: 12_000,
      currency: 'CAD',
      recurring: false,
      unblocks: 'The Friday bake',
    },
  },
  options: [
    { id: 'cheap', label: 'Cheaper supplier', recommended: true },
    { id: 'fast', label: 'Faster supplier' },
  ],
} as const;

async function call(name: string, args: unknown, token = OWNER_TOKEN) {
  const r = await h.mcp('tools/call', { name, arguments: args }, token);
  return {
    ...r,
    result: r.body?.result?.structuredContent as
      | Record<string, any>
      | undefined,
    error: r.body?.error as { code: number; message: string } | undefined,
  };
}
const raise = async (args: unknown = RAISE, token = OWNER_TOKEN) => {
  const r = await call('waiting_raise', args, token);
  expect(r.error, r.raw).toBeUndefined();
  return r.result!;
};

const ui = (actor: Actor = 'owner', origin = ORIGIN) =>
  h.event('/attention', { method: 'POST', actor, origin });
const list = (actor: Actor = 'owner', status: any = 'all') =>
  h.through(ui(actor), (e) => h.host.waiting.list(e, { status }));
const answer = (
  id: string,
  revision: number,
  extra: Record<string, unknown> = { selectedOptionId: 'cheap' },
  actor: Actor = 'owner',
  origin = ORIGIN,
) =>
  h.through(ui(actor, origin), (e) =>
    h.host.waiting.answer(e, {
      questionId: id,
      expectedRevision: revision,
      ...extra,
    } as never),
  );
const dismiss = (
  id: string,
  revision: number,
  actor: Actor = 'owner',
  origin = ORIGIN,
) =>
  h.through(ui(actor, origin), (e) =>
    h.host.waiting.dismiss(e, { questionId: id, expectedRevision: revision }),
  );
const reopen = (
  id: string,
  revision: number,
  actor: Actor = 'owner',
  origin = ORIGIN,
) =>
  h.through(ui(actor, origin), (e) =>
    h.host.waiting.reopen(e, { questionId: id, expectedRevision: revision }),
  );

async function row(id: string) {
  const { rows } = await h.db.query(
    'SELECT q.status AS status, q.revision AS revision, q.answer AS answer, q.selected_option_id AS selectedOptionId, q.owner_type AS ownerType, q.owner_id AS ownerId, w.raised_by_type AS raisedByType, w.raised_by_id AS raisedById FROM project_questions q LEFT JOIN project_waiting_items w ON w.question_id = q.id WHERE q.id = ?',
    id,
  );
  return rows[0] as Record<string, any> | undefined;
}
async function events(id: string) {
  const { rows } = await h.db.query(
    'SELECT action FROM project_governance_events WHERE meta_id = ? ORDER BY revision, created_at',
    id,
  );
  return rows.map((r) => String(r.action));
}
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? 'throw',
  );

describe('raising: what the assistant can do', () => {
  it('lists exactly raise, list and read, and nothing that resolves', async () => {
    const tools = (await h.mcp('tools/list')).body.result.tools.map(
      (t: { name: string }) => t.name,
    ) as string[];
    expect(
      tools.filter((n) => /wait|question|decision/i.test(n)).sort(),
    ).toEqual(['waiting_list', 'waiting_raise', 'waiting_read']);
    expect(
      tools.filter((n) =>
        /answer|dismiss|reopen|assign|supersede|retry/i.test(n),
      ),
    ).toEqual([]);
    expect(WAITING_TOOLS.map((t) => t.name)).toEqual([
      'waiting_raise',
      'waiting_list',
      'waiting_read',
    ]);
    // A member's own token never gets them (the listing refuses it outright).
    expect(await h.mcp('tools/list', undefined, OTHER_TOKEN)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
  });

  it('raises for the owner: an agent raiser, the human owner as owner, id/revision/status back', async () => {
    const out = await raise();
    expect(Object.keys(out).sort()).toEqual([
      'id',
      'replay',
      'revision',
      'status',
      'urgency',
    ]);
    expect(await row(out.id)).toMatchObject({
      status: 'open',
      revision: 1,
      ownerType: 'user',
      ownerId: h.people.owner.id,
      raisedByType: 'agent',
      raisedById: 'client:unnamed#id-ownertokenfixture123',
    });
    expect(await events(out.id)).toEqual(['created']);
  });

  it('forces the owner: a caller-named owner is refused, never stored', async () => {
    const hostile = await call('waiting_raise', {
      ...RAISE,
      owner: { type: 'agent', id: 'client:unnamed' },
      visibility: 'client',
      askedBy: { type: 'user', id: h.people.owner.id },
    });
    // Fields the host decides are not accepted at all, and nothing is stored.
    expect(hostile.result).toMatchObject({ error: { code: 'invalid' } });
    const { rows } = await h.db.query(
      'SELECT COUNT(*) AS n FROM project_questions',
    );
    expect(Number((rows[0] as { n: unknown }).n)).toBe(0);
    // Without them the stored owner is the human owner and the raiser an agent.
    const clean = await raise();
    expect(await row(clean.id)).toMatchObject({
      ownerType: 'user',
      ownerId: h.people.owner.id,
      raisedByType: 'agent',
    });
    // Direct to the service the tools use: the authorizer itself refuses an agent owner.
    const authorize = toolAuthorizer(async () => true);
    const ask = (owner: unknown) =>
      authorize({
        tenantId: h.tenantId,
        actor: { type: 'agent', id: 'assistant:thread-1' },
        action: 'ask',
        owner,
        visibility: 'internal',
      } as never);
    expect(await ask({ type: 'agent', id: 'assistant:thread-1' })).toBe(false);
    expect(await ask(null)).toBe(false);
    expect(await ask({ type: 'user', id: h.people.owner.id })).toBe(true); // positive control
    // And a non-owner user is not accepted as the owner.
    expect(
      await toolAuthorizer(async () => false)({
        tenantId: h.tenantId,
        actor: { type: 'agent', id: 'assistant:thread-1' },
        action: 'ask',
        owner: { type: 'user', id: h.people.other.id },
      } as never),
    ).toBe(false);
  });

  it('a raise by a member is refused', async () => {
    expect(await call('waiting_raise', RAISE, OTHER_TOKEN)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(
      (
        await h.db
          .query('SELECT id FROM project_questions')
          .catch(() => ({ rows: [] }))
      ).rows,
    ).toHaveLength(0);
  });

  it('rejects a script link and an invalid urgency', async () => {
    for (const waiting of [
      { ...RAISE.waiting, link: 'javascript:alert(1)' },
      { ...RAISE.waiting, urgency: 'whenever' },
    ]) {
      const r = await call('waiting_raise', { ...RAISE, waiting });
      expect(r.error ?? r.result, r.raw).toBeTruthy();
    }
    expect((await list()).items).toHaveLength(0);
  });
});

describe('actor × action matrix with state readback', () => {
  it('keeps a question whose link names no record', async () => {
    const { id } = await raise({
      ...RAISE,
      target: { type: 'owner', id: 'owner' },
    } as never);
    expect((await list()).items.map((item) => item.id)).toContain(id);
  });

  it('owner UI: list, answer, dismiss and reopen work and are recorded', async () => {
    const a = await raise();
    const b = await raise({ ...RAISE, prompt: 'Second?' });
    const read = await list();
    expect(read.items.map((i) => i.id).sort()).toEqual([a.id, b.id].sort());
    expect(read.items[0].waiting).toMatchObject({ urgency: 'high' });

    const answered = await answer(a.id, 1);
    expect(answered.question).toMatchObject({
      status: 'answered',
      selectedOptionId: 'cheap',
      answer: 'Cheaper supplier',
    });
    expect(await row(a.id)).toMatchObject({
      status: 'answered',
      selectedOptionId: 'cheap',
    });
    expect(await events(a.id)).toContain('answered');

    const dismissed = await dismiss(b.id, 1);
    expect(dismissed.status).toBe('dismissed');
    expect(await row(b.id)).toMatchObject({ status: 'dismissed' });

    const again = await reopen(b.id, Number((await row(b.id))!.revision));
    expect(again.status).toBe('open');
    expect(await row(b.id)).toMatchObject({ status: 'open' });
  });

  it('free text is a valid answer; "other" needs words', async () => {
    const a = await raise();
    const r = await answer(a.id, 1, { answer: 'Ask both for a quote' });
    expect(r.question).toMatchObject({
      status: 'answered',
      answer: 'Ask both for a quote',
    });
  });

  const owners: [string, () => Promise<unknown>][] = [];
  for (const actor of ['other', 'anonymous'] as const)
    for (const action of ['list', 'answer', 'dismiss', 'reopen'] as const)
      owners.push([
        `${actor} × ${action}`,
        async () => {
          const a = await raise();
          const before = await row(a.id);
          const eventsBefore = await events(a.id);
          const outcome =
            action === 'list'
              ? await code(list(actor))
              : action === 'answer'
                ? await code(answer(a.id, 1, undefined, actor))
                : action === 'dismiss'
                  ? await code(dismiss(a.id, 1, actor))
                  : await code(reopen(a.id, 1, actor));
          expect(outcome).toBe('forbidden');
          expect(await row(a.id)).toEqual(before);
          expect(await events(a.id)).toEqual(eventsBefore);
        },
      ]);
  for (const [name, run] of owners)
    it(`refuses ${name} and changes nothing`, run);

  for (const action of ['answer', 'dismiss', 'reopen'] as const)
    it(`cross-origin owner session × ${action}: refused, nothing changes`, async () => {
      const a = await raise();
      const before = await row(a.id);
      const evil = 'http://evil.example';
      const run = (origin: string) =>
        action === 'answer'
          ? answer(a.id, 1, undefined, 'owner', origin)
          : action === 'dismiss'
            ? dismiss(a.id, 1, 'owner', origin)
            : reopen(a.id, 1, 'owner', origin);
      expect(await code(run(evil))).toBe('forbidden');
      expect(await code(run(''))).toBe('forbidden'); // a missing Origin is refused too
      expect(await row(a.id)).toEqual(before);
      // Positive control: the same call from this origin goes through (reopen needs a decided item).
      if (action === 'reopen') {
        await dismiss(a.id, 1);
        expect(await code(reopen(a.id, 2))).toBe('ok');
      } else expect(await code(run(ORIGIN))).toBe('ok');
    });

  it('owner MCP token × answer/dismiss/reopen: no such tool, nothing changes', async () => {
    const a = await raise();
    const before = await row(a.id);
    for (const name of [
      'waiting_answer',
      'waiting_dismiss',
      'waiting_reopen',
      'waiting_assign',
      'project_questions_answer',
      'project_questions_dismiss',
      'project_questions_reopen',
      'project_questions_assign',
      'project_questions_ask',
    ]) {
      const r = await call(name, {
        questionId: a.id,
        id: a.id,
        expectedRevision: 1,
        answer: 'x',
      });
      expect(r.error?.message, name).toMatch(/Unknown MCP tool/);
    }
    expect(await row(a.id)).toEqual(before);
    expect(await events(a.id)).toEqual(['created']);
  });

  it('the tool side authorizer allows raise/list/read and denies everything else, for any agent', async () => {
    const authorize = toolAuthorizer(async () => true);
    for (const id of [
      'assistant:thread-1',
      'assistant:thread-1/some task',
      'client:Claude Desktop#tok-1',
    ]) {
      const base = { tenantId: h.tenantId, actor: { type: 'agent', id } };
      const decided = async (action: string, question?: unknown) =>
        authorize({ ...base, action, question } as never);
      for (const action of [
        'answer',
        'dismiss',
        'reopen',
        'assign',
        'supersede',
        'retry-effect',
        'history',
      ])
        expect(
          await decided(action, { id: 'q', askedBy: { type: 'agent', id } }),
          `${id} ${action}`,
        ).toBe(false);
      expect(await decided('list')).toEqual({ visibility: ['internal'] });
      expect(await decided('read', { askedBy: { type: 'agent', id } })).toBe(
        true,
      );
      // Someone else's question is not readable.
      expect(
        await decided('read', {
          askedBy: { type: 'agent', id: 'client:other#tok-2' },
        }),
      ).toBe(false);
    }
    // The owner's own identity as a "tool" actor, or a system actor, never passes.
    for (const actor of [
      { type: 'user', id: h.people.owner.id },
      { type: 'system', id: 'assistant' },
    ])
      for (const action of ['ask', 'list', 'read', 'answer'])
        expect(
          await authorize({ tenantId: h.tenantId, actor, action } as never),
        ).toBe(false);
    // The owner side is the mirror image: no ask, no assign, no agents.
    const owner = ownerAuthorizer(async () => true);
    const o = {
      tenantId: h.tenantId,
      actor: { type: 'user', id: h.people.owner.id },
    };
    for (const action of ['ask', 'assign', 'supersede', 'retry-effect'])
      expect(await owner({ ...o, action } as never), action).toBe(false);
    for (const action of [
      'list',
      'read',
      'answer',
      'dismiss',
      'reopen',
      'history',
    ])
      expect(await owner({ ...o, action } as never), action).toBe(true);
    expect(
      await owner({
        ...o,
        actor: { type: 'agent', id: 'assistant:thread-1' },
        action: 'answer',
      } as never),
    ).toBe(false);
    expect(
      await ownerAuthorizer(async () => false)({
        ...o,
        action: 'answer',
      } as never),
    ).toBe(false);
  });

  it('an agent that raised an item cannot answer it through the owner service', async () => {
    const a = await raise();
    const service = await ProjectQuestionsService.create(
      { db: h.db },
      { authorize: toolAuthorizer(async () => true) },
    );
    const actor = {
      type: 'agent' as const,
      id: 'client:unnamed#id-ownertokenfixture123',
    };
    await expect(
      service.answer(
        { tenantId: h.tenantId, actor },
        { questionId: a.id, expectedRevision: 1, selectedOptionId: 'cheap' },
      ),
    ).rejects.toThrow();
    await expect(
      service.dismiss(
        { tenantId: h.tenantId, actor },
        { questionId: a.id, expectedRevision: 1, note: 'x' },
      ),
    ).rejects.toThrow();
    expect((await row(a.id))!.status).toBe('open');
  });
});

describe('revision, replay and single use', () => {
  it('a stale revision is a conflict and nothing changes; the current one works', async () => {
    const a = await raise();
    expect(await code(answer(a.id, 7))).toBe('conflict');
    expect(await code(answer(a.id, 0))).toMatch(/conflict|invalid/);
    expect(await row(a.id)).toMatchObject({ status: 'open', revision: 1 });
    expect(await code(answer(a.id, 1))).toBe('ok');
  });

  it('answering twice is single use: a different request at the old revision conflicts', async () => {
    const a = await raise();
    await answer(a.id, 1, { selectedOptionId: 'cheap', requestKey: 'k1' });
    const after = await row(a.id);
    expect(
      await code(
        answer(a.id, 1, { selectedOptionId: 'fast', requestKey: 'k2' }),
      ),
    ).toBe('conflict');
    expect(await row(a.id)).toEqual(after);
    expect(after!.selectedOptionId).toBe('cheap');
  });

  it('a replayed request (same key) returns replay with no second event', async () => {
    const a = await raise();
    const first = await answer(a.id, 1, {
      selectedOptionId: 'cheap',
      requestKey: 'same',
    });
    const eventsAfterFirst = await events(a.id);
    const second = await answer(a.id, 1, {
      selectedOptionId: 'cheap',
      requestKey: 'same',
    });
    expect(first.replay).toBe(false);
    expect(second.replay).toBe(true);
    expect(await events(a.id)).toEqual(eventsAfterFirst);
  });

  it('raising twice with one requestKey is one item', async () => {
    const one = await raise({ ...RAISE, requestKey: 'turn-1' });
    const two = await raise({ ...RAISE, requestKey: 'turn-1' });
    expect(two.id).toBe(one.id);
    expect(two.replay).toBe(true);
    expect((await list()).items).toHaveLength(1);
  });
});

describe('the answer comes back to the raiser, nothing else does', () => {
  it('read: pending is coarse; after the owner answers the raiser reads the decision', async () => {
    const a = await raise();
    const pending = await call('waiting_read', { id: a.id });
    expect(pending.result).toMatchObject({
      id: a.id,
      status: 'open',
      decided: false,
    });
    expect(pending.result).not.toHaveProperty('answer');
    await answer(a.id, 1, { selectedOptionId: 'fast' });
    const decided = await call('waiting_read', { id: a.id });
    expect(decided.result).toMatchObject({
      id: a.id,
      status: 'answered',
      decided: true,
      selectedOptionId: 'fast',
      answer: 'Faster supplier',
    });
    const mine = await call('waiting_list', { status: 'answered' });
    expect(mine.result!.items.map((i: any) => i.id)).toEqual([a.id]);
    // Nothing else happened on the owner's behalf: one create, one answer.
    expect(await events(a.id)).toEqual(['created', 'answered']);
  });

  it('another raiser cannot read it; unknown ids are not found', async () => {
    const a = await raise();
    const questions = createCookbookQuestions({
      database: async () => h.db,
      isOwner: async () => true,
    });
    const principal = { tenantId: h.tenantId, userId: h.people.owner.id };
    const same = {
      surface: 'mcp',
      tokenId: 'id-ownertokenfixture123',
    } as const;
    await expect(
      questions.tools.read(
        principal,
        { surface: 'assistant', threadId: 't-1' },
        a.id,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      questions.tools.read(principal, same, a.id),
    ).resolves.toMatchObject({ id: a.id });
    await expect(
      questions.tools.read(principal, same, 'nope'),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(
      (
        await questions.tools.list(principal, {
          surface: 'assistant',
          threadId: 't-1',
        })
      ).items,
    ).toEqual([]);
  });

  it('actor roots name one conversation or credential; a task label keeps the root', () => {
    expect(raiserActorId({ surface: 'assistant', threadId: 'th-1' })).toBe(
      'assistant:th-1',
    );
    expect(
      raiserActorId({
        surface: 'assistant',
        threadId: 'th-1',
        task: 'Review the import',
      }),
    ).toBe('assistant:th-1/Review the import');
    expect(
      actorRoot(
        raiserActorId({ surface: 'assistant', threadId: 'th-1', task: 'x/y' }),
      ),
    ).toBe('assistant:th-1');
    expect(
      raiserActorId({ surface: 'mcp', client: 'Claude <b>', tokenId: 'tk-9' }),
    ).toBe('client:Claude b#tk-9');
  });

  it('one assistant conversation never sees another conversation’s questions or answers', async () => {
    const questions = createCookbookQuestions({
      database: async () => h.db,
      isOwner: async () => true,
    });
    const principal = { tenantId: h.tenantId, userId: h.people.owner.id };
    const a = { surface: 'assistant', threadId: 'thread-a' } as const;
    const b = { surface: 'assistant', threadId: 'thread-b' } as const;
    const raised = await questions.tools.raise(principal, a, { ...RAISE });
    await answer(raised.id, 1, { selectedOptionId: 'fast' });
    // Thread A reads its own answer.
    await expect(
      questions.tools.read(principal, a, raised.id),
    ).resolves.toMatchObject({ decided: true, selectedOptionId: 'fast' });
    expect(
      (await questions.tools.list(principal, a, { status: 'all' })).items,
    ).toHaveLength(1);
    // Thread B sees neither the item nor its answer.
    expect(
      (await questions.tools.list(principal, b, { status: 'all' })).items,
    ).toEqual([]);
    const read = await questions.tools.read(principal, b, raised.id).then(
      (value) => ({ value }),
      (error: { code?: string }) => ({ code: error.code }),
    );
    expect(read).toEqual({ code: 'forbidden' });
  });

  it('two MCP credentials of the same owner cannot read each other’s items', async () => {
    const first = await raise(RAISE, OWNER_TOKEN);
    const second = await raise(RAISE, OWNER_TOKEN_2);
    await answer(first.id, 1, { selectedOptionId: 'cheap' });
    const own = await call('waiting_read', { id: first.id }, OWNER_TOKEN);
    expect(own.result).toMatchObject({
      decided: true,
      selectedOptionId: 'cheap',
    });
    const other = await call('waiting_read', { id: first.id }, OWNER_TOKEN_2);
    expect(other.result).toEqual({
      error: { code: 'forbidden', message: 'This is not allowed.' },
    });
    expect(other.raw).not.toContain('cheap');
    expect(other.raw).not.toContain('Cheaper supplier');
    const listed = await call('waiting_list', { status: 'all' }, OWNER_TOKEN_2);
    expect(listed.result!.items.map((i: any) => i.id)).toEqual([second.id]);
    const back = await call('waiting_list', { status: 'all' }, OWNER_TOKEN);
    expect(back.result!.items.map((i: any) => i.id)).toEqual([first.id]);
  });

  it('a caller with no thread or token id can raise but never list or read', async () => {
    const questions = createCookbookQuestions({
      database: async () => h.db,
      isOwner: async () => true,
    });
    const principal = { tenantId: h.tenantId, userId: h.people.owner.id };
    for (const raiser of [
      { surface: 'assistant' },
      { surface: 'mcp', client: 'Claude' },
    ] as const) {
      const raised = await questions.tools.raise(principal, raiser, {
        ...RAISE,
        requestKey: `unscoped-${raiser.surface}`,
      });
      await answer(raised.id, 1, { selectedOptionId: 'fast' });
      await expect(
        questions.tools.read(principal, raiser, raised.id),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        questions.tools.list(principal, raiser),
      ).rejects.toMatchObject({ code: 'forbidden' });
    }
    // The authorizer itself refuses a read or list for an unscoped root.
    const authorize = toolAuthorizer(async () => true);
    for (const id of ['assistant:*', 'client:x#*'])
      for (const action of ['list', 'read'])
        expect(
          await authorize({
            tenantId: h.tenantId,
            actor: { type: 'agent', id },
            action,
            question: { askedBy: { type: 'agent', id } },
          } as never),
        ).toBe(false);
  });
});

describe('raise input, caps and paging', () => {
  const principal = () => ({
    tenantId: h.tenantId,
    userId: h.people.owner.id,
  });
  const questions = () =>
    createCookbookQuestions({
      database: async () => h.db,
      isOwner: async () => true,
    });
  const thread = (id: string) =>
    ({ surface: 'assistant', threadId: id }) as const;

  it('validates raise input against the published schema, whatever the caller', async () => {
    const q = questions();
    const bad: unknown[] = [
      { ...RAISE, owner: { type: 'agent', id: 'x' } },
      { ...RAISE, prompt: 7 },
      { ...RAISE, prompt: 'x'.repeat(10_001) },
      { ...RAISE, waiting: { ...RAISE.waiting, urgency: 'whenever' } },
      { prompt: 'No waiting details' },
      { ...RAISE, task: 't'.repeat(61) },
    ];
    for (const input of bad)
      await expect(
        q.tools.raise(principal(), thread('t-v'), input as never),
        JSON.stringify(input).slice(0, 80),
      ).rejects.toMatchObject({ code: 'invalid' });
    const { rows } = await h.db.query(
      'SELECT COUNT(*) AS n FROM project_questions',
    );
    expect(Number((rows[0] as { n: unknown }).n)).toBe(0);
    // The same through the MCP surface: a clear invalid result, nothing stored.
    const viaMcp = await call('waiting_raise', {
      ...RAISE,
      owner: { type: 'agent', id: 'x' },
    });
    expect(viaMcp.result).toMatchObject({ error: { code: 'invalid' } });
  });

  it('does not limit open items per conversation; a retry stays a replay', async () => {
    const q = questions();
    const a = thread('t-many');
    const raised: string[] = [];
    for (let i = 0; i < 30; i++)
      raised.push(
        (await q.tools.raise(principal(), a, { ...RAISE, requestKey: `k${i}` }))
          .id,
      );
    await expect(
      q.tools.raise(principal(), a, { ...RAISE, requestKey: 'k0' }),
    ).resolves.toMatchObject({ id: raised[0], replay: true });
    expect(
      (await q.tools.list(principal(), a, { status: 'pending' })).total,
    ).toBe(30);
  }, 120_000);

  it('history is the latest decided first, dismissed included, past one page', async () => {
    const q = questions();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++)
      ids.push(
        (
          await q.tools.raise(principal(), thread('t-history'), {
            ...RAISE,
            requestKey: `h${i}`,
          })
        ).id,
      );
    // Decided in the reverse of the order raised, one of them dismissed.
    await answer(ids[3]!, 1);
    await new Promise((done) => setTimeout(done, 1100));
    await dismiss(ids[2]!, 1);
    await new Promise((done) => setTimeout(done, 1100));
    await answer(ids[1]!, 1);
    const read = (limit: number) =>
      h.through(ui(), (e) => h.host.waiting.history(e, { limit }));
    const all = await read(50);
    expect(all.items.map((item) => item.id)).toEqual([ids[1], ids[2], ids[3]]);
    const latest = await read(1);
    expect(latest.items.map((item) => item.id)).toEqual([ids[1]]);
    expect(latest.total).toBe(3);
  });

  it("a caller's own list is filtered in the query, past 200 items from other roots", async () => {
    const q = questions();
    // 9 other conversations x 25 = 225 higher-urgency items ahead of ours.
    for (let c = 0; c < 9; c++)
      for (let i = 0; i < 25; i++)
        await q.tools.raise(principal(), thread(`t-other-${c}`), {
          ...RAISE,
          requestKey: `o${c}-${i}`,
        });
    const mine = thread('t-mine-list');
    const own = [];
    for (let i = 0; i < 3; i++)
      own.push(
        await q.tools.raise(principal(), mine, {
          ...RAISE,
          requestKey: `m${i}`,
          waiting: { ...RAISE.waiting, urgency: 'low' },
        }),
      );
    const listed = await q.tools.list(principal(), mine, { status: 'pending' });
    expect(listed.total).toBe(3);
    expect(listed.items.map((i) => i.id).sort()).toEqual(
      own.map((i) => i.id).sort(),
    );
    // A sibling task label under the same root counts; a prefix lookalike does not.
    await q.tools.raise(principal(), thread('t-mine-list2'), {
      ...RAISE,
      requestKey: 'lookalike',
    });
    expect(
      (await q.tools.list(principal(), mine, { status: 'all' })).total,
    ).toBe(3);
  }, 120_000);

  it('pending items are never pushed out by resolved ones', async () => {
    const q = questions();
    const a = thread('t-page');
    const old = await q.tools.raise(principal(), a, {
      ...RAISE,
      requestKey: 'old',
      waiting: { ...RAISE.waiting, urgency: 'low' },
    });
    for (let i = 0; i < 3; i++) {
      const done = await q.tools.raise(principal(), a, {
        ...RAISE,
        requestKey: `done-${i}`,
      });
      await answer(done.id, 1, { selectedOptionId: 'cheap' });
    }
    const all = await list('owner', 'all');
    expect(all.items).toHaveLength(4);
    // One page of the mixed list is not enough to see the waiting item...
    const mixed = await h.through(ui(), (e) =>
      h.host.waiting.list(e, { status: 'all', limit: 1 }),
    );
    expect(mixed.items.map((i) => i.id)).not.toContain(old.id);
    // ...which is why the page reads pending on its own.
    const pending = await h.through(ui(), (e) =>
      h.host.waiting.list(e, { status: 'pending', limit: 1 }),
    );
    expect(pending.items.map((i) => i.id)).toEqual([old.id]);
    const page = readFileSync(
      join(
        import.meta.dirname,
        '../cookbook-template/src/routes/attention/+page.server.ts',
      ),
      'utf8',
    );
    expect(page).not.toMatch(/status:\s*'all'/);
    expect(page).toMatch(/status:\s*'pending'/);
  });
});

describe('leakage: the assistant never reads the question back', () => {
  const Canary = [
    'CANARY-PROMPT-91c2',
    'CANARY-BRIEF-5f8a',
    'CANARY-RECO-77d1',
    'CANARY-SPEND-3be9',
    'CANARY-OPTION-a042',
  ];
  it('no raise, list, read, attention summary or tool list shows the text, recommendation or spend', async () => {
    const out: string[] = [];
    const a = await raise({
      prompt: `Ship it? ${Canary[0]}`,
      waiting: {
        brief: `${Canary[1]}\nsecond line`,
        recommendation: Canary[2],
        spend: {
          amountMinor: 424242,
          currency: 'CAD',
          recurring: true,
          unblocks: Canary[3],
        },
      },
      options: [{ id: 'a', label: Canary[4] }],
    });
    out.push(JSON.stringify(a));
    for (const [name, args] of [
      ['waiting_list', {}],
      ['waiting_list', { status: 'all' }],
      ['waiting_read', { id: a.id }],
      ['attention_summary', {}],
    ] as const)
      out.push((await call(name, args)).raw);
    out.push((await h.mcp('tools/list')).raw);
    // The owner's own answer (not a canary) is the one thing that flows back.
    const joined = out.join('\n');
    for (const canary of Canary) expect(joined).not.toContain(canary);
    expect(joined).not.toContain('424242');
    // Positive control: the owner's UI read does carry them.
    const ownerView = JSON.stringify(await list());
    for (const canary of Canary) expect(ownerView).toContain(canary);
    // And the attention snapshot an assistant could read is counts only.
    expect((await call('attention_summary', {})).result).toEqual({
      count: 1,
      kinds: [{ kind: 'question', count: 1 }],
      unavailable: false,
    });
  });
});

describe('attention', () => {
  const read = () =>
    h.through(h.event('/attention'), (e) => h.host.attention.list(e));
  const state = () => h.through(h.event('/'), (e) => h.host.attention.state(e));

  it('lists a waiting item once, links to its row and counts it in the badge', async () => {
    expect(await state()).toMatchObject({ ok: true, count: 0 });
    const a = await raise();
    const items = (await read()).items.filter(
      (i) => i.data.kind === 'question',
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      href: `/attention#question-${a.id}`,
      data: { kind: 'question', questionId: a.id },
    });
    expect(await state()).toMatchObject({
      ok: true,
      count: 1,
      unavailable: [],
    });
    // Each href resolves to a route that exists.
    const routes = readdirSync(
      join(import.meta.dirname, '../cookbook-template/src/routes'),
    );
    expect(routes).toContain('attention');
    await answer(a.id, 1);
    expect(await state()).toMatchObject({ count: 0 });
    expect((await read()).items).toEqual([]);
  });

  it('the page lists each open question once, with history apart', async () => {
    const open = await raise();
    const done = await raise({ ...RAISE, requestKey: 'done' });
    await answer(done.id, 1);
    page.host = h.host;
    const { load } = await import(
      '../cookbook-template/src/routes/attention/+page.server.js'
    );
    const data = (await h.through(h.event('/attention'), (e) =>
      load(
        Object.assign(e, {
          url: new URL('/attention', ORIGIN),
          depends() {},
        }) as never,
      ),
    )) as Record<string, any>;
    expect(data.items.map((i: any) => i.data.question?.id)).toEqual([open.id]);
    expect(data.items[0].data.kind).toBe('question');
    expect(data.openTotal).toBe(1);
    expect(data.history.map((i: any) => i.id)).toEqual([done.id]);
    expect(data.historyTotal).toBe(1);
    expect(data.unavailable).toEqual([]);
  });

  it('a question owned by someone else is not listed', async () => {
    await raise();
    const other = await h
      .through(h.event('/attention', { actor: 'other' }), (e) =>
        h.host.attention.list(e),
      )
      .catch((e) => e.code);
    expect(other).toBe('forbidden');
  });

  it('a source that cannot be read is "unavailable", never an empty list', async () => {
    await raise();
    vi.spyOn(ProjectQuestionsService.prototype, 'list').mockRejectedValue(
      new Error('disk gone'),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await read();
    expect(failed.unavailable).toContain('questions');
    expect(failed.items.filter((i) => i.data.kind === 'question')).toEqual([]);
    expect(await state()).toMatchObject({
      ok: true,
      unavailable: ['questions'],
    });
    vi.restoreAllMocks();
    expect((await read()).unavailable).toEqual([]); // positive control
  });
});

describe('invariants: nothing but the owner session can resolve', () => {
  const root = join(import.meta.dirname, '..');
  const files = (dir: string, out: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.svelte-kit')
        continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) files(path, out);
      else if (/\.(ts|svelte)$/.test(entry.name)) out.push(path);
    }
    return out;
  };
  const Resolvers =
    /\b(?:owner|waiting)\s*\.\s*(?:answer|dismiss|reopen|assign|supersede|retryEffect)\s*\(|\[\s*['"](?:answer|dismiss|reopen|assign|supersede|retryEffect)['"]\s*\]|project_questions_|createProjectQuestionSurface|\.mcpTools\s*\(|ProjectQuestionsService\s*\.\s*create/;
  const sources = [
    ...files(join(root, 'host')),
    ...files(join(root, 'cookbook-template/src')),
  ].map((file) => ({
    file: file.slice(root.length + 1),
    text: readFileSync(file, 'utf8'),
  }));
  /** The only files that may name a resolving call. */
  const Allowed = new Set([
    'host/questions.ts', // defines both services
    'host/server.ts', // the owner-session `waiting` block
    'cookbook-template/src/routes/attention/+page.server.ts', // the owner's form actions
  ]);

  it('only the owner-session files name a resolving call', () => {
    const named = sources
      .filter((s) => Resolvers.test(s.text))
      .map((s) => s.file)
      .sort();
    expect(named).toEqual([...Allowed].sort()); // allowlist, with positive control: all three do
  });

  it('the scan sees a resolver in a tool file (negative control)', () => {
    expect(Resolvers.test('questions.owner.answer(principal, input)')).toBe(
      true,
    );
    expect(Resolvers.test('host.waiting.dismiss(event, input)')).toBe(true);
    expect(Resolvers.test("service['answer'](x)")).toBe(true);
    expect(Resolvers.test('project_questions_answer')).toBe(true);
    expect(Resolvers.test('questions.tools.raise(a, b, c)')).toBe(false);
  });

  it('server.ts reaches the owner side only inside host.waiting, and never from a tool or the assistant route', () => {
    const server = sources.find((s) => s.file === 'host/server.ts')!.text;
    const uses = [...server.matchAll(/questions\.owner\.(\w+)\(/g)].map(
      (m) => m[1],
    );
    expect(uses.sort()).toEqual([
      'answer',
      'dismiss',
      'history',
      'list',
      'reopen',
    ]);
    const block = server.slice(
      server.indexOf('    waiting: {'),
      server.indexOf('    attention: {'),
    );
    for (const method of ['list', 'history', 'answer', 'dismiss', 'reopen'])
      expect(block).toContain(`questions.owner.${method}(`);
    // Every mention outside that block is the tool side or the attention source.
    const outside = server.replace(block, '');
    expect(outside).not.toMatch(/questions\.owner\./);
    expect(outside).not.toMatch(/waiting\.(?:answer|dismiss|reopen)/);
    // Tools are built from the three-entry list, and each call goes through runWaitingTool.
    expect(server).toMatch(/for \(const spec of WAITING_TOOLS\)/);
    expect(server).not.toMatch(/WAITING_TOOLS\.(?:push|concat)/);
  });

  it('the owner methods demand the session principal and a same-origin request', () => {
    const server = sources.find((s) => s.file === 'host/server.ts')!.text;
    for (const method of ['answer', 'dismiss', 'reopen'])
      expect(server).toMatch(
        new RegExp(
          `${method}\\(\\s*event: RequestEvent,[\\s\\S]{0,200}ownerSession\\(event, true\\)`,
        ),
      );
    expect(server).toMatch(/headers\.get\('origin'\) !== event\.url\.origin/);
    // The principal is the session's: ownerSession never reads a bearer token.
    const helper = server.slice(
      server.indexOf('const ownerSession'),
      // Document intake's own (stricter) helper follows; it is pinned in
      // cookbookIntake.test.ts.
      server.indexOf("The owner's browser session for document intake"),
    );
    expect(helper.length).toBeGreaterThan(100);
    expect(helper).not.toMatch(/authorization|bearer/i);
  });

  it('the stock project-question operations are never registered as REST, MCP or a hosted model', () => {
    const all = sources.map((s) => s.text).join('\n');
    expect(all).not.toMatch(
      /surface\.rest|questions\/operations|PROJECT_QUESTION_OPERATIONS\.map/,
    );
    // Only the schema pieces of `ask` are borrowed; the tool list stays the three above.
    expect(sources.find((s) => s.file === 'host/questions.ts')!.text).toContain(
      "operation.name === 'ask'",
    );
  });
});
