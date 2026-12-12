import { describe, expect, it } from 'vitest';
import { createMemoryTokenStore, createSupportApi } from './api.js';

const guestHeader = 'x-support-guest-token';
const voiceNote = { mimeType: 'audio/webm', base64: 'QUJD' };
const report = { category: 'bug' as const, description: '', voiceNote };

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
});

describe('browser support API send retries', () => {
  it.each([
    'submissionId',
    'messageId',
  ] as const)('reuses %s after a lost acknowledgement and releases it after success', async (field) => {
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
    const send = () =>
      field === 'submissionId'
        ? api.submit(report)
        : api.replyWithVoice?.('first-case', '', voiceNote);
    await expect(send()).rejects.toThrow('Connection lost after commit');
    await send();
    expect(attempts[1]).toBe(attempts[0]);
    expect(committed.size).toBe(1);
    await send();
    expect(attempts[2]).not.toBe(attempts[1]);
    expect(committed.size).toBe(2);
  });

  it('starts a new submission ID when the draft changes, and honors a caller-owned ID', async () => {
    const attempts: string[] = [];
    const fetchFn: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { submissionId: string };
      attempts.push(body.submissionId);
      if (attempts.length === 1) throw new TypeError('Connection lost');
      return Response.json({ ok: true });
    };
    const api = createSupportApi({ fetch: fetchFn, allowGuest: false });
    await expect(api.submit(report)).rejects.toThrow('Connection lost');
    await api.submit({ ...report, description: 'Edited draft' });
    expect(attempts[1]).not.toBe(attempts[0]);
    await api.submit({ ...report, submissionId: 'caller-submission' });
    expect(attempts[2]).toBe('caller-submission');
  });
});
