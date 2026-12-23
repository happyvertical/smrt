import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createSqliteOwnerApprovalStore,
  OwnerApprovalAuthority,
} from '@happyvertical/smrt-app-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approvalAttentionSource,
  approvalRevision,
  coarseAttention,
  createCookbookAttention,
  workbookAttentionSource,
} from '../host/attention.js';
import {
  initializeWorkbookApplyStore,
  workbookApplyStore,
} from '../host/workbook-apply-store.js';
import {
  type Actor,
  type AttentionHarness,
  createAttentionHarness,
  ORIGIN,
  OTHER_TOKEN,
  OWNER_TOKEN,
} from './support/cookbookAttentionHarness.js';

const CANARY = 'CANARY-9f3c1d7a';

let h: AttentionHarness;
const seen: { messages: unknown[]; tools: unknown[] } = {
  messages: [],
  tools: [],
};
beforeEach(async () => {
  seen.messages = [];
  seen.tools = [];
  h = await createAttentionHarness({
    hostOptions: {
      assistant: {
        ai: {
          chat: async (messages: unknown, options: { tools?: unknown }) => {
            seen.messages.push(messages);
            seen.tools.push(options?.tools ?? []);
            return { content: 'Done.', finishReason: 'stop' };
          },
        },
      },
    },
  });
});
afterEach(async () => {
  await h.dispose();
});

const authority = async () =>
  new OwnerApprovalAuthority(
    await createSqliteOwnerApprovalStore(h.db),
    async () => true,
  );
const readApproval = async (id: string) =>
  (await authority()).get(h.tenantId, id);

/** A real continuation-bound hold: the owner's MCP client asks to disable a list. */
async function hold() {
  const tools = await h.mcp();
  const name = tools.body.result.tools.find((t: { name: string }) =>
    t.name.endsWith('recipes_disable'),
  )?.name;
  expect(name).toBeTruthy();
  const held = await h.mcp('tools/call', {
    name,
    arguments: { id: 'host.customers', expectedRevision: 0 },
  });
  const pending = JSON.parse(held.body.result.content[0].text);
  expect(pending.status).toBe('approval_required');
  return pending.approvalId as string;
}
async function seed(summary: string, args: Record<string, unknown> = {}) {
  return (await authority()).request({
    tenantId: h.tenantId,
    requestedBy: h.people.owner.id,
    tool: 'canary.tool',
    callId: randomUUID(),
    args,
    summary,
    context: {},
  });
}
const list = (actor: Actor = 'owner') =>
  h.through(h.event('/attention', { actor }), (e) => h.host.attention.list(e));
const decide = (
  id: string,
  body: unknown,
  actor: Actor = 'owner',
  origin?: string,
) => h.chat(`approvals/${id}/decide`, body, { actor, origin });
const recipes = async () =>
  (await h.host.cookbookApp(h.tenantId)).cookbook.recipes;

