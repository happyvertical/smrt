// The owner's JSON transport for document intake and the browser client that
// speaks it: who may call each route, the Origin and size rules, the ETag a
// decision is bound to, and the headers a stored original is served with.
import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it, vi } from 'vitest';
import {
  createIntakeClient,
  INTAKE_MAX_UPLOAD_BYTES,
  IntakeRequestError,
} from '../../ingestion/src/svelte/local-intake-client.js';
import {
  IntakeError,
  MAX_INTAKE_UPLOAD_BYTES,
  type OwnerSession,
} from '../host/intake.js';
import {
  createIntakeApi,
  evidenceHeaders,
  MAX_INTAKE_JSON_BYTES,
} from '../host/intake-api.js';
import { pdf } from './support/pdf.js';

const ORIGIN = 'http://127.0.0.1:4999';
const ID = '0b0c7e5e-6f3a-4a45-9d3f-5d1b2f6a7c11';
const PART = '9a4d9b7c-3c1e-4e1e-8e56-0d6a1f5a2b77';
const SESSION = { tenantId: 't', userId: 'u' } as unknown as OwnerSession;

type Calls = Array<[string, ...unknown[]]>;

function setup(
  who: 'owner' | 'anonymous' | 'other' = 'owner',
  overrides: Record<string, unknown> = {},
) {
  const calls: Calls = [];
  const owner = {
    list: vi.fn(async (_s: unknown, input: unknown) => {
      calls.push(['list', input]);
      return { items: [], etags: {}, reasons: {} };
    }),
    load: vi.fn(async (_s: unknown, id: string, cursor?: string) => {
      calls.push(['load', id, cursor]);
      return { view: { entry: { item: { id } } }, etag: '"e1"' };
    }),
    resolve: vi.fn(async (_s: unknown, input: unknown) => {
      calls.push(['resolve', input]);
    }),
    evidence: vi.fn(async () => ({
      bytes: pdf(['Hello']),
      mediaType: 'application/pdf',
    })),
    upload: vi.fn(async () => ({ id: ID, duplicate: false })),
    ...overrides,
  };
  const sessions: Array<[boolean]> = [];
  const api = createIntakeApi({
    owner: owner as never,
    session: async (event, changing) => {
      sessions.push([changing]);
      if (who === 'anonymous')
        throw new IntakeError('unauthenticated', 'Sign in first.');
      if (
        who === 'other' ||
        (changing && event.request.headers.get('origin') !== ORIGIN)
      )
        throw new IntakeError('forbidden', 'Only the owner can do this.');
      return SESSION;
    },
  });
  const call = (
    path: string,
    init: RequestInit & { headers?: Record<string, string> } = {},
  ) => {
    const url = new URL(path, ORIGIN);
    const event = {
      url,
      request: new Request(url, {
        method: 'GET',
        ...init,
        headers: { origin: ORIGIN, ...(init.headers ?? {}) },
      }),
    } as unknown as RequestEvent;
    return api.handle(event);
  };
  return { call, owner, calls, sessions };
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...headers },
});
const form = (bytes: Uint8Array, name = 'a.pdf') => {
  const body = new FormData();
  body.set('file', new File([bytes as BlobPart], name));
  return { method: 'POST', body };
};

const ROUTES: Array<[string, string, () => RequestInit]> = [
  ['list', '/api/intake/items', () => ({})],
  ['upload', '/api/intake/items', () => form(pdf(['x']))],
  ['load', `/api/intake/items/${ID}`, () => ({})],
  [
    'resolve',
    `/api/intake/items/${ID}/resolve`,
    () => json({ requestId: 'r1' }, { 'if-match': '"e1"' }),
  ],
  ['evidence', `/api/intake/items/${ID}/evidence/${PART}`, () => ({})],
];

