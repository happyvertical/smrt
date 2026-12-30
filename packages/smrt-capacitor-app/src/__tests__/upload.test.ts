import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeviceFileRef } from '../device.js';
import {
  assertValidCaptureId,
  BROWSER_HASH_LIMIT_BYTES,
  type BrowserUploadQueueOptions,
  type BrowserUploadRecord,
  createBrowserUploadQueue,
  createCapacitorUploadQueue,
  createMemoryUploadRecordStore,
  createUploadQueue,
  createWebStorageUploadRecordStore,
  DEFAULT_UPLOAD_STATUS_WORDS,
  normalizeUploadProtocol,
  type QueuedUpload,
  type QueuedUploadState,
  type SmrtUploadPlugin,
  type UploadProtocol,
  type UploadQueue,
  UploadRejectedError,
  UploadSignedOutError,
  uploadPartCount,
  uploadPartRange,
} from '../upload.js';

const API = 'https://api.example.test';
const BUCKET = 'https://bucket.example.test';
const UPLOAD_ID = 'up/1';
const ENCODED_ID = 'up%2F1';

const PROTOCOL: UploadProtocol = {
  createUrl: `${API}/uploads`,
  statusUrl: `${API}/uploads/{uploadId}`,
  signPartsUrl: `${API}/uploads/{uploadId}/sign`,
  commitUrl: `${API}/uploads/{uploadId}/commit`,
  abortUrl: `${API}/uploads/{uploadId}/abort`,
};

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  json?: Record<string, unknown>;
  bytes?: number[];
  part?: number;
}

function bytesOf(size: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length: size }, (_, i) => (i * 7 + 1) % 251);
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fileRef(
  size: number,
  extra: Partial<DeviceFileRef> = {},
): DeviceFileRef {
  return {
    id: 'file-1',
    uri: 'file:///media/clip.mp4',
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    size,
    createdAt: '2026-01-02T03:04:05.000Z',
    source: 'camera-video',
    ...extra,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** A fake upload API plus bucket, recording every request it sees. */
function makeServer() {
  const server = {
    token: 'tok-1',
    partSize: 4 as unknown,
    uploadId: UPLOAD_ID as unknown,
    status: 'uploading',
    /** Status words answered, one per status check, after a commit. */
    afterCommit: ['verifying', 'complete'],
    commitStatus: 'verifying',
    held: [] as unknown[],
    expiresInSeconds: undefined as number | undefined,
    partHeaders: { 'x-checksum': 'keep-me' } as Record<string, unknown>,
    partUrl: (n: number, round: number) => `${BUCKET}/parts/${n}?sig=${round}`,
    signLimit: Number.POSITIVE_INFINITY,
    stored: new Map<number, number[]>(),
    committed: false,
    signRounds: 0,
    calls: [] as Call[],
    /** Answer a request yourself, or return nothing to let it through. */
    intercept: undefined as
      | ((call: Call) => Response | undefined | Promise<Response | undefined>)
      | undefined,
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const headers = Object.fromEntries(
        Object.entries((init.headers ?? {}) as Record<string, string>).map(
          ([name, value]) => [name.toLowerCase(), value],
        ),
      );
      const call: Call = { method: init.method ?? 'GET', url, headers };
      if (typeof init.body === 'string') call.json = JSON.parse(init.body);
      if (init.body instanceof Blob) {
        call.bytes = [...new Uint8Array(await init.body.arrayBuffer())];
        call.part = Number(new URL(url).pathname.split('/').pop());
      }
      server.calls.push(call);
      expect(init.redirect).toBe('error');
      const answer = await server.intercept?.(call);
      if (answer) return answer;

      if (call.method === 'PUT') {
        server.stored.set(call.part as number, call.bytes as number[]);
        return new Response(null, { status: 200 });
      }
      if (headers.authorization !== `Bearer ${server.token}`) {
        return json({ message: 'who are you' }, 401);
      }
      const path = url.slice(API.length);
      if (call.method === 'POST' && path === '/uploads') {
        return json({
          upload: {
            uploadId: server.uploadId,
            partSize: server.partSize,
            status: server.status,
          },
        });
      }
      if (call.method === 'GET' && path === `/uploads/${ENCODED_ID}`) {
        const status = server.committed
          ? (server.afterCommit.shift() ?? server.status)
          : server.status;
        return json({
          upload: { status },
          receivedParts: [...server.held, ...server.stored.keys()],
        });
      }
      if (path === `/uploads/${ENCODED_ID}/sign`) {
        server.signRounds += 1;
        const asked = (call.json?.parts ?? []) as Array<{ partNumber: number }>;
        return json({
          ...(server.expiresInSeconds === undefined
            ? {}
            : { expiresInSeconds: server.expiresInSeconds }),
          parts: asked.slice(0, server.signLimit).map(({ partNumber }) => ({
            partNumber,
            url: server.partUrl(partNumber, server.signRounds),
            headers: server.partHeaders,
          })),
        });
      }
      if (path === `/uploads/${ENCODED_ID}/commit`) {
        server.committed = true;
        return json({ upload: { status: server.commitStatus } });
      }
      if (path === `/uploads/${ENCODED_ID}/abort`) return json({});
      return json({ message: 'no such route' }, 404);
    }) as typeof fetch,
    of(method: string, suffix: string): Call[] {
      return server.calls.filter(
        (call) => call.method === method && call.url.endsWith(suffix),
      );
    },
    puts(): Call[] {
      return server.calls.filter((call) => call.method === 'PUT');
    },
    signed(): number[][] {
      return server
        .of('POST', '/sign')
        .map((call) =>
          ((call.json?.parts ?? []) as Array<{ partNumber: number }>).map(
            (part) => part.partNumber,
          ),
        );
    },
  };
  return server;
}