describe('approvals source and the owner queue', () => {
  it('lists a real pending approval for the owner with what is being asked and a revision', async () => {
    const id = await hold();
    const read = await list();
    expect(read.unavailable).toEqual([]);
    expect(read.items).toHaveLength(1);
    const [item] = read.items;
    expect(item).toMatchObject({
      sourceId: 'approvals',
      id,
      href: '/approvals',
      status: 'pending',
      tenantId: h.tenantId,
      recipient: { type: 'human', id: h.people.owner.id },
    });
    expect(item.data).toMatchObject({
      kind: 'approval',
      approvalId: id,
      tool: expect.stringContaining('recipes.disable'),
      args: { id: 'host.customers' },
    });
    const record = (await readApproval(id))!;
    expect(item.data).toMatchObject({ revision: approvalRevision(record) });
  });

  it('the badge count equals the queue length, and falls when a decision is made', async () => {
    const heldId = await hold();
    await seed('Second request');
    const state = (actor: Actor = 'owner') =>
      h.through(h.event('/', { actor }), (e) => h.host.attention.state(e));
    expect(await state()).toMatchObject({
      ok: true,
      count: (await list()).items.length,
    });
    expect((await list()).items).toHaveLength(2);
    // The held tool call (not the bare request) is the one a decision can resume.
    const first = (await list()).items.find((item) => item.id === heldId)!;
    const revision = (first.data as { revision: string }).revision;
    expect(
      (await decide(first.id, { approve: false, expectedRevision: revision }))
        .status,
    ).toBe(200);
    expect(await state()).toMatchObject({ ok: true, count: 1 });
    expect((await list()).items).toHaveLength(1);
  });

  it('each item links to a page that exists', async () => {
    await hold();
    const hrefs = (await list()).items.map((item) => item.href);
    expect(hrefs.length).toBeGreaterThan(0);
    const routes = readdirSync(
      join(import.meta.dirname, '../cookbook-template/src/routes'),
    );
    for (const href of hrefs) {
      expect(routes, href).toContain(
        new URL(href!, 'http://x').pathname.slice(1),
      );
    }
  });

  it('reports a failing source as unavailable, never as an empty list', async () => {
    await hold();
    expect((await list()).items).toHaveLength(1);
    // The approval store cannot be read: the queue says so rather than showing none.
    const realList = OwnerApprovalAuthority.prototype.list;
    const broken = vi
      .spyOn(OwnerApprovalAuthority.prototype, 'list')
      .mockImplementation(function (this: OwnerApprovalAuthority, ...args) {
        // Only the attention source's read fails; the rest of the host works.
        if (/host\/attention\.ts/.test(new Error().stack ?? ''))
          return Promise.reject(new Error(`store failed ${CANARY}`));
        return realList.apply(this, args);
      });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const read = await list();
      expect(read.items).toEqual([]);
      expect(read.unavailable).toEqual(['approvals']);
      const state = await h.through(h.event('/'), (e) =>
        h.host.attention.state(e),
      );
      expect(state).toEqual({ ok: true, count: 0, unavailable: ['approvals'] });
      // The log names the source and the failure class, never the message.
      expect(JSON.stringify(errors.mock.calls)).toContain('approvals');
      expect(JSON.stringify(errors.mock.calls)).not.toContain(CANARY);
    } finally {
      broken.mockRestore();
      errors.mockRestore();
    }
    expect((await list()).items).toHaveLength(1);
  });
});

describe('workbook imports awaiting Apply', () => {
  const plan = (filename: string) =>
    ({
      filename,
      openingOn: null,
      salesTotals: [],
      preview: { sourceKey: `key-${filename}`, sourceDigest: `d-${filename}` },
    }) as never;

  it('lists only receipt-less reviews of this owner, and hides a superseded one', async () => {
    await initializeWorkbookApplyStore(h.db);
    const mine = workbookApplyStore(h.db, h.tenantId, h.people.owner.id);
    const theirs = workbookApplyStore(h.db, h.tenantId, h.people.other.id);
    await mine.save({
      proposalId: 'p-open',
      digest: 'g1',
      authority: 'a',
      plan: plan('open.xlsx'),
      receipt: null,
    });
    await mine.save({
      proposalId: 'p-done',
      digest: 'g2',
      authority: 'a',
      plan: plan('done.xlsx'),
      receipt: null,
    });
    await mine.complete('p-done', {
      appliedAt: 'now',
      products: [],
      openings: [],
      sales: [],
    });
    await theirs.save({
      proposalId: 'p-theirs',
      digest: 'g3',
      authority: 'a',
      plan: plan('theirs.xlsx'),
      receipt: null,
    });
    expect((await mine.listPending()).map((e) => e.proposalId)).toEqual([
      'p-open',
    ]);
    const service = createCookbookAttention({
      isOwner: async (t, u) => t === h.tenantId && u === h.people.owner.id,
      sources: [workbookAttentionSource(async () => h.db)],
    });
    const read = await service.list({
      tenantId: h.tenantId,
      userId: h.people.owner.id,
    });
    expect(read.items.map((item) => [item.id, item.href])).toEqual([
      ['p-open', '/workbook?proposal=p-open'],
    ]);
    expect(read.items[0].data).toMatchObject({
      kind: 'change',
      filename: 'open.xlsx',
    });
  });
});