describe('every route asks the host for the owner session first', () => {
  it.each(
    ROUTES,
  )('%s: nobody is 401, any other principal 403', async (_n, path, init) => {
    const anonymous = setup('anonymous');
    expect((await anonymous.call(path, init())).status).toBe(401);
    const other = setup('other');
    expect((await other.call(path, init())).status).toBe(403);
    for (const refused of [anonymous, other]) {
      for (const method of Object.values(refused.owner)) {
        expect(method).not.toHaveBeenCalled();
      }
    }
  });

  it.each(
    ROUTES,
  )('%s: a browser that says the request is cross-site is refused', async (_n, path, init) => {
    const { call, sessions } = setup();
    const response = await call(path, {
      ...init(),
      headers: {
        ...((init().headers as Record<string, string> | undefined) ?? {}),
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(response.status).toBe(403);
    expect(sessions).toEqual([]);
    expect(await response.json()).toEqual({ code: 'forbidden' });
  });

  it('asks for the Origin check on changing calls only', async () => {
    const { call, sessions } = setup();
    for (const [, path, init] of ROUTES) await call(path, init());
    expect(sessions).toEqual([[false], [true], [false], [true], [false]]);
    // The stand-in session refuses a changing call from another origin.
    const foreign = ROUTES.filter(([, , init]) => init().method === 'POST');
    for (const [, path, init] of foreign) {
      const response = await call(path, {
        ...init(),
        headers: {
          ...((init().headers as Record<string, string> | undefined) ?? {}),
          origin: 'http://evil.example',
        },
      });
      expect(response.status, path).toBe(403);
    }
  });
});

describe('routing', () => {
  it('knows only its own routes and methods', async () => {
    const { call, owner } = setup();
    expect((await call('/api/intake')).status).toBe(404);
    expect((await call('/api/intake/other')).status).toBe(404);
    expect((await call('/api/intake/items/not-an-id')).status).toBe(404);
    expect((await call(`/api/intake/items/${ID}/evidence/zzz`)).status).toBe(
      404,
    );
    expect((await call(`/api/intake/items/${ID}/extra`)).status).toBe(404);
    const wrong = await call(`/api/intake/items/${ID}`, { method: 'POST' });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('allow')).toBe('GET');
    expect((await call('/api/intake/items', { method: 'DELETE' })).status).toBe(
      405,
    );
    expect(
      (await call(`/api/intake/items/${ID}/resolve`, { method: 'GET' })).status,
    ).toBe(405);
    for (const method of Object.values(owner))
      expect(method).not.toHaveBeenCalled();
  });

  it('answers JSON that is never cached and never sniffed', async () => {
    const { call } = setup();
    for (const path of ['/api/intake/items', `/api/intake/items/${ID}`]) {
      const response = await call(path);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-type')).toMatch(
        /^application\/json/,
      );
    }
  });
});

describe('list and load', () => {
  it('passes only the filter, cursor and limit the owner asked for', async () => {
    const { call, calls } = setup();
    await call(
      '/api/intake/items?state=failed&cursor=abc&limit=5&assigneeId=x',
    );
    expect(calls[0]).toEqual([
      'list',
      { state: 'failed', cursor: 'abc', limit: 5 },
    ]);
  });

  it('sends the item revision as an ETag', async () => {
    const { call } = setup();
    const response = await call(`/api/intake/items/${ID}?cursor=c1`);
    expect(response.headers.get('etag')).toBe('"e1"');
    expect(((await response.json()) as { etag: string }).etag).toBe('"e1"');
  });

  it('shows no more of a failure than its code', async () => {
    const { call } = setup('owner', {
      list: async () => {
        throw new Error('/Users/someone/secret/path.pdf at line 3');
      },
    });
    const response = await call('/api/intake/items');
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"code":"unavailable"}');
  });
});