function setup(
  size = 18,
  options: Partial<BrowserUploadQueueOptions> & {
    file?: Partial<DeviceFileRef>;
  } = {},
) {
  const { file: fileExtra, ...queueOptions } = options;
  const server = makeServer();
  const content = bytesOf(size);
  const clock = { ms: Date.UTC(2026, 0, 2, 4) };
  const sleeps: number[] = [];
  const tokens = { value: 'tok-1' as string | null, keys: [] as string[] };
  const readFile = vi.fn(async (_ref: DeviceFileRef) => new Blob([content]));
  const queue = createBrowserUploadQueue({
    device: { readFile },
    tokens: {
      get: async (key) => {
        tokens.keys.push(String(key));
        return tokens.value;
      },
    },
    fetch: server.fetch,
    now: () => new Date(clock.ms),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    verifyPollMs: 5,
    verifyPollLimit: 5,
    ...queueOptions,
  });
  return {
    server,
    queue,
    content,
    clock,
    sleeps,
    tokens,
    readFile,
    file: fileRef(size, fileExtra),
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await tick();
}

/** The drain runs on its own; wait until an upload reaches a state. */
async function until(
  queue: UploadQueue,
  id: string,
  state: QueuedUploadState,
): Promise<QueuedUpload> {
  let last: QueuedUpload | undefined;
  for (let i = 0; i < 500; i += 1) {
    last = (await queue.list()).find((upload) => upload.id === id);
    if (last?.state === state) return last;
    await tick();
  }
  throw new Error(
    `Upload ${id} never became ${state}; last seen ${JSON.stringify(last)}`,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('upload protocol rules (#6664)', () => {
  it('fills in defaults and keeps what was given', () => {
    const normalized = normalizeUploadProtocol({
      ...PROTOCOL,
      createFields: { projectId: 'p1', priority: 2, draft: false },
      statuses: { complete: ['ready', 'stored'] },
    });
    expect(normalized).toEqual({
      ...PROTOCOL,
      tokenKey: 'session_token',
      createFields: { projectId: 'p1', priority: 2, draft: false },
      statuses: {
        ...DEFAULT_UPLOAD_STATUS_WORDS,
        complete: ['ready', 'stored'],
      },
    });
    const { abortUrl: _abortUrl, ...withoutAbort } = PROTOCOL;
    expect(
      normalizeUploadProtocol({ ...withoutAbort, tokenKey: 'media_token' }),
    ).toMatchObject({ tokenKey: 'media_token', createFields: {} });
    expect('abortUrl' in normalizeUploadProtocol(withoutAbort)).toBe(false);
    expect(() =>
      normalizeUploadProtocol({ ...withoutAbort, abortUrl: '' }),
    ).toThrow(/abortUrl must contain/u);
  });

  it('refuses http unless insecure URLs are allowed', () => {
    const insecure = Object.fromEntries(
      Object.entries(PROTOCOL).map(([key, value]) => [
        key,
        String(value).replace('https://', 'http://'),
      ]),
    ) as unknown as UploadProtocol;
    expect(() => normalizeUploadProtocol(insecure)).toThrow(
      /createUrl must use https/u,
    );
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        commitUrl: insecure.commitUrl,
      }),
    ).toThrow(/commitUrl must use https/u);
    expect(
      normalizeUploadProtocol(insecure, { allowInsecure: true }).createUrl,
    ).toBe('http://api.example.test/uploads');
    expect(() =>
      normalizeUploadProtocol(
        { ...PROTOCOL, createUrl: 'ftp://api.example.test/uploads' },
        { allowInsecure: true },
      ),
    ).toThrow(/must use https/u);
  });

  it('refuses API URLs that could send the bearer somewhere else', () => {
    const bad = (change: Partial<UploadProtocol>) => () =>
      normalizeUploadProtocol({ ...PROTOCOL, ...change });

    expect(bad({ createUrl: '/uploads' })).toThrow(/not an absolute URL/u);
    expect(
      bad({ statusUrl: 'https://other.example.test/uploads/{uploadId}' }),
    ).toThrow(/statusUrl must share the origin of createUrl/u);
    expect(
      bad({ signPartsUrl: 'https://api.example.test:8443/u/{uploadId}' }),
    ).toThrow(/signPartsUrl must share the origin/u);
    expect(
      bad({ abortUrl: 'https://other.example.test/{uploadId}/abort' }),
    ).toThrow(/abortUrl must share the origin/u);
    expect(
      bad({ createUrl: 'https://user:pass@api.example.test/uploads' }),
    ).toThrow(/createUrl must not carry credentials/u);
    expect(
      bad({ commitUrl: 'https://user@api.example.test/u/{uploadId}' }),
    ).toThrow(/commitUrl must not carry credentials/u);
    expect(bad({ statusUrl: `${API}/uploads/status` })).toThrow(
      /statusUrl must contain \{uploadId\}/u,
    );
    expect(bad({ signPartsUrl: `${API}/uploads/sign` })).toThrow(
      /signPartsUrl must contain/u,
    );
    expect(bad({ commitUrl: undefined as unknown as string })).toThrow(
      /commitUrl must contain/u,
    );
    expect(bad({ abortUrl: `${API}/uploads/abort` })).toThrow(
      /abortUrl must contain/u,
    );
  });

  it('refuses an upload ID placed in the host or the fragment', () => {
    // With the host chosen by the upload ID, the server's answer would pick
    // where the bearer goes.
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        createUrl: 'https://x.example.test/uploads',
        statusUrl: 'https://{uploadId}.example.test/status',
        signPartsUrl: 'https://x.example.test/{uploadId}/sign',
        commitUrl: 'https://x.example.test/{uploadId}/commit',
        abortUrl: undefined,
      }),
    ).toThrow(/statusUrl must/u);
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        createUrl: 'https://smrt-upload-id-probe.example.test/uploads',
        statusUrl: 'https://{uploadId}.example.test/status',
        signPartsUrl: 'https://smrt-upload-id-probe.example.test/{uploadId}/s',
        commitUrl: 'https://smrt-upload-id-probe.example.test/{uploadId}/c',
        abortUrl: undefined,
      }),
    ).toThrow(/statusUrl must share the origin/u);
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        createUrl: 'https://smrt-upload-id-probe.example.test/uploads',
        statusUrl: 'https://{uploadId}.example.test/status/{uploadId}',
        signPartsUrl: 'https://smrt-upload-id-probe.example.test/{uploadId}/s',
        commitUrl: 'https://smrt-upload-id-probe.example.test/{uploadId}/c',
        abortUrl: undefined,
      }),
    ).toThrow(/statusUrl must share the origin/u);
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        commitUrl: `${API}/uploads/commit#{uploadId}`,
      }),
    ).toThrow(/commitUrl must carry \{uploadId\} in its path or query/u);
    expect(
      normalizeUploadProtocol({
        ...PROTOCOL,
        statusUrl: `${API}/status?upload={uploadId}`,
      }).statusUrl,
    ).toBe(`${API}/status?upload={uploadId}`);
  });

  it('refuses bad create fields, status words and token keys', () => {
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        createFields: { nested: {} } as never,
      }),
    ).toThrow(/createFields\.nested/u);
    expect(() =>
      normalizeUploadProtocol({
        ...PROTOCOL,
        statuses: { failed: 'failed' as never },
      }),
    ).toThrow(/statuses\.failed must be a list of words/u);
    expect(() =>
      normalizeUploadProtocol({ ...PROTOCOL, statuses: { verifying: [''] } }),
    ).toThrow(/statuses\.verifying/u);
    expect(() =>
      normalizeUploadProtocol({ ...PROTOCOL, tokenKey: 'bad key!' }),
    ).toThrow(TypeError);
  });

  it('does part arithmetic and checks capture IDs', () => {
    expect(uploadPartCount(18, 4)).toBe(5);
    expect(uploadPartCount(16, 4)).toBe(4);
    expect(uploadPartCount(1, 4)).toBe(1);
    expect(() => uploadPartCount(0, 4)).toThrow(/sizeBytes/u);
    expect(() => uploadPartCount(1.5, 4)).toThrow(/sizeBytes/u);
    expect(() => uploadPartCount(18, 0)).toThrow(/partSize/u);
    expect(() => uploadPartCount(18, Number.NaN)).toThrow(/partSize/u);
    expect(uploadPartRange(18, 4, 1)).toEqual({ start: 0, end: 4 });
    expect(uploadPartRange(18, 4, 5)).toEqual({ start: 16, end: 18 });
    expect(() => uploadPartRange(18, 4, 0)).toThrow(RangeError);
    expect(() => uploadPartRange(18, 4, 6)).toThrow(RangeError);
    expect(() => uploadPartRange(18, 4, 1.5)).toThrow(RangeError);

    expect(assertValidCaptureId('cap_1.a-B')).toBe('cap_1.a-B');
    expect(() => assertValidCaptureId('')).toThrow(TypeError);
    expect(() => assertValidCaptureId('a/b')).toThrow(TypeError);
    expect(() => assertValidCaptureId('a'.repeat(65))).toThrow(TypeError);
    expect(() => assertValidCaptureId(7 as never)).toThrow(TypeError);
    expect(new UploadRejectedError('no').name).toBe('UploadRejectedError');
    expect(new UploadSignedOutError().message).toMatch(/Sign in/u);
  });
});