describe('actor × action matrix for the approval decision', () => {
  it('owner UI: approve at the current revision runs the action once and clears the queue', async () => {
    const id = await hold();
    expect(await recipes()).toContain('host.customers');
    const revision = approvalRevision((await readApproval(id))!);
    const response = await decide(id, {
      approve: true,
      expectedRevision: revision,
    });
    expect(response.status).toBe(200);
    expect((await response.json()).approval.status).toBe('succeeded');
    expect((await readApproval(id))!.status).toBe('succeeded');
    expect(await recipes()).not.toContain('host.customers');
    expect((await list()).items).toEqual([]);
  });

  it('owner UI: reject cancels it and changes nothing', async () => {
    const id = await hold();
    const revision = approvalRevision((await readApproval(id))!);
    const response = await decide(id, {
      approve: false,
      expectedRevision: revision,
    });
    expect(response.status).toBe(200);
    expect((await readApproval(id))!.status).toBe('denied');
    expect(await recipes()).toContain('host.customers');
    expect((await list()).items).toEqual([]);
  });

  it('a stale revision is a conflict and leaves the approval pending', async () => {
    const id = await hold();
    const stale = await decide(id, {
      approve: true,
      expectedRevision: createHash('sha256').update('old').digest('hex'),
    });
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe('stale_revision');
    expect((await readApproval(id))!.status).toBe('pending');
    expect(await recipes()).toContain('host.customers');
    expect(
      (await decide(id, { approve: true, expectedRevision: 5 })).status,
      'a non-string revision is also stale',
    ).toBe(409);
    expect((await readApproval(id))!.status).toBe('pending');
    // Positive control: the same request at the current revision is accepted.
    const revision = approvalRevision((await readApproval(id))!);
    expect(
      (await decide(id, { approve: false, expectedRevision: revision })).status,
    ).toBe(200);
  });

  it('an owner decision with no revision is refused and leaves the approval pending', async () => {
    const id = await hold();
    for (const body of [{ approve: true }, { approve: false }]) {
      const missing = await decide(id, body);
      expect(missing.status).toBe(400);
      expect((await missing.json()).code).toBe('revision_required');
    }
    expect((await readApproval(id))!.status).toBe('pending');
    expect(await recipes()).toContain('host.customers');
  });

  it('an owner decision whose body is unparseable or too large is refused, never decided', async () => {
    const id = await hold();
    const raw = (body: string, headers: Record<string, string> = {}) => {
      const e = h.event(`/api/assistant/approvals/${id}/decide`, {
        method: 'POST',
      });
      e.request = new Request(e.url, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          host: e.url.host,
          'content-type': 'application/json',
          ...headers,
        },
        body,
      });
      return h.through(e, (inner) =>
        h.host.assistant.handle(inner),
      ) as unknown as Promise<Response>;
    };
    const bad = await raw('{"approve": true,');
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('invalid_json');
    const big = await raw(
      JSON.stringify({ approve: true, pad: 'x'.repeat(70 * 1024) }),
    );
    expect(big.status).toBe(413);
    expect((await big.json()).code).toBe('payload_too_large');
    // A body that only claims to be large through its header is refused too.
    const claimed = await raw(JSON.stringify({ approve: true }), {
      'content-length': String(70 * 1024),
    });
    expect(claimed.status).toBe(413);
    expect((await readApproval(id))!.status).toBe('pending');
    expect(await recipes()).toContain('host.customers');
  });

  it('the approvals the assistant route lists carry the revision the owner decides on', async () => {
    const id = await hold();
    const read = await h.chat('approvals', undefined, { method: 'GET' });
    expect(read.status).toBe(200);
    const view = (await read.json()).approvals.find(
      (approval: { id: string }) => approval.id === id,
    );
    expect(view.revision).toBe(approvalRevision((await readApproval(id))!));
    // Deciding with exactly that value is accepted.
    expect(
      (await decide(id, { approve: false, expectedRevision: view.revision }))
        .status,
    ).toBe(200);
  });

  it('a caller that is not the owner session still reaches the route’s own refusal', async () => {
    const id = await hold();
    const member = await decide(id, { approve: true }, 'other');
    expect(member.status).toBe(403);
    const anonymous = await decide(id, { approve: true }, 'anonymous');
    expect([401, 403]).toContain(anonymous.status);
    expect((await readApproval(id))!.status).toBe('pending');
  });

  it('a decision is single-use: replay is refused and runs nothing twice', async () => {
    const id = await hold();
    const revision = approvalRevision((await readApproval(id))!);
    expect(
      (await decide(id, { approve: true, expectedRevision: revision })).status,
    ).toBe(200);
    const before = await readApproval(id);
    const replay = await decide(id, {
      approve: true,
      expectedRevision: revision,
    });
    expect(replay.status).toBe(409);
    const bare = await decide(id, { approve: true });
    expect(bare.status).toBeGreaterThanOrEqual(400);
    const flipped = await decide(id, { approve: false });
    expect(flipped.status).toBeGreaterThanOrEqual(400);
    expect(await readApproval(id)).toEqual(before);
    expect(before!.status).toBe('succeeded');
  });

  it('a member who is not the owner can neither see nor decide it', async () => {
    const id = await hold();
    const revision = approvalRevision((await readApproval(id))!);
    await expect(list('other')).rejects.toMatchObject({ code: 'forbidden' });
    const response = await decide(
      id,
      { approve: true, expectedRevision: revision },
      'other',
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).not.toBe(409);
    expect((await readApproval(id))!.status).toBe('pending');
    expect(await recipes()).toContain('host.customers');
  });

  it('an unauthenticated caller can neither see nor decide it', async () => {
    const id = await hold();
    const revision = approvalRevision((await readApproval(id))!);
    await expect(list('anonymous')).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    const response = await decide(
      id,
      { approve: true, expectedRevision: revision },
      'anonymous',
    );
    expect(response.status).toBe(401);
    expect((await readApproval(id))!.status).toBe('pending');
  });

  it('a cross-origin request carrying the owner session cannot decide', async () => {
    const id = await hold();
    const revision = approvalRevision((await readApproval(id))!);
    const response = await decide(
      id,
      { approve: true, expectedRevision: revision },
      'owner',
      'https://evil.example',
    );
    expect(response.status).toBe(403);
    expect((await readApproval(id))!.status).toBe('pending');
  });

  it('an MCP bearer token (the owner’s own) cannot decide through the app route or any tool', async () => {
    const id = await hold();
    const revision = approvalRevision((await readApproval(id))!);
    const e = h.event(`/api/assistant/approvals/${id}/decide`, {
      method: 'POST',
      actor: 'anonymous',
      body: { approve: true, expectedRevision: revision },
    });
    e.request.headers.set('authorization', `Bearer ${OWNER_TOKEN}`);
    const viaRoute = await h.through(
      e,
      (inner) => h.host.assistant.handle(inner) as Promise<Response>,
    );
    expect(viaRoute.status).toBe(401);
    // Every tool the owner's MCP client is offered: none can decide.
    const names: string[] = (await h.mcp()).body.result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    expect(names).toContain('owner_approval_outcome');
    expect(
      names.filter((n) => /decid|approve|reject|resolve|answer/.test(n)),
    ).toEqual([]);
    for (const name of [
      'approvals_decide',
      'approval_decide',
      'owner_approval_decide',
    ]) {
      const called = await h.mcp('tools/call', {
        name,
        arguments: { id, approve: true },
      });
      expect(
        called.status !== 200 ||
          called.body.error ||
          called.body.result?.isError,
        name,
      ).toBeTruthy();
    }
    expect((await readApproval(id))!.status).toBe('pending');
    expect(await recipes()).toContain('host.customers');
  });
});