describe('resolve is bound to what the owner saw', () => {
  it('hands the item, the ETag and the request id to the service', async () => {
    const { call, calls } = setup();
    const response = await call(
      `/api/intake/items/${ID}/resolve`,
      json({ requestId: 'r-1' }, { 'if-match': '"e1"' }),
    );
    expect(response.status).toBe(200);
    expect(calls).toEqual([
      ['resolve', { itemId: ID, etag: '"e1"', requestId: 'r-1' }],
    ]);
  });

  it('maps a missing ETag to 428 and a moved item to 412', async () => {
    const missing = setup('owner', {
      resolve: async () => {
        throw new IntakeError('precondition_required', 'x');
      },
    });
    expect(
      (
        await missing.call(
          `/api/intake/items/${ID}/resolve`,
          json({ requestId: 'r-1' }),
        )
      ).status,
    ).toBe(428);
    const stale = setup('owner', {
      resolve: async () => {
        throw new IntakeError('stale', 'x');
      },
    });
    expect(
      (
        await stale.call(
          `/api/intake/items/${ID}/resolve`,
          json({ requestId: 'r-1' }, { 'if-match': '"old"' }),
        )
      ).status,
    ).toBe(412);
  });

  it('accepts only a small JSON body, counted by the bytes actually read', async () => {
    const { call, owner } = setup();
    const path = `/api/intake/items/${ID}/resolve`;
    const headers = { 'content-type': 'application/json', 'if-match': '"e1"' };
    expect(
      (
        await call(path, {
          method: 'POST',
          headers: { 'if-match': '"e1"' },
          body: '{}',
        })
      ).status,
    ).toBe(415);
    for (const body of ['not json', '[]', 'null', '"x"'])
      expect(
        (await call(path, { method: 'POST', headers, body })).status,
        body,
      ).toBe(400);
    // Declared too large, and a stream that lies about its length.
    expect(
      (
        await call(path, {
          method: 'POST',
          headers: {
            ...headers,
            'content-length': String(MAX_INTAKE_JSON_BYTES + 1),
          },
          body: '{}',
        })
      ).status,
    ).toBe(413);
    const big = JSON.stringify({
      requestId: 'r',
      pad: 'x'.repeat(MAX_INTAKE_JSON_BYTES),
    });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const response = await call(path, {
      method: 'POST',
      headers,
      body: stream,
      // @ts-expect-error Node's fetch needs this for a streamed body.
      duplex: 'half',
    });
    expect(response.status).toBe(413);
    expect(owner.resolve).not.toHaveBeenCalled();
  });
});