describe('browser upload queue (#6664)', () => {
  it('sends a file in parts, commits, and polls until the server is done', async () => {
    const { server, queue, content, file, sleeps, tokens } = setup(18);
    server.partHeaders = {
      'x-checksum': 'keep-me',
      Authorization: 'Bearer leaked',
      ' Cookie ': 'session=leaked',
      'Proxy-Authorization': 'leaked',
      Host: 'elsewhere.example.test',
      'x-number': 5,
    };
    const seen: QueuedUpload[] = [];
    const unsubscribe = queue.subscribe((upload) => seen.push(upload));
    queue.subscribe(() => {
      throw new Error('a listener that breaks');
    });

    const queued = await queue.enqueue(
      file,
      { ...PROTOCOL, createFields: { projectId: 'p1' }, tokenKey: 'media' },
      { captureId: 'cap-1' },
    );
    expect(queue.backend).toBe('browser');
    expect(queued).toEqual({
      id: 'cap-1',
      fileId: 'file-1',
      fileName: 'clip.mp4',
      sizeBytes: 18,
      state: 'queued',
      bytesSent: 0,
      partCount: 0,
      partsDone: 0,
      createdAt: '2026-01-02T04:00:00.000Z',
      updatedAt: '2026-01-02T04:00:00.000Z',
    });

    const done = await until(queue, 'cap-1', 'done');
    expect(done).toMatchObject({
      state: 'done',
      uploadId: UPLOAD_ID,
      serverStatus: 'complete',
      bytesSent: 18,
      partCount: 5,
      partsDone: 5,
    });
    expect(done).not.toHaveProperty('protocol');
    expect(done).not.toHaveProperty('file');
    expect(done).not.toHaveProperty('sha256');

    // The create call carries the file's own digest and the extra fields.
    const [create] = server.of('POST', '/uploads');
    expect(create.json).toEqual({
      projectId: 'p1',
      captureId: 'cap-1',
      sha256: await sha256Hex(content),
      sizeBytes: 18,
      contentType: 'video/mp4',
      fileName: 'clip.mp4',
      capturedAt: '2026-01-02T03:04:05.000Z',
    });
    expect(tokens.keys.every((key) => key === 'media')).toBe(true);

    // Parts are signed four at a time, each with its own digest.
    expect(server.signed()).toEqual([[1, 2, 3, 4], [5]]);
    const firstSign = server.of('POST', '/sign')[0].json?.parts as Array<{
      partNumber: number;
      sha256: string;
    }>;
    expect(firstSign[1].sha256).toBe(await sha256Hex(content.slice(4, 8)));

    // Every byte arrives once, in the right part.
    expect(server.puts().map((call) => call.part)).toEqual([1, 2, 3, 4, 5]);
    expect([1, 2, 3, 4, 5].flatMap((n) => server.stored.get(n))).toEqual([
      ...content,
    ]);
    expect(server.stored.get(5)).toHaveLength(2);

    // The bearer goes to the API and never to a part URL.
    for (const call of server.calls) {
      if (call.method === 'PUT') {
        expect(call.url.startsWith(BUCKET)).toBe(true);
        expect(call.headers).toEqual({ 'x-checksum': 'keep-me' });
      } else {
        expect(call.url.startsWith(API)).toBe(true);
        expect(call.headers.authorization).toBe('Bearer tok-1');
      }
    }

    expect(server.of('POST', '/commit')).toHaveLength(1);
    expect(server.of('POST', '/commit')[0].json).toEqual({});
    // Commit answered "verifying"; two status checks later it was complete.
    expect(sleeps).toEqual([5, 5]);
    expect(server.of('POST', '/abort')).toHaveLength(0);

    const states = seen.map((upload) => upload.state);
    expect(states).toContain('sending');
    expect(states).toContain('verifying');
    expect(states.at(-1)).toBe('done');
    expect(seen.map((upload) => upload.partsDone)).toEqual(
      expect.arrayContaining([0, 1, 2, 3, 4, 5]),
    );

    unsubscribe();
    const before = seen.length;
    await queue.remove('cap-1');
    expect(await queue.list()).toEqual([]);
    expect(seen).toHaveLength(before);
  });

  it('never re-sends a part the server already holds', async () => {
    const { server, queue, file } = setup(18);
    // 0 and 99 are not parts of this file; 3 is reported twice.
    server.held = [1, 3, 3, 0, 99, 'x'];
    const seen: QueuedUpload[] = [];
    queue.subscribe((upload) => seen.push(upload));
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    const done = await until(queue, 'cap-1', 'done');

    expect(server.signed()).toEqual([[2, 4, 5]]);
    expect(server.puts().map((call) => call.part)).toEqual([2, 4, 5]);
    expect(done.partsDone).toBe(5);
    // Progress starts from what the server holds, not from zero or beyond.
    const firstCount = seen.find((upload) => upload.state === 'sending');
    expect(seen.find((u) => u.partsDone > 0)).toMatchObject({
      partsDone: 2,
      bytesSent: 8,
    });
    expect(firstCount?.partCount).toBe(5);
  });

  it('commits straight away when every part is held, and stops when already complete', async () => {
    const first = setup(8);
    first.server.held = [1, 2];
    await first.queue.enqueue(first.file, PROTOCOL, { captureId: 'cap-1' });
    await until(first.queue, 'cap-1', 'done');
    expect(first.server.puts()).toHaveLength(0);
    expect(first.server.signed()).toEqual([]);
    expect(first.server.of('POST', '/commit')).toHaveLength(1);

    const second = setup(8);
    second.server.status = 'complete';
    await second.queue.enqueue(second.file, PROTOCOL, { captureId: 'cap-2' });
    const done = await until(second.queue, 'cap-2', 'done');
    expect(done).toMatchObject({ bytesSent: 8, partsDone: 2 });
    expect(second.server.puts()).toHaveLength(0);
    expect(second.server.of('POST', '/commit')).toHaveLength(0);

    // A commit that answers "complete" needs no polling.
    const third = setup(8);
    third.server.commitStatus = 'complete';
    await third.queue.enqueue(third.file, PROTOCOL, { captureId: 'cap-3' });
    await until(third.queue, 'cap-3', 'done');
    expect(third.sleeps).toEqual([]);
  });

  it('signs again when the URLs are close to expiring', async () => {
    const { server, queue, file, clock } = setup(18);
    server.expiresInSeconds = 60;
    // Each part takes 20 s. URLs last 60 s and are dropped 30 s before the
    // end, so the third part of a batch needs a fresh signature.
    server.intercept = (call) => {
      if (call.method === 'PUT') clock.ms += 20_000;
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');

    expect(server.signed()).toEqual([[1, 2, 3, 4], [3, 4], [5]]);
    expect(server.puts().map((call) => call.url)).toEqual([
      `${BUCKET}/parts/1?sig=1`,
      `${BUCKET}/parts/2?sig=1`,
      `${BUCKET}/parts/3?sig=2`,
      `${BUCKET}/parts/4?sig=2`,
      `${BUCKET}/parts/5?sig=3`,
    ]);
  });

  it('uses the default five-minute lifetime when the server names none', async () => {
    const { server, queue, file, clock } = setup(16);
    // 100 s a part: 0, 100 and 200 s are inside 300 - 30; 300 s is not.
    server.intercept = (call) => {
      if (call.method === 'PUT') clock.ms += 100_000;
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');
    expect(server.signed()).toEqual([[1, 2, 3, 4], [4]]);
  });

  it('asks again for parts the server left out, and waits if it never signs one', async () => {
    const some = setup(16);
    some.server.signLimit = 2;
    await some.queue.enqueue(some.file, PROTOCOL, { captureId: 'cap-1' });
    await until(some.queue, 'cap-1', 'done');
    expect(some.server.signed()).toEqual([
      [1, 2, 3, 4],
      [3, 4],
    ]);

    const none = setup(16);
    none.server.signLimit = 0;
    await none.queue.enqueue(none.file, PROTOCOL, { captureId: 'cap-2' });
    const waiting = await until(none.queue, 'cap-2', 'waiting');
    expect(waiting.message).toBe('The server did not sign part 1.');
    expect(none.server.puts()).toHaveLength(0);

    // Entries without a part number or a URL are ignored.
    const junk = setup(4);
    junk.server.intercept = (call) =>
      call.url.endsWith('/sign')
        ? json({ parts: [{ partNumber: 'one', url: 'x' }, { partNumber: 1 }] })
        : undefined;
    await junk.queue.enqueue(junk.file, PROTOCOL, { captureId: 'cap-3' });
    await until(junk.queue, 'cap-3', 'waiting');

    const notAList = setup(4);
    notAList.server.intercept = (call) =>
      call.url.endsWith('/sign') ? json({ parts: 'none' }) : undefined;
    await notAList.queue.enqueue(notAList.file, PROTOCOL, {
      captureId: 'cap-4',
    });
    await until(notAList.queue, 'cap-4', 'waiting');
  });

  it('stops the whole queue when the server refuses the bearer', async () => {
    const { server, queue, file, tokens } = setup(8);
    server.commitStatus = 'complete';
    tokens.value = 'expired';
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-2' });

    const first = await until(queue, 'cap-1', 'needs-sign-in');
    expect(first.message).toBe('Sign in to continue uploading.');
    await settle();
    // One refused call; the second upload was not tried with the same bearer.
    expect(server.calls).toHaveLength(1);
    expect((await queue.list()).map((upload) => upload.state)).toEqual([
      'needs-sign-in',
      'queued',
    ]);

    tokens.value = 'tok-1';
    await queue.resume();
    await until(queue, 'cap-1', 'done');
    await until(queue, 'cap-2', 'done');
    expect((await queue.list())[0].message).toBeUndefined();
  });

  it('asks for sign-in without calling the server when there is no bearer', async () => {
    const { server, queue, file, tokens } = setup(8);
    tokens.value = null;
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'needs-sign-in');
    expect(server.calls).toHaveLength(0);
  });

  it('waits and can be retried after server trouble or a lost connection', async () => {
    for (const [answer, message] of [
      [() => json({}, 503), 'The server answered 503.'],
      [() => json({}, 429), 'The server answered 429.'],
      [() => json({}, 408), 'The server answered 408.'],
      [
        () => {
          // What fetch does when there is no connection.
          throw new TypeError('Failed to fetch');
        },
        'Could not reach the server: Failed to fetch',
      ],
      [
        () => {
          throw 'offline';
        },
        'Could not reach the server: offline',
      ],
    ] as Array<[() => Response, string]>) {
      const { server, queue, file } = setup(8);
      let trouble = true;
      server.intercept = (call) =>
        trouble && call.method === 'GET' ? answer() : undefined;
      await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
      const waiting = await until(queue, 'cap-1', 'waiting');
      expect(waiting.message).toBe(message);
      expect(waiting.uploadId).toBe(UPLOAD_ID);

      trouble = false;
      await queue.retry('cap-1');
      const done = await until(queue, 'cap-1', 'done');
      expect(done.message).toBeUndefined();
    }
  });

  it('waits when storage refuses or drops a part, keeping the parts already sent', async () => {
    for (const fail of [
      () => new Response('expired', { status: 403 }),
      () => {
        throw new TypeError('Failed to fetch');
      },
    ]) {
      const { server, queue, file } = setup(18);
      let trouble = true;
      server.intercept = (call) =>
        trouble && call.part === 3 ? fail() : undefined;
      await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
      const waiting = await until(queue, 'cap-1', 'waiting');
      expect(waiting).toMatchObject({ partsDone: 2, bytesSent: 8 });
      expect(server.of('POST', '/commit')).toHaveLength(0);

      trouble = false;
      await queue.resume();
      await until(queue, 'cap-1', 'done');
      // Parts 1 and 2 went once; the resume asked the server and skipped them.
      expect(server.puts().map((call) => call.part)).toEqual([
        1, 2, 3, 3, 4, 5,
      ]);
      expect(server.signed()).toEqual([
        [1, 2, 3, 4],
        [3, 4, 5],
      ]);
    }
  });

  it('fails for good when the server rejects the upload', async () => {
    const cases: Array<[(s: ReturnType<typeof makeServer>) => void, string]> = [
      [
        (s) => {
          s.intercept = (call) =>
            call.url.endsWith('/uploads')
              ? json({ message: 'File type not allowed' }, 422)
              : undefined;
        },
        'File type not allowed',
      ],
      [
        (s) => {
          s.intercept = (call) =>
            call.url.endsWith('/uploads')
              ? new Response('<html>nope</html>', { status: 400 })
              : undefined;
        },
        'HTTP 400',
      ],
      [
        (s) => {
          s.intercept = (call) =>
            call.url.endsWith('/uploads')
              ? new Response('', { status: 403 })
              : undefined;
        },
        'HTTP 403',
      ],
      [
        (s) => {
          s.intercept = (call) =>
            call.url.endsWith('/uploads') ? json(null) : undefined;
        },
        'The server did not name the upload.',
      ],
      [
        (s) => {
          s.uploadId = '';
        },
        'The server did not name the upload.',
      ],
      [
        (s) => {
          s.partSize = 'big';
        },
        'partSize must be a positive integer.',
      ],
      [
        (s) => {
          s.status = 'aborted';
        },
        'The server could not accept the file.',
      ],
      [
        (s) => {
          s.intercept = (call) =>
            call.method === 'GET'
              ? json({
                  upload: { status: 'failed', message: 'Checksum mismatch' },
                })
              : undefined;
        },
        'Checksum mismatch',
      ],
      [
        (s) => {
          s.partUrl = (n) => `http://bucket.example.test/parts/${n}`;
        },
        'A part URL must use https.',
      ],
      [
        (s) => {
          s.partUrl = (n) => `https://u:p@bucket.example.test/parts/${n}`;
        },
        'A part URL must not carry credentials.',
      ],
    ];
    for (const [arrange, message] of cases) {
      const { server, queue, file } = setup(8);
      arrange(server);
      await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
      const failed = await until(queue, 'cap-1', 'failed');
      expect(failed.message).toBe(message);
      expect(server.puts()).toHaveLength(0);
    }

    // The server can also refuse at commit, after every part arrived.
    const late = setup(8);
    late.server.commitStatus = 'failed';
    await late.queue.enqueue(late.file, PROTOCOL, { captureId: 'cap-1' });
    const failed = await until(late.queue, 'cap-1', 'failed');
    expect(failed.message).toBe('The server could not accept the file.');
    expect(failed.partsDone).toBe(2);
  });

  it('reads a flat answer without an upload wrapper', async () => {
    const { server, queue, file } = setup(8);
    server.intercept = (call) => {
      if (call.url.endsWith('/uploads')) {
        return json({ uploadId: UPLOAD_ID, partSize: 4, status: 'uploading' });
      }
      if (call.method === 'GET') {
        return json({
          status: server.committed ? 'complete' : 'uploading',
          receivedParts: 'none',
        });
      }
      if (call.url.endsWith('/commit')) {
        server.committed = true;
        return json({ status: 'verifying' });
      }
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');
    expect(server.puts()).toHaveLength(2);
  });

  it('allows http part and API URLs only when insecure URLs are allowed', async () => {
    const { server, queue, file } = setup(4, { allowInsecure: true });
    server.partUrl = (n) => `http://bucket.example.test/parts/${n}`;
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');
    expect(server.puts()[0].url).toBe('http://bucket.example.test/parts/1');

    const strict = setup(4);
    await expect(
      strict.queue.enqueue(strict.file, {
        ...PROTOCOL,
        createUrl: 'http://api.example.test/uploads',
      }),
    ).rejects.toThrow(/must use https/u);
    expect(await strict.queue.list()).toEqual([]);
  });

  it('fails when the file changed, is empty, or is too large to hash', async () => {
    const changed = setup(8);
    await changed.queue.enqueue(fileRef(9), PROTOCOL, { captureId: 'cap-1' });
    expect((await until(changed.queue, 'cap-1', 'failed')).message).toBe(
      'The file changed after it was queued.',
    );
    expect(changed.server.calls).toHaveLength(0);

    const empty = setup(0);
    await empty.queue.enqueue(empty.file, PROTOCOL, { captureId: 'cap-2' });
    expect((await until(empty.queue, 'cap-2', 'failed')).message).toBe(
      'sizeBytes must be a positive integer.',
    );

    const huge = setup(8);
    const size = BROWSER_HASH_LIMIT_BYTES + 1;
    huge.readFile.mockResolvedValue({ size } as Blob);
    await huge.queue.enqueue(fileRef(size), PROTOCOL, { captureId: 'cap-3' });
    expect((await until(huge.queue, 'cap-3', 'failed')).message).toBe(
      'This file is too large to send from a browser.',
    );
    expect(huge.server.calls).toHaveLength(0);

    // A file that cannot be read yet is tried again later.
    const missing = setup(8);
    missing.readFile.mockRejectedValueOnce('not there');
    await missing.queue.enqueue(missing.file, PROTOCOL, {
      captureId: 'cap-4',
    });
    expect((await until(missing.queue, 'cap-4', 'waiting')).message).toBe(
      'not there',
    );
    await missing.queue.resume();
    await until(missing.queue, 'cap-4', 'done');
  });

  it("uses the file reference's digest instead of hashing again", async () => {
    const digest = 'AB'.repeat(32);
    const { server, queue, file } = setup(8, { file: { sha256: digest } });
    await queue.enqueue(file, PROTOCOL, {
      captureId: 'cap-1',
      capturedAt: '2025-12-31T23:59:59.000Z',
    });
    await until(queue, 'cap-1', 'done');
    expect(server.of('POST', '/uploads')[0].json).toMatchObject({
      sha256: digest.toLowerCase(),
      capturedAt: '2025-12-31T23:59:59.000Z',
    });

    await expect(
      queue.enqueue(fileRef(8, { sha256: 'not-hex' }), PROTOCOL, {
        captureId: 'cap-2',
      }),
    ).rejects.toThrow(/invalid SHA-256/u);
    await expect(
      queue.enqueue(file, PROTOCOL, { captureId: 'no/slash' }),
    ).rejects.toThrow(/Invalid capture ID/u);
  });

  it('treats a capture ID as the idempotency key and makes one when none is given', async () => {
    const { server, queue, file } = setup(8);
    const first = await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    const again = await queue.enqueue(fileRef(99), PROTOCOL, {
      captureId: 'cap-1',
    });
    expect(again.id).toBe(first.id);
    expect(again.sizeBytes).toBe(8);
    await until(queue, 'cap-1', 'done');
    expect(server.of('POST', '/uploads')).toHaveLength(1);

    const generated = await queue.enqueue(file, PROTOCOL);
    expect(generated.id).toMatch(/^[A-Za-z0-9._-]{1,64}$/u);
    expect(generated.id).not.toBe('cap-1');
    expect(await queue.list()).toHaveLength(2);
  });

  it('keeps both uploads when two are queued before the store has loaded', async () => {
    const backing = createMemoryUploadRecordStore();
    let loads = 0;
    const slow = {
      load: async () => {
        loads += 1;
        await tick();
        return backing.load();
      },
      save: backing.save,
    };
    const { server, queue, file } = setup(8, { store: slow });
    server.commitStatus = 'complete';
    await Promise.all([
      queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' }),
      queue.enqueue(file, PROTOCOL, { captureId: 'cap-2' }),
      queue.resume(),
    ]);
    expect(loads).toBe(1);
    await until(queue, 'cap-1', 'done');
    await until(queue, 'cap-2', 'done');
    expect((await backing.load()).map((record) => record.id)).toEqual([
      'cap-1',
      'cap-2',
    ]);
  });

  it('tries the record store again after a failed load', async () => {
    const backing = createMemoryUploadRecordStore();
    let broken = true;
    const store = {
      load: async () => {
        if (broken) throw new Error('storage not ready');
        return backing.load();
      },
      save: backing.save,
    };
    const { queue, file } = setup(8, { store });
    await expect(queue.list()).rejects.toThrow('storage not ready');
    await expect(
      queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' }),
    ).rejects.toThrow('storage not ready');
    broken = false;
    expect(await queue.list()).toEqual([]);
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');
  });

  it('cancels mid-send: no more parts, no commit, and the server is told', async () => {
    const { server, queue, file } = setup(18);
    let cancelling: Promise<void> | undefined;
    server.intercept = (call) => {
      if (call.part === 2) cancelling = queue.cancel('cap-1');
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'cancelled');
    await cancelling;
    await settle();

    expect(server.puts().map((call) => call.part)).toEqual([1, 2]);
    expect(server.of('POST', '/commit')).toHaveLength(0);
    const aborts = server.of('POST', '/abort');
    expect(aborts).toHaveLength(1);
    expect(aborts[0].url).toBe(`${API}/uploads/${ENCODED_ID}/abort`);
    expect(aborts[0].headers.authorization).toBe('Bearer tok-1');
    expect((await queue.list())[0].state).toBe('cancelled');

    // Cancelled is final: neither retry nor resume starts it again.
    const calls = server.calls.length;
    await queue.retry('cap-1');
    await queue.resume();
    await settle();
    expect(server.calls).toHaveLength(calls);
    expect((await queue.list())[0].state).toBe('cancelled');

    await queue.remove('cap-1');
    expect(await queue.list()).toEqual([]);
  });

  it('stays cancelled when cancel arrives while the create call is in flight', async () => {
    const { server, queue, file } = setup(8);
    let cancelling: Promise<void> | undefined;
    server.intercept = (call) => {
      if (call.url.endsWith('/uploads')) cancelling = queue.cancel('cap-1');
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'cancelled');
    await cancelling;
    await settle();

    // cancel() could not name the upload yet, so the send drops it itself.
    expect(server.of('POST', '/abort')).toHaveLength(1);
    expect(server.of('GET', `/uploads/${ENCODED_ID}`)).toHaveLength(0);
    expect(server.puts()).toHaveLength(0);
    expect((await queue.list())[0].state).toBe('cancelled');
  });

  it('sends no part when cancel arrives while parts are being signed', async () => {
    const { server, queue, file } = setup(8);
    let cancelling: Promise<void> | undefined;
    server.intercept = (call) => {
      if (call.url.endsWith('/sign')) cancelling = queue.cancel('cap-1');
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'cancelled');
    await cancelling;
    await settle();
    expect(server.puts()).toHaveLength(0);
  });

  it('cuts the part in flight on cancel and goes on to the next upload', async () => {
    const { server, queue, file } = setup(8);
    const realFetch = server.fetch;
    let signal: AbortSignal | undefined;
    const fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
      if (init.method === 'PUT' && !signal) {
        // A part that never finishes unless it is aborted.
        signal = init.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        });
      }
      return realFetch(input, init);
    }) as typeof globalThis.fetch;
    const hung = createBrowserUploadQueue({
      device: { readFile: async () => new Blob([bytesOf(8)]) },
      tokens: { get: async () => server.token },
      fetch,
      sleep: async () => undefined,
    });
    void queue;
    await hung.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    for (let i = 0; i < 50 && !signal; i += 1) await tick();
    expect(signal?.aborted).toBe(false);
    await hung.cancel('cap-1');
    expect(signal?.aborted).toBe(true);
    await settle();
    expect((await hung.list())[0].state).toBe('cancelled');
  });

  it('stays cancelled whatever the request in flight answers', async () => {
    const stages: Array<[(call: Call) => boolean, Response | undefined]> = [
      // The status check fails after the cancel: no retry loop, no "waiting".
      [(call) => call.method === 'GET', json({}, 503)],
      [(call) => call.method === 'GET', undefined],
      [(call) => call.url.endsWith('/sign'), undefined],
      // The commit succeeds after the cancel: the cancel still stands.
      [(call) => call.url.endsWith('/commit'), undefined],
      [(call) => call.url.endsWith('/commit'), json({}, 500)],
    ];
    for (const [matches, answer] of stages) {
      const { server, queue, file } = setup(8);
      let cancelling: Promise<void> | undefined;
      server.intercept = (call) => {
        if (!matches(call) || cancelling) return undefined;
        cancelling = queue.cancel('cap-1');
        return answer;
      };
      await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
      await until(queue, 'cap-1', 'cancelled');
      await cancelling;
      await settle();
      expect((await queue.list())[0].state).toBe('cancelled');
      expect(server.of('POST', '/abort')).toHaveLength(1);
      const calls = server.calls.length;
      await settle();
      expect(server.calls).toHaveLength(calls);
    }
  });

  it('stops polling when cancelled while the server verifies', async () => {
    const { server, queue, file } = setup(8, {
      sleep: async () => {
        await queue.cancel('cap-1');
      },
    });
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'cancelled');
    await settle();
    expect(server.of('GET', `/uploads/${ENCODED_ID}`)).toHaveLength(1);
    expect((await queue.list())[0].state).toBe('cancelled');

    // Cancelled during the status check itself.
    const during = setup(8);
    let cancelling: Promise<void> | undefined;
    during.server.intercept = (call) => {
      if (call.method === 'GET' && during.server.committed) {
        cancelling ??= during.queue.cancel('cap-2');
      }
      return undefined;
    };
    await during.queue.enqueue(during.file, PROTOCOL, { captureId: 'cap-2' });
    await until(during.queue, 'cap-2', 'cancelled');
    await cancelling;
    await settle();
    expect((await during.queue.list())[0].state).toBe('cancelled');
  });

  it('cancels quietly without an abort URL, a bearer, or a server upload', async () => {
    const { abortUrl: _abortUrl, ...noAbort } = PROTOCOL;
    const { server, queue, file, tokens } = setup(8);
    server.intercept = (call) =>
      call.url.endsWith('/uploads') ? json({}, 500) : undefined;
    await queue.enqueue(file, noAbort, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'waiting');
    // Never created on the server: nothing to abort.
    await queue.cancel('cap-1');
    expect((await queue.list())[0].state).toBe('cancelled');

    // Created, but the protocol has no abort URL.
    const second = setup(18);
    let cancelling: Promise<void> | undefined;
    second.server.intercept = (call) => {
      if (call.part === 1) cancelling = second.queue.cancel('cap-2');
      return undefined;
    };
    await second.queue.enqueue(second.file, noAbort, { captureId: 'cap-2' });
    await until(second.queue, 'cap-2', 'cancelled');
    await cancelling;
    expect(second.server.of('POST', '/abort')).toHaveLength(0);

    // The abort call is best effort: a refused bearer does not undo the cancel.
    const third = setup(18);
    third.server.intercept = (call) =>
      call.part === 3 ? json({}, 500) : undefined;
    await third.queue.enqueue(third.file, PROTOCOL, { captureId: 'cap-3' });
    await until(third.queue, 'cap-3', 'waiting');
    third.tokens.value = null;
    await third.queue.cancel('cap-3');
    expect((await third.queue.list())[0].state).toBe('cancelled');
    expect(third.server.of('POST', '/abort')).toHaveLength(0);

    await queue.cancel('unknown');
    await queue.retry('unknown');
    await queue.remove('unknown');
    expect(tokens.value).toBe('tok-1');
  });

  it('leaves done uploads alone and only forgets finished ones', async () => {
    const { server, queue, file } = setup(8);
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');
    const calls = server.calls.length;
    await queue.cancel('cap-1');
    await queue.retry('cap-1');
    await queue.resume();
    await settle();
    expect(server.calls).toHaveLength(calls);
    expect((await queue.list())[0].state).toBe('done');

    // A waiting upload is not forgotten by remove().
    server.intercept = () => json({}, 500);
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-2' });
    await until(queue, 'cap-2', 'waiting');
    await queue.remove('cap-2');
    expect(await queue.list()).toHaveLength(2);

    // A failed one can be retried from the start.
    server.intercept = () => json({ message: 'no' }, 400);
    await queue.retry('cap-2');
    await until(queue, 'cap-2', 'failed');
    server.intercept = undefined;
    server.committed = false;
    server.afterCommit = ['complete'];
    await queue.retry('cap-2');
    await until(queue, 'cap-2', 'done');
  });

  it('leaves a slow verification for the next resume', async () => {
    const { server, queue, file, sleeps } = setup(8, { verifyPollLimit: 2 });
    server.afterCommit = ['verifying', 'verifying', 'verifying', 'complete'];
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    const verifying = await until(queue, 'cap-1', 'verifying');
    await settle();
    expect(sleeps).toEqual([5, 5]);
    expect(verifying.serverStatus).toBe('verifying');
    expect((await queue.list())[0].state).toBe('verifying');

    // The resume finds the upload verifying and only polls: no parts, no
    // second commit.
    server.status = 'verifying';
    await queue.resume();
    await until(queue, 'cap-1', 'done');
    expect(server.puts()).toHaveLength(2);
    expect(server.of('POST', '/commit')).toHaveLength(1);
    expect(server.of('POST', '/uploads')).toHaveLength(2);
  });

  it('does not disturb the upload being sent when resume or retry is called', async () => {
    const { server, queue, file } = setup(18);
    const seen: QueuedUploadState[] = [];
    queue.subscribe((upload) => seen.push(upload.state));
    let poked: Promise<unknown> | undefined;
    server.intercept = (call) => {
      if (call.part === 2) {
        poked = Promise.all([queue.resume(), queue.retry('cap-1')]);
      }
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await until(queue, 'cap-1', 'done');
    await poked;
    expect(seen.slice(seen.indexOf('sending'))).not.toContain('queued');
    expect(server.of('POST', '/uploads')).toHaveLength(1);
    expect(server.puts()).toHaveLength(5);
  });

  it('uses the given status words', async () => {
    const { server, queue, file } = setup(8);
    server.status = 'open';
    server.commitStatus = 'checking';
    server.afterCommit = ['checking', 'stored'];
    await queue.enqueue(
      file,
      {
        ...PROTOCOL,
        statuses: {
          uploading: ['open'],
          verifying: ['checking'],
          complete: ['stored'],
          failed: ['rejected'],
        },
      },
      { captureId: 'cap-1' },
    );
    const done = await until(queue, 'cap-1', 'done');
    expect(done.serverStatus).toBe('stored');
  });

  it('uses the global fetch, a real clock and a real timer by default', async () => {
    const server = makeServer();
    server.afterCommit = ['complete'];
    vi.stubGlobal('fetch', server.fetch);
    const content = bytesOf(4);
    const queue = createUploadQueue({
      device: { readFile: async () => new Blob([content]) },
      tokens: { get: async () => 'tok-1' },
      verifyPollMs: 1,
    });
    expect(queue.backend).toBe('browser');
    const queued = await queue.enqueue(fileRef(4), PROTOCOL);
    const done = await until(queue, queued.id, 'done');
    expect(Date.parse(done.updatedAt)).toBeGreaterThan(Date.UTC(2026, 0, 1));
  });

  it('carries on after the record store fails', async () => {
    const backing = createMemoryUploadRecordStore();
    let failing = false;
    const store = {
      load: backing.load,
      save: async (records: BrowserUploadRecord[]) => {
        if (failing) throw new Error('disk full');
        await backing.save(records);
      },
    };
    const { server, queue, file } = setup(8, { store });
    server.intercept = (call) => {
      if (call.url.endsWith('/uploads')) failing = true;
      return undefined;
    };
    await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' });
    await settle(10);
    // Nothing could be recorded, so the send stopped; it did not crash.
    expect(server.puts()).toHaveLength(0);

    failing = false;
    server.intercept = undefined;
    await queue.resume();
    await until(queue, 'cap-1', 'done');
  });
});

