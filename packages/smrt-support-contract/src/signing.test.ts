import { describe, expect, it } from 'vitest';
import { createSupportClient } from './client.js';
import { signSupportRequest, verifySupportSignature } from './signing.js';

const secret = 's3cret';
const now = 1_800_000_000;

function sign(method: string, path: string, body = '') {
  return signSupportRequest('boxbones', {
    secret,
    method,
    pathWithQuery: path,
    body,
    timestamp: now,
  });
}

describe('support request signing', () => {
  it('verifies a signed request and rejects tampering', () => {
    const headers = sign('POST', '/api/public/support-requests', '{"a":1}');
    const base = {
      secrets: [secret],
      method: 'POST',
      pathWithQuery: '/api/public/support-requests',
      body: '{"a":1}',
      timestampHeader: headers['x-hv-support-timestamp'],
      signatureHeader: headers['x-hv-support-signature'],
      now: new Date(now * 1000),
    };
    expect(verifySupportSignature(base)).toBe(true);
    expect(verifySupportSignature({ ...base, body: '{"a":2}' })).toBe(false);
    expect(verifySupportSignature({ ...base, secrets: ['other'] })).toBe(false);
    expect(
      verifySupportSignature({ ...base, secrets: ['other', secret] }),
    ).toBe(true);
    expect(
      verifySupportSignature({ ...base, now: new Date((now + 301) * 1000) }),
    ).toBe(false);
  });

  it('binds method and path so a GET signature cannot be replayed on another URL', () => {
    const headers = sign('GET', '/api/public/support-requests/submissions/abc');
    const verify = (path: string, method = 'GET') =>
      verifySupportSignature({
        secrets: [secret],
        method,
        pathWithQuery: path,
        timestampHeader: headers['x-hv-support-timestamp'],
        signatureHeader: headers['x-hv-support-signature'],
        now: new Date(now * 1000),
      });
    expect(verify('/api/public/support-requests/submissions/abc')).toBe(true);
    expect(verify('/api/public/support-requests/admin')).toBe(false);
    expect(verify('/api/public/support-requests/submissions/abc', 'POST')).toBe(
      false,
    );
  });
});