describe('upload', () => {
  it('keeps one PDF and answers 202 with its id only', async () => {
    const { call, owner } = setup();
    const response = await call(
      '/api/intake/items',
      form(pdf(['x']), 'secret-name.pdf'),
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ id: ID, duplicate: false });
    expect(owner.upload).toHaveBeenCalledTimes(1);
  });

  it('refuses a wrong type, an empty file, an oversized file and a bad form before keeping anything', async () => {
    const { call, owner } = setup();
    const status = async (init: RequestInit) =>
      (await call('/api/intake/items', init)).status;
    expect(
      await status(form(new TextEncoder().encode('plain text'), 'a.pdf')),
    ).toBe(415);
    expect(await status(form(pdf(['x']), 'a.txt'))).toBe(415);
    expect(await status(form(new Uint8Array(0)))).toBe(400);
    const big = new Uint8Array(MAX_INTAKE_UPLOAD_BYTES + 1);
    big.set(pdf(['x']).slice(0, 8));
    expect(await status(form(big))).toBe(413);
    expect(
      await status({
        method: 'POST',
        headers: {
          'content-type': 'multipart/form-data; boundary=x',
          'content-length': String(MAX_INTAKE_UPLOAD_BYTES + 600 * 1024),
        },
        body: '--x--',
      }),
    ).toBe(413);
    expect(
      await status({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    ).toBe(415);
    expect(owner.upload).not.toHaveBeenCalled();
  });
});

describe('the stored original', () => {
  it('is a PDF shown inline, fenced in: no sniffing, no script, no framing by another site', async () => {
    const { call } = setup();
    const response = await call(`/api/intake/items/${ID}/evidence/${PART}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe(
      'inline; filename="document.pdf"',
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const csp = response.headers.get('content-security-policy')!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("form-action 'none'");
    expect(response.headers.get('cross-origin-resource-policy')).toBe(
      'same-origin',
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      pdf(['Hello']),
    );
  });

  it('downloads anything that is not verifiably a PDF, as opaque bytes with a fixed name', () => {
    for (const [type, bytes] of [
      ['text/html', new TextEncoder().encode('<script>alert(1)</script>')],
      ['application/pdf', new TextEncoder().encode('<html>not a pdf')],
      ['image/svg+xml', new TextEncoder().encode('<svg onload=alert(1)>')],
    ] as const) {
      const headers = evidenceHeaders(type, bytes);
      expect(headers['content-type'], type).toBe('application/octet-stream');
      expect(headers['content-disposition'], type).toBe(
        'attachment; filename="document.bin"',
      );
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['content-security-policy']).toContain(
        "default-src 'none'",
      );
    }
  });

  it('never puts the original file name in a header', async () => {
    const { call } = setup();
    const response = await call(`/api/intake/items/${ID}/evidence/${PART}`);
    expect([...response.headers.values()].join('\n')).not.toMatch(
      /invoice|secret/i,
    );
  });
});

// ---------------------------------------------------------------------------
// The browser client.

function client(handler: (url: string, init?: RequestInit) => Response) {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetchStub = (async (url: string, init?: RequestInit) => {
    requests.push({ url: String(url), init });
    return handler(String(url), init);
  }) as unknown as typeof fetch;
  const reasons: unknown[] = [];
  const items: unknown[] = [];
  const host = createIntakeClient({
    fetch: fetchStub,
    refusals: {
      tooLarge: 'TOO BIG',
      unsupported: 'NOT PDF',
      invalid: 'ONE FILE',
    },
    onreasons: (value) => reasons.push(value),
    onitem: (id, reason) => items.push([id, reason]),
  });
  return { host, requests, reasons, items };
}
const reply = (body: unknown, status = 200) => Response.json(body, { status });

describe('the browser client', () => {
  it('uses the same upload limit as the host', () => {
    expect(INTAKE_MAX_UPLOAD_BYTES).toBe(MAX_INTAKE_UPLOAD_BYTES);
  });

  it('offers only PDFs and none of the calls the host does not serve', async () => {
    const { host, requests } = client(() => reply({}));
    expect(host.uploadAccept).toBe('application/pdf,.pdf');
    for (const name of [
      'startAction',
      'instruct',
      'retry',
      'feedback',
      'assignees',
      'editPlan',
      'editAction',
    ] as const)
      expect(host[name], name).toBeUndefined();
    for (const call of [
      () =>
        host.preview({ itemId: ID, attemptId: 'a', index: 0, requestId: 'r' }),
      () => host.decide({} as never),
      () => host.apply('x'),
      () => host.candidates({} as never),
      () => host.assign({} as never),
      () => host.split({} as never),
    ])
      await expect(call()).rejects.toThrow(/not offered/);
    expect(requests).toEqual([]);
  });

  it('lists with the filter and remembers each row etag and reason', async () => {
    const { host, requests, reasons } = client(() =>
      reply({
        items: [{ item: { id: ID } }],
        nextCursor: 'n1',
        etags: { [ID]: '"e1"' },
        reasons: { [ID]: 'no_text' },
      }),
    );
    const page = await host.list({ state: 'failed', cursor: 'c', limit: 10 });
    expect(requests[0].url).toBe(
      '/api/intake/items?state=failed&cursor=c&limit=10',
    );
    expect(requests[0].init?.credentials).toBe('same-origin');
    expect(page.nextCursor).toBe('n1');
    expect(reasons).toEqual([{ [ID]: 'no_text' }]);
  });

  it('resolves with the etag it last saw, and never without one', async () => {
    const { host, requests } = client((url) =>
      url.endsWith('/resolve')
        ? reply({ resolved: true })
        : reply({ view: { entry: {} }, etag: '"e7"', reason: 'failed' }),
    );
    await expect(
      host.resolve!({
        itemId: ID,
        disposition: 'resolve_no_action',
        requestId: 'r1',
      }),
    ).rejects.toMatchObject({ status: 412, code: 'stale' });
    expect(requests).toEqual([]);

    await host.load(ID);
    await host.resolve!({
      itemId: ID,
      disposition: 'resolve_no_action',
      requestId: 'r1',
    });
    const sent = requests.at(-1)!;
    expect(sent.url).toBe(`/api/intake/items/${ID}/resolve`);
    expect(sent.init?.method).toBe('POST');
    const sentHeaders = (sent.init?.headers ?? {}) as Record<string, string>;
    expect(sentHeaders['if-match']).toBe('"e7"');
    expect(sent.init?.body).toBe('{"requestId":"r1"}');
    // Used up: the item has to be read again before another decision.
    await expect(
      host.resolve!({
        itemId: ID,
        disposition: 'resolve_no_action',
        requestId: 'r2',
      }),
    ).rejects.toBeInstanceOf(IntakeRequestError);
  });

  it('surfaces a moved item as stale', async () => {
    const { host } = client((url) =>
      url.endsWith('/resolve')
        ? reply({ code: 'stale' }, 412)
        : reply({ view: {}, etag: '"e1"' }),
    );
    await host.load(ID);
    await expect(
      host.resolve!({
        itemId: ID,
        disposition: 'resolve_no_action',
        requestId: 'r1',
      }),
    ).rejects.toMatchObject({ status: 412, code: 'stale' });
  });

  it('refuses the wrong file before sending it, with a reason the owner can read', async () => {
    const { host, requests } = client(() => reply({ id: ID }, 202));
    const file = (bytes: BlobPart, name: string) => new File([bytes], name);
    const refusal = async (files: File[]) =>
      host.upload(files, 'r').catch((error) => error.userMessage as string);
    expect(await refusal([])).toBe('ONE FILE');
    expect(await refusal([file('x', 'a.pdf'), file('y', 'b.pdf')])).toBe(
      'ONE FILE',
    );
    expect(await refusal([file('x', 'a.txt')])).toBe('NOT PDF');
    const big = new File(
      [new Uint8Array(INTAKE_MAX_UPLOAD_BYTES + 1)],
      'big.pdf',
    );
    expect(await refusal([big])).toBe('TOO BIG');
    expect(requests).toEqual([]);
    expect(await host.upload([file('%PDF-1', 'a.pdf')], 'r')).toEqual({
      itemId: ID,
    });
    expect(requests[0].url).toBe('/api/intake/items');
    const sentBody = requests[0].init?.body as FormData;
    expect(sentBody.get('file')).toBeInstanceOf(File);
  });

  it('turns the host refusals into readable reasons and anything else into a plain failure', async () => {
    for (const [status, code, text] of [
      [413, 'too_large', 'TOO BIG'],
      [415, 'unsupported', 'NOT PDF'],
      [400, 'invalid', 'ONE FILE'],
    ] as const) {
      const { host } = client(() => reply({ code }, status));
      await expect(
        host.upload([new File(['%PDF-1'], 'a.pdf')], 'r'),
      ).rejects.toMatchObject({
        userMessage: text,
        code: 'INTAKE_UPLOAD_REFUSED',
      });
    }
    const { host } = client(() => reply({ code: 'forbidden' }, 403));
    const error = await host
      .upload([new File(['%PDF-1'], 'a.pdf')], 'r')
      .catch((failure) => failure);
    expect(error).toBeInstanceOf(IntakeRequestError);
    expect(error.userMessage).toBeUndefined();
  });

  it('reads the reason of a loaded item', async () => {
    const { host, items } = client(() =>
      reply({ view: { entry: {} }, etag: '"e1"', reason: 'no_text' }),
    );
    await host.load(ID, 'c2');
    expect(items).toEqual([[ID, 'no_text']]);
  });
});
