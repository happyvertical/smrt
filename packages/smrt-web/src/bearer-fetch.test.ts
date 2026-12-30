import 'fake-indexeddb/auto';

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BearerAuthPausedError,
  bearerErrorToOutboxResult,
  createBearerFetch,
  isBearerAuthPausedError,
  isSignedOutResponse,
} from './bearer-fetch.js';
import type { DurableStoreKey } from './durable-store.js';
import {
  type OfflineCommandQueue,
  offlineCommandQueue,
  type SyncStateEvent,
} from './offline.js';

let nsCounter = 0;
function uniqueKey(): DurableStoreKey {
  nsCounter += 1;
  return {
    apiBase: 'https://api.example.test',
    manifestHash: `bearer-${nsCounter}-${Math.random().toString(36).slice(2)}`,
  };
}

async function waitFor(predicate: () => boolean, tries = 300): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  if (!predicate()) throw new Error('waitFor: predicate never became true');
}

const disposers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
});

describe('createBearerFetch (#6569)', () => {
  it('attaches Authorization: Bearer, defaults credentials to omit, and resolves relative paths against baseUrl', async () => {
    const fetchFn = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const apiFetch = createBearerFetch({
      baseUrl: 'https://api.example.test/',
      getToken: async () => 'tok-123',
      fetchFn,
    });

    const response = await apiFetch('/api/mobile/items', {
      method: 'POST',
      headers: { 'x-client': 'bundled' },
      body: JSON.stringify({ name: 'field-note' }),
    });
    expect(response.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/mobile/items');
    expect(init?.credentials).toBe('omit');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer tok-123');
    expect(headers.get('x-client')).toBe('bundled');
  });

  it('throws BearerAuthPausedError without calling fetch when token is missing', async () => {
    const fetchFn = vi.fn();
    const onSignedOut = vi.fn();
    const apiFetch = createBearerFetch({
      baseUrl: 'https://api.example.test',
      getToken: async () => null,
      fetchFn,
      onSignedOut,
    });

    await expect(apiFetch('/api/mobile/session')).rejects.toSatisfy(
      (err: unknown) =>
        isBearerAuthPausedError(err) &&
        err.reason === 'missing_token' &&
        err.status === 401 &&
        err.code === 'auth_required',
    );
    expect(fetchFn).not.toHaveBeenCalled();
    expect(onSignedOut).toHaveBeenCalledWith({
      reason: 'missing_token',
      url: 'https://api.example.test/api/mobile/session',
      status: 401,
    });
  });

  it('throws BearerAuthPausedError on HTTP 401 and calls onSignedOut even if onSignedOut throws', async () => {
    const unauthorized = new Response(JSON.stringify({ error: 'expired' }), {
      status: 401,
    });
    const onSignedOut = vi.fn(() => {
      throw new Error('ui callback failed');
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const apiFetch = createBearerFetch({
        baseUrl: 'https://api.example.test',
        getToken: () => 'expired-tok',
        fetchFn: async () => unauthorized,
        onSignedOut,
      });

      const err = await apiFetch('/api/mobile/captures').catch((e) => e);
      expect(err).toBeInstanceOf(BearerAuthPausedError);
      expect(err.reason).toBe('unauthorized');
      expect(err.response).toBe(unauthorized);
      expect(onSignedOut).toHaveBeenCalledWith({
        reason: 'unauthorized',
        url: 'https://api.example.test/api/mobile/captures',
        status: 401,
      });
      expect(isSignedOutResponse(unauthorized)).toBe(true);
      expect(isSignedOutResponse({ status: 403 })).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('refuses to send a bearer token to a foreign or protocol-relative URL when baseUrl is set', async () => {
    const fetchFn = vi.fn();
    const apiFetch = createBearerFetch({
      baseUrl: 'https://api.example.test',
      getToken: () => 'secret-tok',
      fetchFn,
    });

    await expect(apiFetch('https://evil.example/steal')).rejects.toThrow(
      /foreign origin/iu,
    );
    await expect(apiFetch('//evil.example/steal')).rejects.toThrow(
      /Protocol-relative/iu,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects invalid baseUrl values at construction time', () => {
    expect(() =>
      createBearerFetch({
        baseUrl: 'ftp://api.example.test',
        getToken: () => 'tok',
      }),
    ).toThrow(TypeError);
    expect(() =>
      createBearerFetch({
        baseUrl: 'https://user:pass@api.example.test',
        getToken: () => 'tok',
      }),
    ).toThrow(TypeError);
    expect(() =>
      createBearerFetch({
        baseUrl: 'https://api.example.test?x=1',
        getToken: () => 'tok',
      }),
    ).toThrow(TypeError);
  });

  it('allows unauthenticated calls only when requireToken is false', async () => {
    const fetchFn = vi.fn(async () => new Response('ok', { status: 200 }));
    const apiFetch = createBearerFetch({
      baseUrl: 'https://api.example.test',
      getToken: () => undefined,
      requireToken: false,
      fetchFn,
    });

    const response = await apiFetch('/api/mobile/auth/start', {
      method: 'POST',
    });
    expect(response.status).toBe(200);
    const headers = new Headers(fetchFn.mock.calls[0][1]?.headers);
    expect(headers.get('authorization')).toBeNull();
  });

  it('pauses offlineCommandQueue instead of dropping work when bearer is missing or returns 401', async () => {
    let token: string | null = 'expired-tok';
    const fetchFn = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get('authorization');
        if (auth === 'Bearer valid-tok') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'expired' }), {
          status: 401,
        });
      },
    );

    const apiFetch = createBearerFetch({
      baseUrl: 'https://api.example.test',
      getToken: () => token,
      fetchFn,
    });

    const events: SyncStateEvent[] = [];
    const queue: OfflineCommandQueue = offlineCommandQueue({
      name: 'field_captures',
      namespace: uniqueKey(),
      backoff: { initialDelayMs: 60_000, maxDelayMs: 60_000 },
      transport: async (command) => {
        try {
          const response = await apiFetch('/api/mobile/captures', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'idempotency-key': command.idempotencyKey,
            },
            body: JSON.stringify(command.payload ?? {}),
          });
          if (response.ok) return { status: 'applied' };
          throw new Error(`HTTP ${response.status}`);
        } catch (error) {
          const authPause = bearerErrorToOutboxResult(error);
          if (authPause) return authPause;
          throw error;
        }
      },
      onSyncStateChange: (event) => events.push(event),
    });
    disposers.push(() => queue.dispose());

    const firstId = await queue.enqueue({ payload: { note: 'one' } });
    await waitFor(() =>
      events.some(
        (e) => e.itemId === firstId && e.error === 'sync auth_required',
      ),
    );

    const pausedSnapshot = await queue.snapshot();
    expect(pausedSnapshot).toHaveLength(1);
    expect(pausedSnapshot[0]).toMatchObject({
      itemId: firstId,
      state: 'pending',
      attempts: 0,
      lastError: 'sync auth_required',
    });

    // Missing token also pauses without hitting the network.
    token = null;
    await queue.retry(firstId as string);
    await waitFor(() => fetchFn.mock.calls.length === 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect((await queue.snapshot())[0]).toMatchObject({
      itemId: firstId,
      state: 'pending',
      attempts: 0,
    });

    // After re-auth, retrying replays the preserved command with the same key.
    token = 'valid-tok';
    await queue.retry(firstId as string);
    await waitFor(() =>
      events.some((e) => e.itemId === firstId && e.state === 'synced'),
    );
    expect(await queue.snapshot()).toEqual([]);
    const secondHeaders = new Headers(fetchFn.mock.calls[1][1]?.headers);
    expect(secondHeaders.get('authorization')).toBe('Bearer valid-tok');
    expect(secondHeaders.get('idempotency-key')).toBe(firstId);
  });

  it('bearerErrorToOutboxResult returns null for non-auth errors', () => {
    expect(bearerErrorToOutboxResult(new Error('timeout'))).toBeNull();
    expect(bearerErrorToOutboxResult(null)).toBeNull();
  });

  it('preserves Request metadata and FormData content-type boundary', async () => {
    const fetchFn = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response('ok', { status: 200 }),
    );
    const apiFetch = createBearerFetch({
      baseUrl: 'https://api.example.test',
      getToken: () => 'upload-tok',
      fetchFn,
    });

    const form = new FormData();
    form.set('clientCaptureId', 'cap-1');
    form.set('file', new Blob(['hello'], { type: 'text/plain' }), 'note.txt');
    const formResponse = await apiFetch('/api/mobile/captures', {
      method: 'POST',
      body: form,
    });
    expect(formResponse.status).toBe(200);
    const formHeaders = new Headers(fetchFn.mock.calls[0][1]?.headers);
    expect(formHeaders.get('authorization')).toBe('Bearer upload-tok');
    expect(formHeaders.get('content-type')).toBeNull();

    const req = new Request('https://api.example.test/api/mobile/items', {
      method: 'PATCH',
      headers: { 'x-trace': 'abc' },
      body: JSON.stringify({ title: 'hi' }),
    });
    await apiFetch(req);
    const passed = fetchFn.mock.calls[1][0] as Request;
    expect(passed).toBeInstanceOf(Request);
    expect(passed.method).toBe('PATCH');
    expect(passed.credentials).toBe('omit');
    expect(passed.headers.get('authorization')).toBe('Bearer upload-tok');
    expect(passed.headers.get('x-trace')).toBe('abc');
  });
});