describe('upload record stores (#6664)', () => {
  function fakeStorage() {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
    };
  }

  it('keeps the queue between page loads and picks up where it stopped', async () => {
    const storage = fakeStorage();
    const first = setup(18, {
      store: createWebStorageUploadRecordStore(storage),
    });
    first.server.intercept = (call) =>
      call.part === 3 ? json({}, 500) : undefined;
    await first.queue.enqueue(first.file, PROTOCOL, { captureId: 'cap-1' });
    await until(first.queue, 'cap-1', 'waiting');

    const saved = JSON.parse(storage.data.get('smrt.uploadQueue.v1') ?? '');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: 'cap-1',
      state: 'waiting',
      uploadId: UPLOAD_ID,
      partSize: 4,
    });
    // The bearer is never written to the store.
    expect(storage.data.get('smrt.uploadQueue.v1')).not.toContain('tok-1');

    // A new page: same storage, same server, a fresh queue.
    const second = setup(18, {
      store: createWebStorageUploadRecordStore(storage),
    });
    second.server.held = [1, 2];
    expect((await second.queue.list())[0].state).toBe('waiting');
    await second.queue.resume();
    await until(second.queue, 'cap-1', 'done');
    expect(second.server.puts().map((call) => call.part)).toEqual([3, 4, 5]);

    // A custom key keeps a second queue apart.
    const other = createWebStorageUploadRecordStore(storage, 'other.queue');
    expect(await other.load()).toEqual([]);
    await other.save([]);
    expect(storage.data.get('other.queue')).toBe('[]');
  });

  it('falls back to memory when Web Storage throws', async () => {
    const record = { id: 'cap-1', state: 'queued' } as BrowserUploadRecord;

    const unreadable = createWebStorageUploadRecordStore({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(await unreadable.load()).toEqual([]);
    await unreadable.save([record]);
    expect(await unreadable.load()).toEqual([record]);

    const storage = fakeStorage();
    let full = false;
    const quota = createWebStorageUploadRecordStore({
      getItem: storage.getItem,
      setItem: (key, value) => {
        if (full) throw new Error('quota');
        storage.setItem(key, value);
      },
    });
    await quota.save([record]);
    expect(await quota.load()).toEqual([record]);
    full = true;
    const next = { ...record, state: 'waiting' } as BrowserUploadRecord;
    await quota.save([next]);
    // The newer list lives in memory; the stale stored one is not read back.
    expect(await quota.load()).toEqual([next]);
    await quota.save([]);
    expect(await quota.load()).toEqual([]);

    storage.data.set('smrt.uploadQueue.v1', '{"not":"a list"}');
    expect(await createWebStorageUploadRecordStore(storage).load()).toEqual([]);
    storage.data.set('smrt.uploadQueue.v1', 'not json');
    expect(await createWebStorageUploadRecordStore(storage).load()).toEqual([]);
  });

  it('hands out copies from the memory store', async () => {
    const store = createMemoryUploadRecordStore();
    const record = { id: 'cap-1', state: 'queued' } as BrowserUploadRecord;
    await store.save([record]);
    const loaded = await store.load();
    expect(loaded).toEqual([record]);
    expect(loaded[0]).not.toBe(record);
  });
});