describe('attachments', () => {
  const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255, 254]);

  function capture(response: () => Response) {
    const seen = { url: '', init: {} as Record<string, unknown> };
    const client = createSupportClient({
      baseUrl: 'https://work.example',
      productKey: 'boxbones',
      secret,
      now: () => now * 1000,
      fetch: (async (url: string, init: Record<string, unknown>) => {
        seen.url = url;
        seen.init = init;
        return response();
      }) as unknown as typeof fetch,
    });
    return { seen, client };
  }

  it('signs the exact bytes of an upload and sends the declared type and checksum', async () => {
    const { seen, client } = capture(
      () =>
        new Response(JSON.stringify({ ok: true, attachmentId: 'x' }), {
          status: 200,
        }),
    );
    await client.uploadAttachment(bytes, {
      contentType: 'image/png',
      sha256: 'ab'.repeat(32),
    });
    const headers = seen.init.headers as Record<string, string>;
    expect(seen.url).toBe(
      'https://work.example/api/public/support-requests/attachments',
    );
    expect(seen.init.method).toBe('POST');
    expect(seen.init.body).toBe(bytes);
    expect(headers['content-type']).toBe('image/png');
    expect(headers['x-hv-support-content-sha256']).toBe('ab'.repeat(32));
    const verify = (body: Uint8Array) =>
      verifySupportSignature({
        secrets: [secret],
        method: 'POST',
        pathWithQuery: '/api/public/support-requests/attachments',
        body,
        timestampHeader: headers['x-hv-support-timestamp'],
        signatureHeader: headers['x-hv-support-signature'],
        now: new Date(now * 1000),
      });
    expect(verify(bytes)).toBe(true);
    // A single flipped byte invalidates the signature: it covers the body.
    expect(verify(Uint8Array.from([...bytes.slice(0, -1), 0]))).toBe(false);
  });

  it('transcribes a clip as a signed raw-audio POST and returns the transcript', async () => {
    const { seen, client } = capture(
      () =>
        new Response(JSON.stringify({ ok: true, transcript: 'hello' }), {
          status: 200,
        }),
    );
    const result = await client.transcribe(bytes, {
      contentType: 'audio/webm',
    });
    expect(result).toEqual({ ok: true, transcript: 'hello' });
    const headers = seen.init.headers as Record<string, string>;
    expect(seen.url).toBe(
      'https://work.example/api/public/support-requests/transcribe',
    );
    expect(seen.init.method).toBe('POST');
    expect(seen.init.body).toBe(bytes);
    expect(headers['content-type']).toBe('audio/webm');
    expect(
      verifySupportSignature({
        secrets: [secret],
        method: 'POST',
        pathWithQuery: '/api/public/support-requests/transcribe',
        body: bytes,
        timestampHeader: headers['x-hv-support-timestamp'],
        signatureHeader: headers['x-hv-support-signature'],
        now: new Date(now * 1000),
      }),
    ).toBe(true);
  });

  it('surfaces a spent transcription budget as a 429 with its code', async () => {
    const { client } = capture(
      () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: 'transcription budget exhausted',
          }),
          {
            status: 429,
          },
        ),
    );
    await expect(
      client.transcribe(bytes, { contentType: 'audio/wav' }),
    ).rejects.toMatchObject({
      status: 429,
      code: 'transcription budget exhausted',
    });
  });

  it('downloads an admin attachment through its signed path and returns the bytes', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const { seen, client } = capture(
      () =>
        new Response(bytes, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
    );
    const result = await client.downloadAttachment('SUP-1', id);
    expect(seen.url).toBe(
      `https://work.example/api/public/support-requests/admin/SUP-1/attachments/${id}`,
    );
    expect(result.contentType).toBe('image/png');
    expect([...result.bytes]).toEqual([...bytes]);
    await expect(
      client.downloadAttachment('SUP-1', '../x'),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("surfaces the server's refusal code", async () => {
    const { client } = capture(
      () =>
        new Response(
          JSON.stringify({ ok: false, error: 'unsupported media type' }),
          {
            status: 415,
          },
        ),
    );
    await expect(
      client.uploadAttachment(bytes, { contentType: 'image/png' }),
    ).rejects.toMatchObject({
      status: 415,
      code: 'unsupported media type',
    });
  });
});

describe('support client', () => {
  it('signs requests it sends', async () => {
    const seen = { url: '', headers: {} as Record<string, string> };
    const client = createSupportClient({
      baseUrl: 'https://work.example/',
      productKey: 'boxbones',
      secret,
      now: () => now * 1000,
      fetch: (async (
        url: string,
        init: { headers: Record<string, string> },
      ) => {
        seen.url = url;
        seen.headers = init.headers;
        return new Response(
          JSON.stringify({ ok: true, cases: [], nextCursor: null }),
          {
            status: 200,
          },
        );
      }) as unknown as typeof fetch,
    });
    await client.listCases({ limit: 5 });
    expect(seen.url).toBe(
      'https://work.example/api/public/support-requests/admin?limit=5',
    );
    expect(
      verifySupportSignature({
        secrets: [secret],
        method: 'GET',
        pathWithQuery: '/api/public/support-requests/admin?limit=5',
        timestampHeader: seen.headers['x-hv-support-timestamp'],
        signatureHeader: seen.headers['x-hv-support-signature'],
        now: new Date(now * 1000),
      }),
    ).toBe(true);
  });

  it('signs the encoded path and query of the v2 endpoints', async () => {
    const seen: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
    }> = [];
    const client = createSupportClient({
      baseUrl: 'https://work.example',
      productKey: 'boxbones',
      secret,
      now: () => now * 1000,
      fetch: (async (
        url: string,
        init: {
          method: string;
          headers: Record<string, string>;
          body?: string;
        },
      ) => {
        seen.push({ url, ...init });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const userId = 'guest:a+b@x.y';
    await client.listUserSubmissions(userId, {
      limit: 10,
      since: '2026-01-01T00:00:00.000Z',
    });
    await client.replyToSubmission('sub 1', {
      messageId: 'm1',
      externalUser: { id: userId },
      body: 'hi',
    });
    await client.claimUserSubmissions({
      fromExternalUserId: userId,
      toExternalUser: { id: 'acct-1' },
    });
    await client.getSubmission('sub1', { externalUserId: userId });

    expect(seen.map((s) => s.url.replace('https://work.example', ''))).toEqual([
      '/api/public/support-requests/users/guest%3Aa%2Bb%40x.y/submissions?limit=10&since=2026-01-01T00%3A00%3A00.000Z',
      '/api/public/support-requests/submissions/sub%201/messages',
      '/api/public/support-requests/users/claim',
      '/api/public/support-requests/submissions/sub1?externalUserId=guest%3Aa%2Bb%40x.y',
    ]);
    for (const request of seen) {
      const parsed = new URL(request.url);
      const verify = (pathWithQuery: string) =>
        verifySupportSignature({
          secrets: [secret],
          method: request.method,
          pathWithQuery,
          body: request.body ?? '',
          timestampHeader: request.headers['x-hv-support-timestamp'],
          signatureHeader: request.headers['x-hv-support-signature'],
          now: new Date(now * 1000),
        });
      // The query string is inside the signature: dropping or altering it fails.
      expect(verify(`${parsed.pathname}${parsed.search}`)).toBe(true);
      if (parsed.search) expect(verify(parsed.pathname)).toBe(false);
    }
    // Another user's id in the path is a different signature.
    const first = seen[0];
    expect(
      verifySupportSignature({
        secrets: [secret],
        method: 'GET',
        pathWithQuery: first.url
          .replace('https://work.example', '')
          .replace('guest%3Aa%2Bb%40x.y', 'someone-else'),
        timestampHeader: first.headers['x-hv-support-timestamp'],
        signatureHeader: first.headers['x-hv-support-signature'],
        now: new Date(now * 1000),
      }),
    ).toBe(false);
  });

  it('signs permissive ids as one encoded path segment the server decodes back to the same id', async () => {
    const now = 1_800_000_000;
    const seen: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
    }> = [];
    const client = createSupportClient({
      baseUrl: 'https://work.example',
      productKey: 'boxbones',
      secret,
      now: () => now * 1000,
      fetch: (async (
        url: string,
        init: { method: string; headers: Record<string, string> },
      ) => {
        seen.push({ url, ...init });
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch,
    });
    const ids = [
      'auth0|x',
      'google-oauth2|y',
      'a b',
      'a/b',
      'a#b',
      'a%2Fb',
      'a/../b',
      'é\u{1F600}',
      '100%',
      'a?b=c',
    ];
    for (const id of ids) await client.listUserSubmissions(id);
    expect(seen).toHaveLength(ids.length);
    seen.forEach((request, index) => {
      const parsed = new URL(request.url);
      // Exactly /api/public/support-requests/users/<one segment>/submissions, no query smuggled in.
      const segments = parsed.pathname.split('/');
      expect(segments).toHaveLength(7);
      expect(parsed.search).toBe('');
      expect(parsed.hash).toBe('');
      // The server decodes the route parameter back to the exact id.
      expect(decodeURIComponent(segments[5])).toBe(ids[index]);
      // The signature covers the encoded path as received.
      expect(
        verifySupportSignature({
          secrets: [secret],
          method: 'GET',
          pathWithQuery: `${parsed.pathname}${parsed.search}`,
          timestampHeader: request.headers['x-hv-support-timestamp'],
          signatureHeader: request.headers['x-hv-support-signature'],
          now: new Date(now * 1000),
        }),
      ).toBe(true);
    });
  });

  it('refuses ids that URL normalisation or the server would mangle', async () => {
    const client = createSupportClient({
      baseUrl: 'https://work.example',
      productKey: 'boxbones',
      secret,
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    });
    for (const bad of ['.', '..', 'a\nb', '', 'x'.repeat(201)]) {
      await expect(client.listUserSubmissions(bad)).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        client.claimUserSubmissions({
          fromExternalUserId: bad,
          toExternalUser: { id: 'a' },
        }),
      ).rejects.toMatchObject({ status: 400 });
    }
  });
});
