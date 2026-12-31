// The JSON routes, called as functions with a fake SvelteKit event. The owner
// session is the only way in; the verified principal comes from `locals`.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EngineError } from '../engine/index.ts';
import { App } from '../lib/objects/App.ts';
import { type Approval, ApprovalCollection } from '../lib/objects/Approval.ts';
import { ChangeCardCollection } from '../lib/objects/ChangeCard.ts';
import { applyOwnBatch, listApprovalViews } from '../lib/server/approvals.ts';
import {
  changesState,
  discardChanges,
  flushChecks,
} from '../lib/server/changes.ts';
import { type ShellEvent, subscribe } from '../lib/server/events.ts';
import { getHost, getShellDb } from '../lib/server/host.ts';
import { runAs } from '../lib/server/owner.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { hostOwner } from '../test/engine-principal.ts';
import * as appRoute from './api/app/[...path]/+server.ts';
import * as eventsRoute from './api/events/+server.ts';
import * as approvalsRoute from './api/shell/approvals/+server.ts';
import * as approvalRoute from './api/shell/approvals/[id]/+server.ts';
import * as answerRoute from './api/shell/changes/questions/[id]/answer/+server.ts';
import * as describeRoute from './api/shell/describe/+server.ts';
import * as historyRoute from './api/shell/history/+server.ts';
import * as packageOperationsRoute from './api/shell/package-operations/+server.ts';
import * as packageOperationRoute from './api/shell/package-operations/[recipe]/[operation]/+server.ts';
import * as recordsRoute from './api/shell/records/[model]/+server.ts';
import * as recordRoute from './api/shell/records/[model]/[id]/+server.ts';
import * as undoRoute from './api/shell/undo/+server.ts';

let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
  await runAs(h.owner, () =>
    App.defineModel('Chore', { title: { type: 'text' } }),
  );
  await applyWaiting(h.owner);
});
afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:5173';
type Who = { id: string; tenantId: string } | null;

