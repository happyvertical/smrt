// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryTokenStore, createSupportApi } from './api.js';

const guestHeader = 'x-support-guest-token';
const voiceNote = { mimeType: 'audio/webm', base64: 'QUJD' };
const report = { category: 'bug' as const, description: '', voiceNote };

afterEach(() => vi.unstubAllGlobals());

describe('browser support API identity', () => {
  it('shares guest renewal across a report and history opened before it returns', async () => {
    const started = Promise.withResolvers<void>();
    const mint = Promise.withResolvers<void>();
    const authenticated: string[] = [];
    let minted = 0;
    const fetchFn: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/guest-session')) {
        const guestToken = `guest-token-${++minted}`;
        started.resolve();
        await mint.promise;
        return Response.json({ guestToken });
      }
      const token = new Headers(init?.headers).get(guestHeader);
      if (!token) return Response.json({}, { status: 401 });
      authenticated.push(token);
      return Response.json({ ok: true });
    };
    const api = createSupportApi({
      fetch: fetchFn,
      tokenStore: createMemoryTokenStore(),
    });
    const results = Promise.all([api.submit(report), api.list()]);
    await started.promise;
    mint.resolve();
    await results;
    expect(minted).toBe(1);
    expect(authenticated).toEqual(['guest-token-1', 'guest-token-1']);
  });

  it('reuses a newer guest token after a delayed 401 from an earlier token', async () => {
    const delayedStarted = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<void>();
    const store = createMemoryTokenStore();
    store.set('expired');
    let minted = 0;
    const fetchFn: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/guest-session')) {
        return Response.json({ guestToken: `replacement-${++minted}` });
      }
      if (new Headers(init?.headers).get(guestHeader) === 'expired') {
        if (String(input).endsWith('/first-case')) {
          delayedStarted.resolve();
          await delayed.promise;
        }
        return Response.json({}, { status: 401 });
      }
      return Response.json({ ok: true });
    };
    const api = createSupportApi({ fetch: fetchFn, tokenStore: store });
    const first = api.get('first-case');
    await delayedStarted.promise;
    await api.list();
    delayed.resolve();
    await first;
    expect(minted).toBe(1);
    expect(store.get()).toBe('replacement-1');
  });

  it('shares renewal across independently created default clients for a route', async () => {
    const basePath = '/standalone/support';
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, token: string) => storage.set(key, token),
      removeItem: (key: string) => storage.delete(key),
    });
    const delayedStarted = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<void>();
    const authenticated: string[] = [];
    let minted = 0;
    let expiredToken: string | undefined;
    const fetchFn: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/guest-session')) {
        return Response.json({ guestToken: `replacement-${++minted}` });
      }
      const token = new Headers(init?.headers).get(guestHeader);
      if (!token || token === expiredToken) {
        if (init?.method === 'POST') {
          delayedStarted.resolve();
          await delayed.promise;
        }
        return Response.json({}, { status: 401 });
      }
      authenticated.push(token);
      return Response.json({ ok: true });
    };
    const reportClient = createSupportApi({ basePath, fetch: fetchFn });
    await reportClient.list();
    expiredToken = 'replacement-1';
    const historyClient = createSupportApi({ basePath, fetch: fetchFn });
    const post = reportClient.submit(report);
    await delayedStarted.promise;
    await historyClient.list();
    delayed.resolve();
    await post;
    expect(minted).toBe(2);
    expect(authenticated).toEqual([
      'replacement-1',
      'replacement-2',
      'replacement-2',
    ]);
    expect(localStorage.getItem(`support-guest-token:${basePath}`)).toBe(
      'replacement-2',
    );
  });

  it('retains a token already read from storage if reads become blocked, and honors a clear', async () => {
    const basePath = '/memory-fallback/support';
    let token: string | null = 'already-authenticated';
    let storageBlocked = false;
    vi.stubGlobal('localStorage', {
      getItem: () => {
        if (storageBlocked) throw new Error('Storage blocked');
        return token;
      },
    });
    const requests: Array<string | null> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const guest = new Headers(init?.headers).get(guestHeader);
      requests.push(guest);
      if (String(input).endsWith('/guest-session')) {
        throw new Error('A working guest session must not be renewed');
      }
      if (String(input).endsWith('/requests') && guest !== token) {
        return Response.json({}, { status: 401 });
      }
      return Response.json({ ok: true });
    };
    const reportClient = createSupportApi({ basePath, fetch: fetchFn });
    const historyClient = createSupportApi({ basePath, fetch: fetchFn });
    await reportClient.list();
    storageBlocked = true;
    await historyClient.list();
    expect(requests).toEqual([
      'already-authenticated',
      'already-authenticated',
    ]);

    storageBlocked = false;
    token = null;
    await reportClient.status();
    storageBlocked = true;
    await historyClient.status();
    expect(requests.slice(2)).toEqual([null, null]);
  });
});

describe('browser support API send retries', () => {
  it.each([
    'submissionId',
    'messageId',
  ] as const)('honors a caller-supplied %s on an explicit retry', async (field) => {
    const committed = new Set<string>();
    const attempts: string[] = [];
    const fetchFn: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, string>;
      const id = body[field];
      if (!id) throw new Error('Expected write ID');
      attempts.push(id);
      committed.add(id);
      if (attempts.length === 1)
        throw new TypeError('Connection lost after commit');
      return Response.json({ ok: true });
    };
    const api = createSupportApi({ fetch: fetchFn, allowGuest: false });
    const send = (id?: string) =>
      field === 'submissionId'
        ? api.submit({ ...report, submissionId: id })
        : api.replyWithVoice?.('first-case', '', voiceNote, id);
    const retryId = 'draft-write-id';
    await expect(send(retryId)).rejects.toThrow('Connection lost after commit');
    await send(retryId);
    expect(attempts[1]).toBe(attempts[0]);
    expect(committed.size).toBe(1);
    await send();
    expect(attempts[2]).not.toBe(attempts[1]);
    expect(committed.size).toBe(2);
  });

  it('uses distinct IDs when two identical replies are sent independently', async () => {
    const release = Promise.withResolvers<void>();
    const attempts: string[] = [];
    const fetchFn: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { messageId: string };
      attempts.push(body.messageId);
      await release.promise;
      return Response.json({ ok: true });
    };
    const api = createSupportApi({ fetch: fetchFn, allowGuest: false });
    const first = api.reply('first-case', 'The same text');
    const second = api.reply('first-case', 'The same text');
    release.resolve();
    await Promise.all([first, second]);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).not.toBe(attempts[0]);
  });
});
