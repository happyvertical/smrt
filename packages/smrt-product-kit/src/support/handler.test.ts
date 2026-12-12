import { listAttentionItems } from '@happyvertical/smrt-attention';
import {
  SUPPORT_API_BASE_PATH,
  SUPPORT_PRODUCT_HEADER,
  SUPPORT_SIGNATURE_HEADER,
  SUPPORT_TIMESTAMP_HEADER,
  verifySupportSignature,
} from '@happyvertical/smrt-support-contract';
import { describe, expect, it } from 'vitest';
import type { SupportCallerIdentity } from './guest.js';
import { createSupportHandler } from './handler.js';
import { createSupportRequesterAttentionSource } from './requester-attention.js';
import { createInMemorySupportClient } from './testing.js';

const SECRET = 'fake-secret-value';
const PRODUCT = 'example-product';
const env = {
  WORK_SUPPORT_URL: 'https://work.example.test',
  WORK_SUPPORT_PRODUCT_KEY: PRODUCT,
  WORK_SUPPORT_SECRET: SECRET,
};
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString(
  'base64',
);

/**
 * A fake Work: verifies the signature on every request exactly as Work does,
 * then serves the case operations from the in-memory harness. No network.
 */
function createFakeWork(now: () => number = () => Date.now()) {
  const memory = createInMemorySupportClient({ now });
  const calls: Array<{ method: string; path: string; signed: boolean }> = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = init?.body as string | Uint8Array | undefined;
    const pathWithQuery = `${url.pathname}${url.search}`;
    const signed =
      headers.get(SUPPORT_PRODUCT_HEADER) === PRODUCT &&
      verifySupportSignature({
        secrets: [SECRET],
        method,
        pathWithQuery,
        body,
        timestampHeader: headers.get(SUPPORT_TIMESTAMP_HEADER),
        signatureHeader: headers.get(SUPPORT_SIGNATURE_HEADER),
        now: new Date(now()),
      });
    calls.push({ method, path: pathWithQuery, signed });
    if (!signed)
      return Response.json({ error: 'bad signature' }, { status: 401 });

    const rel = url.pathname.slice(SUPPORT_API_BASE_PATH.length);
    const ok = (data: unknown, status = 200) => Response.json(data, { status });
    try {
      if (method === 'POST' && rel === '') {
        return ok(await memory.client.submit(JSON.parse(String(body))), 201);
      }
      if (method === 'POST' && rel === '/attachments') {
        return ok(
          await memory.client.uploadAttachment(body as Uint8Array, {
            contentType: headers.get('content-type') ?? '',
          }),
        );
      }
      if (method === 'POST' && rel === '/users/claim') {
        return ok(
          await memory.client.claimUserSubmissions(JSON.parse(String(body))),
        );
      }
      let m = /^\/users\/([^/]+)\/submissions$/.exec(rel);
      if (method === 'GET' && m) {
        return ok(
          await memory.client.listUserSubmissions(
            decodeURIComponent(m[1] as string),
          ),
        );
      }
      m = /^\/submissions\/([^/]+)$/.exec(rel);
      if (method === 'GET' && m) {
        return ok(
          await memory.client.getSubmission(
            decodeURIComponent(m[1] as string),
            {
              externalUserId:
                url.searchParams.get('externalUserId') ?? undefined,
            },
          ),
        );
      }
      m = /^\/submissions\/([^/]+)\/messages$/.exec(rel);
      if (method === 'POST' && m) {
        return ok(
          await memory.client.replyToSubmission(
            decodeURIComponent(m[1] as string),
            JSON.parse(String(body)),
          ),
        );
      }
      if (method === 'GET' && rel === '/admin') {
        return ok(await memory.client.listCases());
      }
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      return ok({ error: (error as Error).message }, status);
    }
    return ok({ error: 'not found' }, 404);
  };
  return { ...memory, fetchFn, calls };
}