describe('MCP and the assistant see counts, never contents', () => {
  it('attention_summary is coarse, owner-only, and carries no record contents', async () => {
    await hold();
    await seed(`Pay ${CANARY} now`, { note: CANARY });
    // Positive control: the owner's own queue does carry the contents.
    expect(JSON.stringify((await list()).items)).toContain(CANARY);

    const summary = await h.mcp('tools/call', {
      name: 'attention_summary',
      arguments: {},
    });
    expect(summary.status).toBe(200);
    expect(summary.body.result.structuredContent).toEqual({
      count: 2,
      kinds: [{ kind: 'approval', count: 2 }],
      unavailable: false,
    });
    expect(summary.raw).not.toContain(CANARY);
    expect(summary.raw).not.toContain('host.customers');

    // Not offered to a signed-in member who is not the owner.
    const otherTools = await h.mcp('tools/list', undefined, OTHER_TOKEN).then(
      (r) => r.raw,
      (error) => String(error),
    );
    expect(otherTools).not.toContain('attention_summary');
    const refused = await h
      .mcp(
        'tools/call',
        { name: 'attention_summary', arguments: {} },
        OTHER_TOKEN,
      )
      .then(
        (r) => r.raw,
        (error) => String(error),
      );
    expect(refused).not.toContain('"count"');
    expect(refused).not.toContain(CANARY);
    // And not to an unknown token.
    expect(
      (await h.mcp('tools/list', undefined, 'nope-nope-nope-nope')).status,
    ).toBe(401);
  });

  it('the whole MCP tool list never mentions the record contents', async () => {
    await seed(`Pay ${CANARY} now`, { note: CANARY });
    expect((await h.mcp()).raw).not.toContain(CANARY);
  });

  it('an assistant turn is offered no attention or decision tool and sees no queue contents', async () => {
    await hold();
    await seed(`Pay ${CANARY} now`, { note: CANARY });
    const thread = (
      await (await h.chat('threads', { title: 'Attention' })).json()
    ).thread.id as string;
    const turn = await h.chat(`threads/${thread}/messages`, {
      content: 'What needs my attention?',
      clientRequestId: randomUUID(),
    });
    expect(turn.status).toBe(200);
    await turn.text();
    expect(seen.messages.length).toBeGreaterThan(0);
    const offered = JSON.stringify(seen.tools);
    // Names, not the whole list: a description may say "Attention".
    const names = [...offered.matchAll(/"name":"([^"]+)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect(name).not.toMatch(/attention|decide|approve_|reject/i);
    expect(JSON.stringify(seen.messages)).not.toContain(CANARY);
    expect(offered).not.toContain(CANARY);
  });

  it('coarse output is only kinds and counts', () => {
    const coarse = coarseAttention({
      items: [
        {
          sourceId: 'approvals',
          key: 'k',
          id: 'a',
          tenantId: 't',
          recipient: { type: 'human', id: 'u' },
          title: CANARY,
          status: 'pending',
          data: {
            kind: 'approval',
            approvalId: 'a',
            revision: 'r',
            requester: { kind: 'tool' },
            tool: CANARY,
            summary: CANARY,
            args: { note: CANARY },
            expiresAt: 1,
          },
        },
      ],
      unavailable: ['changes'],
    });
    expect(coarse).toEqual({
      count: 1,
      kinds: [{ kind: 'approval', count: 1 }],
      unavailable: true,
    });
    expect(JSON.stringify(coarse)).not.toContain(CANARY);
  });
});

