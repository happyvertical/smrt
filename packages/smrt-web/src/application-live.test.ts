import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApplicationLive } from './application-live.js';
import type { SmrtWebEventSource } from './sse-client.js';

class Stream implements SmrtWebEventSource {
  readyState = 1;
  onopen: SmrtWebEventSource['onopen'] = null;
  onerror: SmrtWebEventSource['onerror'] = null;
  onmessage = null;
  close = vi.fn();
  private listeners = new Map<
    string,
    (event: { data: string; lastEventId: string }) => void
  >();

  addEventListener(
    type: string,
    listener: (event: { data: string; lastEventId: string }) => void,
  ) {
    this.listeners.set(type, listener);
  }

  send(data: string, lastEventId: string, type = 'change') {
    this.listeners.get(type)?.({ data, lastEventId });
  }
}

const options = {
  eventsUrl: '/_events',
  changesUrl: '/_changes',
  tables: { assets: ['Image', 'Video', 'Image'], notes: ['Note'] },
  pollIntervalMs: 1000,
};

function subscribe(stream?: Stream) {
  const invalidate = vi.fn();
  const onDenied = vi.fn();
  const fetchFn = vi.fn<typeof fetch>();
  const eventSourceFactory = vi.fn(() => stream);
  const owner = createApplicationLive(
    { ...options, eventSourceFactory, fetchFn },
    invalidate,
    onDenied,
  );
  return { owner, invalidate, onDenied, fetchFn, eventSourceFactory };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('application live invalidation', () => {
  it('routes shared STI dependencies and replays duplicates through one stream', () => {
    const stream = new Stream();
    const { owner, invalidate, eventSourceFactory } = subscribe(stream);
    stream.onopen?.(null);
    stream.send('{"table":"assets"}', '4');
    stream.send('{"table":"assets"}', '4');
    stream.send('{"table":"notes"}', '5');
    expect(eventSourceFactory).toHaveBeenCalledTimes(1);
    expect(invalidate.mock.calls).toEqual([
      [['Image', 'Video'], 'live'],
      [['Image', 'Video'], 'live'],
      [['Note'], 'live'],
    ]);
    owner.close();
  });

  it('invalidates once per uncertain range, drop, reconnect and resync', () => {
    const stream = new Stream();
    const { owner, invalidate } = subscribe(stream);
    stream.onopen?.(null);
    stream.send('{"table":"notes"}', '1');
    invalidate.mockClear();
    stream.send('{"table":"notes"}', '3');
    stream.send('{"table":"unknown"}', '4');
    stream.send('{"table":"assets"}', '');
    stream.send('{"table":"assets"}', 'NaN');
    stream.send('{"token":"private"}', '5');
    stream.send('private', '6');
    stream.onerror?.(null);
    stream.onerror?.(null);
    stream.onopen?.(null);
    stream.send('{}', '10', 'resync');
    expect(invalidate.mock.calls).toEqual([
      ...Array(6).fill([undefined, 'live']),
      [undefined, 'unavailable'],
      [undefined, 'live'],
      [undefined, 'live'],
    ]);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      'private',
    );
    owner.close();
  });

  it('rechecks independently of a quiet stream and stops every callback on close', async () => {
    const stream = new Stream();
    const { owner, invalidate, fetchFn } = subscribe(stream);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(invalidate.mock.calls).toEqual([[undefined, 'recheck']]);
    owner.close();
    owner.close();
    stream.send('{"table":"notes"}', '1');
    stream.onerror?.(null);
    stream.onopen?.(null);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stream.close).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    999,
    60_001,
    1.5,
    NaN,
  ])('rejects invalid recheck interval %s', (recheckMs) => {
    expect(() =>
      createApplicationLive({ ...options, recheckMs }, vi.fn(), vi.fn()),
    ).toThrow(RangeError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the last valid SSE cursor on fatal downgrade and ignores late frames', async () => {
    const stream = new Stream();
    const { owner, invalidate, fetchFn } = subscribe(stream);
    stream.send('{}', '8', 'resync');
    stream.readyState = 2;
    stream.onerror?.(null);
    stream.send('{"table":"notes"}', '9');
    fetchFn.mockResolvedValue(Response.json({ changes: [], cursor: 8 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchFn).toHaveBeenCalledWith(
      '/_changes?since=8&tables=assets%2Cnotes',
      { credentials: 'include' },
    );
    expect(invalidate.mock.calls).toEqual([
      [undefined, 'live'],
      [undefined, 'unavailable'],
    ]);
    owner.close();
  });

  it('validates complete poll pages before dispatch and retains the last valid cursor', async () => {
    const { owner, invalidate, fetchFn } = subscribe();
    const change = { table: 'assets', seq: 1 };
    fetchFn
      .mockResolvedValueOnce(Response.json({ changes: [change] }))
      .mockResolvedValueOnce(
        Response.json({ changes: [change, null], cursor: 2 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          changes: [change, { table: 'unknown', seq: 2 }],
          cursor: 2,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ changes: [change, change], cursor: 1 }),
      )
      .mockResolvedValueOnce(Response.json({ changes: [], cursor: 5 }))
      .mockResolvedValueOnce(
        Response.json({
          changes: [],
          cursor: 5,
          resyncRequired: true,
          resyncCursor: 10,
        }),
      )
      .mockResolvedValueOnce(Response.json({ changes: [], cursor: 10 }));
    await vi.advanceTimersByTimeAsync(7000);
    expect(invalidate.mock.calls).toEqual([
      [undefined, 'live'],
      [undefined, 'live'],
      [undefined, 'live'],
      [['Image', 'Video'], 'live'],
      [undefined, 'live'],
      [undefined, 'live'],
    ]);
    expect(
      fetchFn.mock.calls.map(([url]) =>
        new URL(String(url), 'https://example.test').searchParams.get('since'),
      ),
    ).toEqual(['0', '0', '0', '0', '1', '5', '10']);
    owner.close();
  });

  it.each([
    401, 403,
  ])('stops on HTTP %s before parsing any body', async (status) => {
    const { owner, invalidate, onDenied, fetchFn } = subscribe();
    fetchFn.mockResolvedValue(new Response('private', { status }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onDenied).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    owner.close();
  });

  it('recovers from transport failures without logging raw errors', async () => {
    const { owner, invalidate, fetchFn } = subscribe();
    fetchFn
      .mockRejectedValueOnce(new Error('private'))
      .mockResolvedValueOnce(new Response('private', { status: 503 }))
      .mockResolvedValueOnce(new Response('private'))
      .mockResolvedValueOnce(
        Response.json({ changes: [{ table: 'notes', seq: 1 }], cursor: 1 }),
      );
    await vi.advanceTimersByTimeAsync(4000);
    expect(invalidate.mock.calls).toEqual([
      [undefined, 'unavailable'],
      [undefined, 'unavailable'],
      [undefined, 'unavailable'],
      [['Note'], 'live'],
    ]);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      'private',
    );
    owner.close();
  });

  it('serializes polls, keeps the recheck running and ignores a late denial after close', async () => {
    const { owner, invalidate, onDenied, fetchFn } = subscribe();
    const pending = Promise.withResolvers<Response>();
    fetchFn.mockReturnValue(pending.promise);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(invalidate.mock.calls).toEqual([[undefined, 'recheck']]);
    owner.close();
    pending.resolve(new Response(null, { status: 403 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onDenied).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