function setup(options: Parameters<typeof createSupportHandler>[0] = {}) {
  const work = createFakeWork();
  const handler = createSupportHandler({
    env,
    fetch: work.fetchFn,
    ...options,
  });
  const call = async (
    method: string,
    path: string,
    init: { body?: unknown; headers?: Record<string, string> } = {},
  ) => {
    const request = new Request(`https://app.test${path}`, {
      method,
      headers: {
        ...(init.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
        ...init.headers,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const response = await handler(request);
    const text = response ? await response.text() : '';
    return { response, text, json: text ? JSON.parse(text) : undefined };
  };
  const guest = async () => {
    const { json } = await call('POST', '/api/support/guest-session', {
      body: {},
    });
    return json as { guestToken: string; externalUserId: string };
  };
  return { work, handler, call, guest };
}

describe('support handler: configuration', () => {
  it('is disabled and answers 503 when the variables are unset', async () => {
    const handler = createSupportHandler({ env: {} });
    expect(handler.enabled).toBe(false);
    const status = await handler(
      new Request('https://app.test/api/support/status'),
    );
    expect(await status?.json()).toEqual({ enabled: false });
    const submit = await handler(
      new Request('https://app.test/api/support/requests', { method: 'POST' }),
    );
    expect(submit?.status).toBe(503);
  });

  it('returns null for paths outside the base path', async () => {
    const { handler } = setup();
    expect(await handler(new Request('https://app.test/api/other'))).toBeNull();
    expect(
      await handler(new Request('https://app.test/api/supportive')),
    ).toBeNull();
  });

  it('honours a custom base path', async () => {
    const { handler } = setup({ basePath: '/help/api/' });
    const res = await handler(new Request('https://app.test/help/api/status'));
    expect(await res?.json()).toEqual({ enabled: true });
  });
});

describe('support handler: guest flow', () => {
  it('submits, lists, reads and replies to a case as a guest, with signed upstream calls', async () => {
    const { call, guest, work } = setup();
    const { guestToken } = await guest();
    const headers = { authorization: `Bearer ${guestToken}` };

    const submit = await call('POST', '/api/support/requests', {
      headers,
      body: {
        submissionId: 'case-1',
        description: 'The save button does nothing on the profile page.',
        category: 'bug',
        clientInfo: { version: '1.2.3', platform: 'web' },
        screenshot: { mimeType: 'image/png', base64: PNG_B64 },
      },
    });
    expect(submit.response?.status).toBe(201);
    expect(submit.json).toMatchObject({
      created: true,
      submissionId: 'case-1',
    });

    const list = await call('GET', '/api/support/requests', { headers });
    expect(list.json.submissions).toHaveLength(1);

    const one = await call('GET', '/api/support/requests/case-1', { headers });
    expect(one.json.timeline[0].body).toContain('save button');

    work.pushSupportReply('case-1', 'Thanks, we are looking.');
    const reply = await call('POST', '/api/support/requests/case-1/messages', {
      headers,
      body: { messageId: 'm1', body: 'It still fails after a reload.' },
    });
    expect(reply.response?.status).toBe(201);

    expect(work.calls.length).toBeGreaterThan(3);
    expect(work.calls.every((c) => c.signed)).toBe(true);
  });

  it("cannot read another user's case", async () => {
    const { call, guest } = setup();
    const a = await guest();
    const b = await guest();
    await call('POST', '/api/support/requests', {
      headers: { authorization: `Bearer ${a.guestToken}` },
      body: {
        submissionId: 'case-a',
        description: 'Something is broken here.',
      },
    });
    const peek = await call('GET', '/api/support/requests/case-a', {
      headers: { 'x-support-guest-token': b.guestToken },
    });
    expect(peek.response?.status).toBe(404);
  });

  it('rejects a missing or forged guest token', async () => {
    const { call } = setup();
    expect((await call('GET', '/api/support/requests')).response?.status).toBe(
      401,
    );
    const forged = await call('GET', '/api/support/requests', {
      headers: { authorization: `Bearer sg1.e30.${'0'.repeat(64)}` },
    });
    expect(forged.response?.status).toBe(401);
  });

  it("claims a guest's cases for a signed-in account", async () => {
    const user = {
      externalUserId: 'user-42',
      displayName: 'Ada',
      isAnonymous: false,
    };
    const { call, guest, work } = setup({
      authenticate: (request) =>
        request.headers.get('x-test-user') ? user : null,
    });
    const { guestToken } = await guest();
    await call('POST', '/api/support/requests', {
      headers: { authorization: `Bearer ${guestToken}` },
      body: {
        submissionId: 'case-g',
        description: 'Guest report about a bug.',
      },
    });

    const anonymousClaim = await call('POST', '/api/support/claim', {
      headers: { authorization: `Bearer ${guestToken}` },
      body: { guestToken },
    });
    expect(anonymousClaim.response?.status).toBe(403);

    const claim = await call('POST', '/api/support/claim', {
      headers: { 'x-test-user': '1' },
      body: { guestToken },
    });
    expect(claim.json).toEqual({ ok: true, claimed: 1 });

    const mine = await call('GET', '/api/support/requests', {
      headers: { 'x-test-user': '1' },
    });
    expect(
      mine.json.submissions.map(
        (s: { submissionId: string }) => s.submissionId,
      ),
    ).toEqual(['case-g']);
    expect(work.calls.every((c) => c.signed)).toBe(true);
  });

  it('refuses a claim with a token signed by another secret', async () => {
    const { call } = setup({
      authenticate: () => ({ externalUserId: 'user-1', isAnonymous: false }),
    });
    const other = setup({
      env: { ...env, WORK_SUPPORT_SECRET: 'another-fake-secret' },
    });
    const { guestToken } = await other.guest();
    const claim = await call('POST', '/api/support/claim', {
      body: { guestToken },
    });
    expect(claim.response?.status).toBe(401);
  });
});

describe('support handler: limits and failure handling', () => {
  it('refuses an oversized body with 413 before it reaches Work', async () => {
    const { handler, guest, work } = setup();
    const { guestToken } = await guest();
    const response = await handler(
      new Request('https://app.test/api/support/requests', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${guestToken}`,
          'content-type': 'application/json',
          'content-length': String(15 * 1024 * 1024),
        },
        body: '{}',
      }),
    );
    expect(response?.status).toBe(413);
    expect(work.calls).toHaveLength(0);
  });

  it('answers 400 for invalid input and 405 for a wrong method', async () => {
    const { call, guest } = setup();
    const { guestToken } = await guest();
    const headers = { authorization: `Bearer ${guestToken}` };
    const empty = await call('POST', '/api/support/requests', {
      headers,
      body: {},
    });
    expect(empty.response?.status).toBe(400);
    const badMime = await call('POST', '/api/support/requests', {
      headers,
      body: {
        description: 'Something is broken here.',
        screenshot: { mimeType: 'text/html', base64: PNG_B64 },
      },
    });
    expect(badMime.response?.status).toBe(400);
    const wrong = await call('DELETE', '/api/support/requests', { headers });
    expect(wrong.response?.status).toBe(405);
  });

  it('rate limits writes per caller with a Retry-After', async () => {
    const { call, guest } = setup();
    const { guestToken } = await guest();
    const headers = { authorization: `Bearer ${guestToken}` };
    let last = 200;
    for (let i = 0; i < 14; i += 1) {
      const res = await call('POST', '/api/support/requests', {
        headers,
        body: {
          submissionId: `s-${i}`,
          description: 'Another problem report.',
        },
      });
      last = res.response?.status ?? 0;
      if (last === 429) {
        expect(res.response?.headers.get('retry-after')).toBeTruthy();
        break;
      }
    }
    expect(last).toBe(429);
  });

  it('maps Work failures without leaking upstream detail or the secret', async () => {
    const failing: typeof fetch = async () =>
      Response.json({ error: `boom ${SECRET}` }, { status: 500 });
    const errors: unknown[] = [];
    const handler = createSupportHandler({
      env,
      fetch: failing,
      onError: (e) => errors.push(e),
    });
    const session = await handler(
      new Request('https://app.test/api/support/guest-session', {
        method: 'POST',
      }),
    );
    const { guestToken } = (await (session as Response).json()) as {
      guestToken: string;
    };
    const res = await handler(
      new Request('https://app.test/api/support/requests', {
        method: 'GET',
        headers: { authorization: `Bearer ${guestToken}` },
      }),
    );
    expect(res?.status).toBe(503);
    expect(await res?.text()).not.toContain(SECRET);
    expect(errors).toHaveLength(0);
  });

  it('turns an unexpected error into a generic 500 and reports it to the host', async () => {
    const errors: unknown[] = [];
    const handler = createSupportHandler({
      env,
      fetch: work_throws,
      onError: (e) => errors.push(e),
      authenticate: () => ({ externalUserId: 'user-1', isAnonymous: false }),
    });
    const res = await handler(
      new Request('https://app.test/api/support/requests'),
    );
    expect(res?.status).toBe(500);
    const text = await res?.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('kaboom');
    expect(errors).toHaveLength(1);
  });

  it('never echoes the secret in any response body or header', async () => {
    const { call, guest, handler } = setup();
    const { guestToken } = await guest();
    const headers = { authorization: `Bearer ${guestToken}` };
    const responses = [
      await call('GET', '/api/support/status'),
      await call('POST', '/api/support/requests', {
        headers,
        body: { submissionId: 'c', description: 'A problem with the page.' },
      }),
      await call('GET', '/api/support/requests', { headers }),
      await call('GET', '/api/support/requests/nope', { headers }),
      await call('GET', '/api/support/requests'),
    ];
    for (const r of responses) {
      expect(r.text).not.toContain(SECRET);
      expect(JSON.stringify([...(r.response?.headers ?? [])])).not.toContain(
        SECRET,
      );
    }
    expect(guestToken).not.toContain(SECRET);
    expect(handler.enabled).toBe(true);
  });
});

describe('support handler: admin tier', () => {
  it('answers 404 unless the product supplies authorizeAdmin', async () => {
    const { call } = setup();
    expect(
      (await call('GET', '/api/support/admin/cases')).response?.status,
    ).toBe(404);
  });

  it('gates the admin routes on authorizeAdmin', async () => {
    const { call } = setup({
      authorizeAdmin: (request) => request.headers.get('x-admin') === '1',
    });
    expect(
      (await call('GET', '/api/support/admin/cases')).response?.status,
    ).toBe(403);
    const ok = await call('GET', '/api/support/admin/cases', {
      headers: { 'x-admin': '1' },
    });
    expect(ok.json).toMatchObject({ configured: true, cases: [] });
  });
});

const work_throws: typeof fetch = async () => {
  throw new Error('kaboom');
};

describe('requester support Attention', () => {
  const scope = {
    tenantId: 'product-tenant-1',
    recipient: { type: 'human' as const, id: 'person-1' },
  };
  const anotherPerson = {
    ...scope,
    recipient: { type: 'human' as const, id: 'person-2' },
  };
  const caller = {
    isAnonymous: false,
    externalUserId: 'customer/one@example.test',
  };
  const anotherCaller = {
    isAnonymous: false,
    externalUserId: 'customer-two',
  };
  const myRequestsHref = '/help?view=requests#support';
  const options = (fetch: typeof globalThis.fetch) => ({
    scope,
    caller,
    config: {
      baseUrl: env.WORK_SUPPORT_URL,
      productKey: env.WORK_SUPPORT_PRODUCT_KEY,
      secret: env.WORK_SUPPORT_SECRET,
      attentionTenantId: scope.tenantId,
    },
    myRequestsHref,
    fetch,
  });

  it('projects each authenticated requester’s waiting cases and clears an item after their reply', async () => {
    const work = createFakeWork();
    const handlerFor = (signedIn: SupportCallerIdentity) =>
      createSupportHandler({
        env,
        fetch: work.fetchFn,
        authenticate: () => signedIn,
      });
    const request = (path: string, body?: unknown) =>
      new Request(`https://app.test${path}`, {
        ...(body !== undefined && {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        }),
      });
    const firstHandler = handlerFor(caller);
    const secondHandler = handlerFor(anotherCaller);
    async function open(
      handler: ReturnType<typeof handlerFor>,
      submissionId: string,
    ) {
      const response = await handler(
        request('/api/support/requests', {
          submissionId,
          subject: `Report ${submissionId}`,
          description: 'Private request body must stay out of Attention.',
          diagnostics: { privateValue: 'private diagnostic' },
        }),
      );
      if (!response) throw new Error('Expected support route');
      expect(response.status).toBe(201);
      const { caseNumber } = (await response.json()) as { caseNumber: string };
      return caseNumber;
    }

    const caseNumber = await open(firstHandler, 'first-waiting');
    const anotherCaseNumber = await open(secondHandler, 'second-waiting');
    work.pushSupportReply('first-waiting', 'Please reply');
    work.pushSupportReply('second-waiting', 'Please reply');
    for (const status of [
      'received',
      'in_progress',
      'resolved',
      'closed',
    ] as const) {
      await open(firstHandler, status);
      if (status !== 'received')
        work.pushSupportReply(status, 'Update', status);
    }

    const firstSource = createSupportRequesterAttentionSource(
      options(work.fetchFn),
    );
    const secondSource = createSupportRequesterAttentionSource({
      ...options(work.fetchFn),
      scope: anotherPerson,
      caller: anotherCaller,
    });
    const items = await listAttentionItems(scope, [firstSource]);
    expect(items).toEqual([
      {
        id: 'first-waiting',
        tenantId: scope.tenantId,
        recipient: scope.recipient,
        title: 'Report first-waiting',
        status: 'pending',
        href: myRequestsHref,
        data: { caseNumber },
        sourceId: 'product.support-requester',
        key: JSON.stringify([
          scope.tenantId,
          'human',
          scope.recipient.id,
          'product.support-requester',
          'first-waiting',
        ]),
      },
    ]);
    expect(
      (await listAttentionItems(anotherPerson, [secondSource])).map(
        ({ data }) => data,
      ),
    ).toEqual([{ caseNumber: anotherCaseNumber }]);
    const userLists = work.calls.filter(({ path }) => path.includes('/users/'));
    expect(userLists.map(({ path }) => path)).toEqual([
      expect.stringContaining(
        `/users/${encodeURIComponent(caller.externalUserId)}/submissions?`,
      ),
      expect.stringContaining(
        `/users/${encodeURIComponent(anotherCaller.externalUserId)}/submissions?`,
      ),
    ]);
    expect(work.calls.every(({ signed }) => signed)).toBe(true);

    const unauthorizedReply = await secondHandler(
      request('/api/support/requests/first-waiting/messages', {
        messageId: 'wrong-person',
        body: 'I cannot reply to this case.',
      }),
    );
    expect(unauthorizedReply?.status).toBe(404);
    const reply = await firstHandler(
      request('/api/support/requests/first-waiting/messages', {
        messageId: 'my-reply',
        body: 'Here are the requested details.',
      }),
    );
    expect(reply?.status).toBe(201);
    expect(await listAttentionItems(scope, [firstSource])).toEqual([]);
    expect(
      await listAttentionItems(anotherPerson, [secondSource]),
    ).toHaveLength(1);
  });

  it('rejects non-user identities and keeps the configured persona when input objects change', async () => {
    const work = createFakeWork();
    const setup = options(work.fetchFn);
    for (const badCaller of [
      { ...caller, isAnonymous: true },
      { ...caller, externalUserId: 'guest:untrusted' },
      { ...caller, externalUserId: '..' },
      { ...caller, externalUserId: ' ' },
    ]) {
      expect(() =>
        createSupportRequesterAttentionSource({ ...setup, caller: badCaller }),
      ).toThrow('Authenticated product support identity');
    }
    const agent = {
      ...scope,
      recipient: { type: 'agent' as const, id: scope.recipient.id },
    };
    expect(() =>
      createSupportRequesterAttentionSource({ ...setup, scope: agent }),
    ).toThrow('Authenticated product support identity');

    const mutableScope = { ...scope, recipient: { ...scope.recipient } };
    const mutableCaller = { ...caller };
    const source = createSupportRequesterAttentionSource({
      ...setup,
      scope: mutableScope,
      caller: mutableCaller,
    });
    mutableScope.tenantId = 'different-tenant';
    mutableScope.recipient.id = 'different-person';
    mutableCaller.externalUserId = anotherCaller.externalUserId;
    setup.config.productKey = 'different-product';
    expect(
      await source.list({ ...scope, tenantId: 'different-tenant' }),
    ).toEqual([]);
    expect(await source.list(anotherPerson)).toEqual([]);
    expect(await source.list(agent)).toEqual([]);
    expect(work.calls).toEqual([]);
    expect(await source.list(scope)).toEqual([]);
    expect(work.calls).toEqual([
      {
        method: 'GET',
        path: expect.stringContaining(
          `/users/${encodeURIComponent(caller.externalUserId)}/submissions`,
        ),
        signed: true,
      },
    ]);
  });

  it.each([
    'https://other.test/help',
    '//other.test',
    '/\\other.test',
    '/%2fother.test',
    '/%255cother.test',
    '/%2froute/../help',
    '/a/..//other.test',
    '/a\t/b',
  ])('rejects unsafe My Requests href %j without a Work read', (href) => {
    const work = createFakeWork();
    expect(() =>
      createSupportRequesterAttentionSource({
        ...options(work.fetchFn),
        myRequestsHref: href,
      }),
    ).toThrow('site-local URL');
    expect(work.calls).toEqual([]);
  });

  const waiting = {
    submissionId: 'waiting-2',
    caseNumber: 'CASE-2',
    subject: 'Waiting on a later page',
    status: 'waiting_on_you',
    privateFields: 'must not escape the projection',
  };
  const page = (submissions: unknown[], nextCursor: unknown) => ({
    ok: true,
    submissions,
    nextCursor,
  });

  function pagedSource(pages: Array<{ body: unknown; status?: number }>) {
    const work = createFakeWork();
    const fetchFn: typeof fetch = async (input, init) => {
      const verified = await work.fetchFn(input, init);
      if (!verified.ok) return verified;
      const response = pages[work.calls.length - 1];
      if (!response) throw new Error('Unexpected page request');
      return Response.json(response.body, { status: response.status });
    };
    return {
      work,
      source: createSupportRequesterAttentionSource(options(fetchFn)),
    };
  }

  it('does not relabel a registration-wide identity after the same person changes tenants', async () => {
    const { work, source } = pagedSource([{ body: page([waiting], null) }]);
    const switchedScope = { ...scope, tenantId: 'product-tenant-2' };
    expect(() =>
      createSupportRequesterAttentionSource({
        ...options(work.fetchFn),
        scope: switchedScope,
      }),
    ).toThrow('Support registration is not bound to the active tenant');
    expect(await source.list(switchedScope)).toEqual([]);
    expect(work.calls).toEqual([]);

    expect(await source.list(scope)).toMatchObject([
      { id: waiting.submissionId, tenantId: scope.tenantId },
    ]);
    expect(work.calls).toHaveLength(1);
    expect(work.calls[0]?.signed).toBe(true);
  });

  it('follows and signs opaque cursors, excludes unknown states and projects only declared fields', async () => {
    const cursor = 'two+/&= pages';
    const { work, source } = pagedSource([
      { body: page([{ ...waiting, status: 'future_status' }], cursor) },
      { body: page([waiting], null) },
    ]);
    expect(await source.list(scope)).toEqual([
      {
        id: waiting.submissionId,
        tenantId: scope.tenantId,
        recipient: scope.recipient,
        title: waiting.subject,
        status: 'pending',
        href: myRequestsHref,
        data: { caseNumber: waiting.caseNumber },
      },
    ]);
    expect(
      new URL(
        work.calls[1]?.path as string,
        env.WORK_SUPPORT_URL,
      ).searchParams.get('cursor'),
    ).toBe(cursor);
    expect(work.calls.every(({ signed }) => signed)).toBe(true);
  });

  it('fails closed after the twentieth page when Work continues with unique cursors', async () => {
    const infinite = Array.from({ length: 20 }, (_, index) => ({
      body: page(index === 0 ? [waiting] : [], `cursor-${index + 1}`),
    }));
    const { work, source } = pagedSource(infinite);
    await expect(source.list(scope)).rejects.toThrow(
      'Support requests page limit exceeded',
    );
    expect(work.calls).toHaveLength(20);
    expect(work.calls.every(({ signed }) => signed)).toBe(true);

    const finite = [...infinite.slice(0, 19), { body: page([], null) }];
    const final = pagedSource(finite);
    await expect(final.source.list(scope)).resolves.toMatchObject([
      { id: waiting.submissionId, tenantId: scope.tenantId },
    ]);
    expect(final.work.calls).toHaveLength(20);
  });

  it.each([
    [{ body: page([], 'next') }, 'Invalid support requests cursor'],
    [{ body: { ok: true, nextCursor: null } }, 'Invalid support requests page'],
    [
      { body: page([{ ...waiting, subject: null }], null) },
      'Invalid support request summary',
    ],
    [{ body: page([], undefined) }, 'Invalid support requests cursor'],
    [
      { body: { error: 'private upstream detail' }, status: 503 },
      'Upstream support service is temporarily unavailable',
    ],
  ])('does not return earlier waiting items after a malformed or failed next page (%j)', async (response, message) => {
    const { work, source } = pagedSource([
      { body: page([waiting], 'next') },
      response,
    ]);
    await expect(source.list(scope)).rejects.toThrow(message);
    expect(work.calls).toHaveLength(2);
    expect(work.calls.every(({ signed }) => signed)).toBe(true);
  });
});