describe('native upload queue wrapper (#6664)', () => {
  function fakePlugin() {
    const upload = { id: 'cap-1', state: 'queued' } as QueuedUpload;
    let listener: ((event: { upload: QueuedUpload }) => void) | undefined;
    const handle = { remove: vi.fn(async () => undefined) };
    const plugin = {
      enqueue: vi.fn(async () => ({ upload })),
      list: vi.fn(async () => ({ uploads: [upload] })),
      resume: vi.fn(async () => undefined),
      retry: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      addListener: vi.fn((_event: 'uploadChanged', fn: typeof listener) => {
        listener = fn;
        return handle;
      }),
    };
    return {
      plugin: plugin as typeof plugin & SmrtUploadPlugin,
      upload,
      handle,
      emit: (next: QueuedUpload) => listener?.({ upload: next }),
    };
  }

  it('passes a checked protocol and a file reference, never bytes', async () => {
    const { plugin, upload } = fakePlugin();
    const queue = createCapacitorUploadQueue(plugin);
    expect(queue.backend).toBe('native');

    const file = fileRef(8, { sha256: 'AB'.repeat(32) });
    expect(await queue.enqueue(file, PROTOCOL, { captureId: 'cap-1' })).toBe(
      upload,
    );
    expect(plugin.enqueue).toHaveBeenCalledWith({
      fileId: 'file-1',
      fileName: 'clip.mp4',
      contentType: 'video/mp4',
      captureId: 'cap-1',
      capturedAt: '2026-01-02T03:04:05.000Z',
      sha256: 'ab'.repeat(32),
      protocol: normalizeUploadProtocol(PROTOCOL),
    });

    await queue.enqueue(fileRef(8), PROTOCOL, {
      capturedAt: '2025-01-01T00:00:00.000Z',
    });
    const second = plugin.enqueue.mock.calls[1] as unknown as [
      { captureId: string; capturedAt: string; sha256?: string },
    ];
    expect(second[0].captureId).toMatch(/^[A-Za-z0-9._-]{1,64}$/u);
    expect(second[0].capturedAt).toBe('2025-01-01T00:00:00.000Z');
    expect(second[0]).not.toHaveProperty('sha256');

    await expect(
      queue.enqueue(file, { ...PROTOCOL, statusUrl: `${API}/status` }),
    ).rejects.toThrow(/statusUrl must contain/u);
    await expect(
      queue.enqueue(file, PROTOCOL, { captureId: 'bad id' }),
    ).rejects.toThrow(/Invalid capture ID/u);
    expect(plugin.enqueue).toHaveBeenCalledTimes(2);

    expect(await queue.list()).toEqual([upload]);
    await queue.resume();
    await queue.retry('cap-1');
    await queue.cancel('cap-1');
    await queue.remove('cap-1');
    expect(plugin.resume).toHaveBeenCalledTimes(1);
    expect(plugin.retry).toHaveBeenCalledWith({ id: 'cap-1' });
    expect(plugin.cancel).toHaveBeenCalledWith({ id: 'cap-1' });
    expect(plugin.remove).toHaveBeenCalledWith({ id: 'cap-1' });
    expect(() => queue.retry('../x')).toThrow(TypeError);
    expect(() => queue.cancel('')).toThrow(TypeError);
    expect(() => queue.remove('a b')).toThrow(TypeError);
  });

  it('shares one native listener between subscribers and drops it with the last', async () => {
    const { plugin, upload, handle, emit } = fakePlugin();
    const queue = createCapacitorUploadQueue(plugin);
    const first: QueuedUpload[] = [];
    const second: QueuedUpload[] = [];
    const stopFirst = queue.subscribe((next) => first.push(next));
    const stopSecond = queue.subscribe((next) => second.push(next));
    expect(plugin.addListener).toHaveBeenCalledTimes(1);

    emit(upload);
    expect(first).toEqual([upload]);
    expect(second).toEqual([upload]);

    stopFirst();
    emit(upload);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
    expect(handle.remove).not.toHaveBeenCalled();

    stopSecond();
    stopSecond();
    await settle(1);
    expect(handle.remove).toHaveBeenCalledTimes(1);

    // Subscribing again attaches a new native listener.
    queue.subscribe(() => undefined);
    expect(plugin.addListener).toHaveBeenCalledTimes(2);
  });

  it('works with a plugin that has no events', () => {
    const { plugin } = fakePlugin();
    const { addListener: _addListener, ...silent } = plugin;
    const queue = createCapacitorUploadQueue(silent);
    const stop = queue.subscribe(() => undefined);
    expect(() => stop()).not.toThrow();
  });

  it('makes a capture ID without randomUUID, and without crypto at all', async () => {
    const { plugin } = fakePlugin();
    const queue = createCapacitorUploadQueue(plugin);
    const ids = async (): Promise<string[]> => {
      plugin.enqueue.mockClear();
      await queue.enqueue(fileRef(8), PROTOCOL);
      await queue.enqueue(fileRef(8), PROTOCOL);
      return (
        plugin.enqueue.mock.calls as unknown as Array<[{ captureId: string }]>
      ).map(([options]) => options.captureId);
    };

    const real = globalThis.crypto;
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array<ArrayBuffer>) =>
        real.getRandomValues(bytes),
    });
    const [a, b] = await ids();
    expect(a).toMatch(/^[0-9a-f]{32}$/u);
    expect(a).not.toBe(b);

    vi.stubGlobal('crypto', undefined);
    const [c, d] = await ids();
    expect(c).toMatch(/^capture-\d+-[a-z0-9]+$/u);
    expect(c).not.toBe(d);
  });
});