describe('the approval source re-checks the owner itself', () => {
  it('lists nothing for a scope that is not the owner of its tenant', async () => {
    await seed('Anything');
    const source = approvalAttentionSource(await authority());
    const service = createCookbookAttention({
      isOwner: async (t, u) => t === h.tenantId && u === h.people.owner.id,
      sources: [source],
    });
    await expect(
      service.list({ tenantId: h.tenantId, userId: h.people.other.id }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(
      (await service.list({ tenantId: h.tenantId, userId: h.people.owner.id }))
        .items,
    ).toHaveLength(1);
  });
});

describe('invariants: deciding stays in the owner’s UI', () => {
  const root = join(import.meta.dirname, '..');
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory())
        return entry.name === 'node_modules' ? [] : sources(path);
      return /\.(ts|svelte)$/.test(entry.name) ? [path] : [];
    });

  it('no host or route code calls decide on an approval authority: the one path is the chat route into the app-runtime continuation', () => {
    const files = [
      ...sources(join(root, 'host')),
      ...sources(join(root, 'cookbook-template/src')),
    ];
    // Positive control for the scan itself: it does read the host.
    expect(files.some((file) => file.endsWith('host/server.ts'))).toBe(true);
    const offenders = files.filter((file) =>
      /\b(?:authority|continuations|approvals)\??\.decide\(/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(offenders.map((file) => file.slice(root.length + 1))).toEqual([]);
  });

  it('the decision UI posts only to the assistant route, with the revision it showed', () => {
    const page = readFileSync(
      join(root, 'cookbook-template/src/routes/approvals/+page.svelte'),
      'utf8',
    );
    expect(page).toContain('/api/assistant/approvals/');
    expect(page).toContain('expectedRevision');
    for (const file of sources(join(root, 'cookbook-template/src/routes/api')))
      expect(readFileSync(file, 'utf8')).not.toMatch(
        /approve\b.*decide|decideApproval/,
      );
  });
});