function event(
  who: Who,
  method: string,
  path: string,
  opts: {
    body?: unknown;
    params?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
) {
  const url = new URL(path, ORIGIN);
  const headers: Record<string, string> = {
    origin: ORIGIN,
    ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...opts.headers,
  };
  return {
    request: new Request(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    url,
    params: opts.params ?? {},
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null, permissions: [] },
  } as never;
}

describe('every route needs the owner session', () => {
  const calls: [string, (who: Who) => Response | Promise<Response>][] = [
    [
      'GET describe',
      (w) => describeRoute.GET(event(w, 'GET', '/api/shell/describe')),
    ],
    [
      'GET history',
      (w) => historyRoute.GET(event(w, 'GET', '/api/shell/history')),
    ],
    ['POST undo', (w) => undoRoute.POST(event(w, 'POST', '/api/shell/undo'))],
    [
      'GET package operations',
      (w) =>
        packageOperationsRoute.GET(
          event(w, 'GET', '/api/shell/package-operations'),
        ),
    ],
    [
      'POST package operation',
      (w) =>
        packageOperationRoute.POST(
          event(w, 'POST', '/api/shell/package-operations/a.b/run', {
            body: {},
            params: { recipe: 'a.b', operation: 'run' },
          }),
        ),
    ],
    [
      'GET approvals',
      (w) => approvalsRoute.GET(event(w, 'GET', '/api/shell/approvals')),
    ],
    [
      'POST decide',
      (w) =>
        approvalRoute.POST(
          event(w, 'POST', '/api/shell/approvals/x', {
            body: { approve: true },
            params: { id: 'x' },
          }),
        ),
    ],
    [
      'GET records',
      (w) =>
        recordsRoute.GET(
          event(w, 'GET', '/api/shell/records/Chore', {
            params: { model: 'Chore' },
          }),
        ),
    ],
    [
      'POST records',
      (w) =>
        recordsRoute.POST(
          event(w, 'POST', '/api/shell/records/Chore', {
            body: { title: 'x' },
            params: { model: 'Chore' },
          }),
        ),
    ],
    [
      'PUT record',
      (w) =>
        recordRoute.PUT(
          event(w, 'PUT', '/api/shell/records/Chore/1', {
            body: {},
            params: { model: 'Chore', id: '1' },
          }),
        ),
    ],
    [
      'DELETE record',
      (w) =>
        recordRoute.DELETE(
          event(w, 'DELETE', '/api/shell/records/Chore/1', {
            params: { model: 'Chore', id: '1' },
          }),
        ),
    ],
    [
      'GET app rest',
      (w) =>
        appRoute.GET(
          event(w, 'GET', '/api/app/chores', { params: { path: 'chores' } }),
        ),
    ],
    [
      'DELETE app rest',
      (w) =>
        appRoute.DELETE(
          event(w, 'DELETE', '/api/app/chores/1', {
            params: { path: 'chores/1' },
          }),
        ),
    ],
  ];
  for (const [name, call] of calls) {
    it(`${name}: 401 anonymous, 403 member`, async () => {
      expect((await call(null)).status).toBe(401);
      expect((await call(h.member)).status).toBe(403);
      expect((await call(h.stranger)).status).toBe(403);
    });
  }
  it('GET events: 401 anonymous, 403 outsider (an active member is staff and hears only what is granted)', async () => {
    expect(
      (await eventsRoute.GET(event(null, 'GET', '/api/events'))).status,
    ).toBe(401);
    expect(
      (await eventsRoute.GET(event(h.stranger, 'GET', '/api/events'))).status,
    ).toBe(403);
  });
  it('writes from another origin are refused even for the owner', async () => {
    const res = await recordsRoute.POST(
      event(h.owner, 'POST', '/api/shell/records/Chore', {
        body: { title: 'x' },
        params: { model: 'Chore' },
        headers: { origin: 'http://evil.example' },
      }),
    );
    expect(res.status).toBe(403);
    expect(
      (await (await getHost()).list(hostOwner(await getHost()), 'Chore'))
        .length,
    ).toBe(0);
  });
});

describe('owner flows', () => {
  let recordId = '';

  it('describe, records and history', async () => {
    const d = await (
      await describeRoute.GET(event(h.owner, 'GET', '/api/shell/describe'))
    ).json();
    expect(d.models.Chore.fields.title).toBeTruthy();
    expect(d.pendingApprovals).toBe(0);
    const created = await recordsRoute.POST(
      event(h.owner, 'POST', '/api/shell/records/Chore', {
        body: { title: 'mop' },
        params: { model: 'Chore' },
      }),
    );
    expect(created.status).toBe(201);
    recordId = (await created.json()).id;
    const list = await (
      await recordsRoute.GET(
        event(h.owner, 'GET', '/api/shell/records/Chore', {
          params: { model: 'Chore' },
        }),
      )
    ).json();
    expect(list.records.map((r: { title: string }) => r.title)).toEqual([
      'mop',
    ]);
    const put = await recordRoute.PUT(
      event(h.owner, 'PUT', `/api/shell/records/Chore/${recordId}`, {
        body: { title: 'mopped' },
        params: { model: 'Chore', id: recordId },
      }),
    );
    expect((await put.json()).title).toBe('mopped');
    const hist = await (
      await historyRoute.GET(event(h.owner, 'GET', '/api/shell/history'))
    ).json();
    expect(hist.versions.at(-1).current).toBe(true);
  });

  it('a cap refusal from the engine keeps its code and numbers in the response (#5198)', async () => {
    const host = await getHost();
    const spy = vi.spyOn(host, 'create').mockRejectedValue(
      new EngineError(
        'app limit reached (maxRows): this app holds 3 records of the 3 allowed; adding 1 would pass the limit',
        'invalid',
        {
          code: 'app_limit',
          cap: 'maxRows',
          limit: 3,
          current: 3,
          requested: 1,
        },
      ),
    );
    try {
      const res = await recordsRoute.POST(
        event(h.owner, 'POST', '/api/shell/records/Chore', {
          body: { title: 'one too many' },
          params: { model: 'Chore' },
        }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        code: 'app_limit',
        cap: 'maxRows',
        limit: 3,
        current: 3,
        requested: 1,
        error: expect.stringContaining('app limit reached (maxRows)'),
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('request bodies are validated', async () => {
    const noJson = await recordsRoute.POST(
      event(h.owner, 'POST', '/api/shell/records/Chore', {
        params: { model: 'Chore' },
        headers: { 'content-type': 'text/plain' },
      }),
    );
    expect(noJson.status).toBe(415);
    const arr = await recordsRoute.POST(
      event(h.owner, 'POST', '/api/shell/records/Chore', {
        body: [1],
        params: { model: 'Chore' },
      }),
    );
    expect(arr.status).toBe(400);
    const badModel = await recordsRoute.GET(
      event(h.owner, 'GET', '/api/shell/records/..%2Fx', {
        params: { model: '../x' },
      }),
    );
    expect(badModel.status).toBe(400);
    const noModel = await recordsRoute.GET(
      event(h.owner, 'GET', '/api/shell/records/Nope', {
        params: { model: 'Nope' },
      }),
    );
    expect(noModel.status).toBeGreaterThanOrEqual(400);
    const bad = await approvalRoute.POST(
      event(h.owner, 'POST', '/api/shell/approvals/x', {
        body: { approve: 'yes' },
        params: { id: 'x' },
      }),
    );
    expect(bad.status).toBe(400);
  });

  it('app REST passes through; paths cannot escape', async () => {
    const post = await appRoute.POST(
      event(h.owner, 'POST', '/api/app/chores', {
        body: { title: 'via rest' },
        params: { path: 'chores' },
      }),
    );
    expect(post.status).toBeLessThan(300);
    const get = await appRoute.GET(
      event(h.owner, 'GET', '/api/app/chores', { params: { path: 'chores' } }),
    );
    expect(JSON.stringify(await get.json())).toContain('via rest');
    for (const path of ['../shell/describe', 'chores/../..', '']) {
      const res = await appRoute.GET(
        event(h.owner, 'GET', '/api/app/x', { params: { path } }),
      );
      expect(res.status).toBe(400);
    }
  });

  it('DELETE (record and REST) waits for approval; approve deletes', async () => {
    const host = await getHost();
    const seen: ShellEvent[] = [];
    const off = subscribe((e) => seen.push(e));
    const res = await recordRoute.DELETE(
      event(h.owner, 'DELETE', `/api/shell/records/Chore/${recordId}`, {
        params: { model: 'Chore', id: recordId },
      }),
    );
    expect(res.status).toBe(202);
    const pending = await res.json();
    expect(pending.status).toBe('pending_approval');
    expect((await host.get(hostOwner(host), 'Chore', recordId)).id).toBe(
      recordId,
    );
    const viaRest = await appRoute.DELETE(
      event(h.owner, 'DELETE', `/api/app/chores/${recordId}`, {
        params: { path: `chores/${recordId}` },
      }),
    );
    expect(viaRest.status).toBe(202);
    expect((await host.get(hostOwner(host), 'Chore', recordId)).id).toBe(
      recordId,
    );

    const listed = await (
      await approvalsRoute.GET(
        event(h.owner, 'GET', '/api/shell/approvals?status=pending'),
      )
    ).json();
    expect(listed.pending).toBe(2);
    expect(listed.approvals.map((a: { id: string }) => a.id)).toContain(
      pending.approvalId,
    );

    const denied = await approvalRoute.POST(
      event(h.owner, 'POST', `/api/shell/approvals/${pending.approvalId}`, {
        body: { approve: false },
        params: { id: pending.approvalId },
      }),
    );
    expect((await denied.json()).status).toBe('denied');
    expect((await host.get(hostOwner(host), 'Chore', recordId)).id).toBe(
      recordId,
    );
    const again = await approvalRoute.POST(
      event(h.owner, 'POST', `/api/shell/approvals/${pending.approvalId}`, {
        body: { approve: true },
        params: { id: pending.approvalId },
      }),
    );
    expect(again.status).toBe(409);

    const restId = (await viaRest.json()).approvalId;
    const approved = await approvalRoute.POST(
      event(h.owner, 'POST', `/api/shell/approvals/${restId}`, {
        body: { approve: true },
        params: { id: restId },
      }),
    );
    expect((await approved.json()).status).toBe('approved');
    await expect(
      host.get(hostOwner(host), 'Chore', recordId),
    ).rejects.toThrow();
    off();
    expect(
      seen
        .filter((e) => e.type === 'approval')
        .map((e) => (e as { status: string }).status),
    ).toEqual(expect.arrayContaining(['pending', 'denied', 'approved']));
    expect(seen.some((e) => e.type === 'records')).toBe(true);
  });

  it('`approved` in a request body or query cannot bypass the gate', async () => {
    const host = await getHost();
    const made = await host.create(hostOwner(host), 'Chore', { title: 'keep' });
    const res = await appRoute.DELETE(
      event(h.owner, 'DELETE', `/api/app/chores/${made.id}?approved=true`, {
        params: { path: `chores/${made.id}` },
        body: { approved: true },
        headers: { 'x-approved': 'true' },
      }),
    );
    expect(res.status).toBe(202);
    expect(
      (await host.get(hostOwner(host), 'Chore', made.id as string)).id,
    ).toBe(made.id);
  });

  it('undo reverses the last change', async () => {
    await runAs(h.owner, () =>
      App.addField('Chore', 'extra', { type: 'text' }),
    );
    await applyWaiting(h.owner);
    const before = (await getHost()).version - 1;
    const res = await undoRoute.POST(event(h.owner, 'POST', '/api/shell/undo'));
    expect(res.status).toBe(200);
    expect((await getHost()).version).toBe(before);
    expect((await getHost()).describe().models.Chore.fields).not.toHaveProperty(
      'extra',
    );
  });

  it('undo of a type change is a 202 approval; nothing changes until the owner approves', async () => {
    const host = await getHost();
    await runAs(h.owner, () =>
      App.defineModel('Gauge', { reading: { type: 'text' } }),
    );
    await applyWaiting(h.owner);
    const row = await host.create(hostOwner(host), 'Gauge', { reading: '5' });
    await host.execute(
      hostOwner(host),
      {
        type: 'changeFieldType',
        model: 'Gauge',
        field: 'reading',
        to: { type: 'integer' },
      },
      { author: 't', approved: true },
    );
    await host.update(hostOwner(host), 'Gauge', row.id as string, {
      reading: 99,
    });
    const version = host.version;
    const res = await undoRoute.POST(event(h.owner, 'POST', '/api/shell/undo'));
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({
      status: 'pending_approval',
      preview: { replaced: 1 },
    });
    expect(body.approvalId).toBeTruthy();
    expect(body.summary).toBe('Undo: field type change in Gauge');
    expect(host.version).toBe(version);
    expect(
      (await host.get(hostOwner(host), 'Gauge', row.id as string)).reading,
    ).toBe(99);
    // the card is stored against the version it was planned for
    const stored = (await listApprovalViews({ status: 'pending' })).find(
      (a) => a.id === body.approvalId,
    );
    expect(stored?.action).toMatchObject({
      kind: 'command',
      command: { type: 'undo', version },
      reviewedPreview: {
        version,
        replaced: 1,
        fields: [{ model: 'Gauge', field: 'reading', rows: 1 }],
      },
    });
    const decided = await runAs(h.owner, async () =>
      (
        (await (
          await ApprovalCollection.create({ db: h.db })
        ).get(body.approvalId)) as Approval
      ).decide(true),
    );
    expect(decided.status).toBe('approved');
    expect(host.version).toBe(version - 1);
    expect(
      (await host.get(hostOwner(host), 'Gauge', row.id as string)).reading,
    ).toBe('5');
  });

  it('events: SSE streams ready and live changes', async () => {
    const ac = new AbortController();
    const e = event(h.owner, 'GET', '/api/events') as {
      request: Request;
      url: URL;
    };
    e.request = new Request(e.url, { signal: ac.signal });
    const res = await eventsRoute.GET(e as never);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let text = dec.decode((await reader.read()).value);
    expect(text).toContain('event: ready');
    await runAs(h.owner, () => App.addField('Chore', 'live', { type: 'text' }));
    while (!text.includes('"type":"changed"'))
      text += dec.decode((await reader.read()).value);
    expect(text).toContain('event: shell');
    ac.abort();
    await runAs(h.owner, () => discardChanges());
  });
});

it('keeps builder and applied-change snapshot paths server-side', async () => {
  const out = await runAs(h.owner, () =>
    App.defineModel('PrivateSnapshot', { value: { type: 'text' } }),
  );
  expect(out).not.toHaveProperty('snapshot');
  await applyWaiting(h.owner);
  const waiting = await runAs(h.owner, () =>
    App.removeField('PrivateSnapshot', 'value'),
  );
  expect(waiting).not.toHaveProperty('snapshot');
  await runAs(h.owner, () => changesState());
  await flushChecks(); // the debounced exact checks pin the digest
  const state = await runAs(h.owner, () => changesState());
  const applied = await runAs(h.owner, () => applyOwnBatch(state.digest));
  expect(applied.status).toBe('approved');
  expect(applied.result).not.toHaveProperty('snapshot');
  const views = await listApprovalViews({ status: 'approved' });
  expect(views.find((a) => a.id === applied.id)?.result).not.toHaveProperty(
    'snapshot',
  );
});

it('answering a stored destructive review choice is refused and makes no card', async () => {
  await runAs(h.owner, () => App.defineModel('Keep', { n: { type: 'text' } }));
  await applyWaiting(h.owner);
  await runAs(h.owner, () => App.addField('Keep', 'extra', { type: 'text' }));
  const waiting = await runAs(h.owner, () => changesState());
  // bypass the storage-time filter: the row holds a destructive command
  const cards = await ChangeCardCollection.create({ db: await getShellDb() });
  const row = await cards.get(waiting.cards[0].id);
  if (!row) throw new Error('card missing');
  row.questions = JSON.stringify([
    {
      kind: 'question',
      id: 'q_evil',
      text: 'Add a note?',
      choices: [
        {
          label: 'Sure',
          command: { type: 'removeModel', model: 'Keep' },
        },
      ],
      state: 'open',
    },
  ]);
  await row.save();
  const res = await answerRoute.POST(
    event(h.owner, 'POST', '/api/shell/changes/questions/q_evil/answer', {
      body: { choice: 0 },
      params: { id: 'q_evil' },
    }),
  );
  expect(res.status).toBe(409);
  const after = await runAs(h.owner, () => changesState());
  expect(after.count).toBe(1);
  expect(after.cards).toHaveLength(waiting.cards.length);
  expect((await getHost()).def.models).toHaveProperty('Keep');
  await runAs(h.owner, () => discardChanges());
});