describe('createUploadQueue (#6664)', () => {
  const options: BrowserUploadQueueOptions = {
    device: { readFile: async () => new Blob([]) },
    tokens: { get: async () => null },
    fetch: (async () => json({})) as typeof fetch,
  };
  const plugin = { enqueue: async () => undefined } as never;

  it('uses a given plugin', () => {
    expect(createUploadQueue({ ...options, plugin }).backend).toBe('native');
  });

  it('finds the SmrtUpload plugin inside a native Capacitor shell', () => {
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      Plugins: { SmrtUpload: plugin },
    });
    expect(createUploadQueue(options).backend).toBe('native');
  });

  it('falls back to the browser queue everywhere else', () => {
    expect(createUploadQueue(options).backend).toBe('browser');

    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => false,
      Plugins: { SmrtUpload: plugin },
    });
    expect(createUploadQueue(options).backend).toBe('browser');

    vi.stubGlobal('Capacitor', { Plugins: { SmrtUpload: plugin } });
    expect(createUploadQueue(options).backend).toBe('browser');

    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    expect(createUploadQueue(options).backend).toBe('browser');

    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      Plugins: { SmrtUpload: { enqueue: 'not a function' } },
    });
    expect(createUploadQueue(options).backend).toBe('browser');
  });
});
