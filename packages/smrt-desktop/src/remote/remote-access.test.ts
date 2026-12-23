import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Duplex } from 'node:stream';
import {
  type DesktopControlOptions,
  type OpenDesktopStreamOptions,
  RELAY_CLOSE,
} from '@happyvertical/smrt-access-relay/client';
import { parseRelayEndpoint } from '@happyvertical/smrt-connection-ticket';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLanCertificate } from '../lan/certificate.js';
import { remoteAccessKey } from './key.js';
import {
  ANSWER_MS,
  createRemoteAccess,
  createRemoteAccessWith,
  FIRST_RETRY_MS,
  MAX_RETRY_MS,
  PING_MS,
  REFUSED_RETRY_MS,
  type RemoteAccessOptions,
  type RemoteAccessStatus,
  STABLE_MS,
} from './remote-access.js';

const RELAY = 'wss://relay.example/';
let identity: { key: string; certificate: string };

function newIdentity() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    certificate: createLanCertificate(privateKey),
  };
}

beforeAll(() => {
  identity = newIdentity();
});

interface FakeControl {
  options: DesktopControlOptions;
  pings: number;
  declined: string[];
  terminated: boolean;
}

/** Time, chance and the network, under the test's control. */
function world() {
  let now = Date.parse('2027-01-01T00:00:00Z');
  const timers = new Set<{ at: number; run: () => void }>();
  const controls: FakeControl[] = [];
  const streams: Array<{ token: string; duplex: Duplex }> = [];
  const state = { refuseToOpen: false, streamFails: false, streamHangs: false };
  const dials: AbortSignal[] = [];
  return {
    controls,
    streams,
    dials,
    state,
    timers,
    get last(): FakeControl {
      return controls.at(-1) as FakeControl;
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers]
          .filter((timer) => timer.at <= end)
          .sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.delete(due);
        now = Math.max(now, due.at);
        due.run();
      }
      now = end;
    },
    seams: {
      openControl(options: DesktopControlOptions) {
        if (state.refuseToOpen) throw new Error('no network');
        const control: FakeControl = {
          options,
          pings: 0,
          declined: [],
          terminated: false,
        };
        controls.push(control);
        return {
          ping: () => {
            control.pings += 1;
          },
          decline: (token: string) => {
            control.declined.push(token);
          },
          terminate: () => {
            control.terminated = true;
          },
        };
      },
      async openStream({ stream, signal }: OpenDesktopStreamOptions) {
        if (signal) dials.push(signal);
        if (state.streamHangs)
          await new Promise((_resolve, reject) =>
            signal?.addEventListener('abort', () => reject(signal.reason)),
          );
        if (state.streamFails) throw new Error('gone');
        const duplex = new Duplex({
          read() {},
          write: (_c, _e, done) => done(),
        });
        streams.push({ token: stream, duplex });
        return duplex;
      },
      now: () => now,
      after(ms: number, run: () => void) {
        const timer = { at: now + ms, run };
        timers.add(timer);
        return () => timers.delete(timer);
      },
      random: () => 1,
    },
  };
}

const lanServer = (listening = true) =>
  ({ server: Object.assign(new EventEmitter(), { listening }) }) as never;

async function remote(
  options: Partial<RemoteAccessOptions> = {},
  outside = world(),
) {
  const statuses: RemoteAccessStatus[] = [];
  const access = await createRemoteAccessWith(
    {
      relay: RELAY,
      identity,
      lan: lanServer(),
      onStatus: (status) => statuses.push(status),
      ...options,
    },
    outside.seams,
  );
  return { access, outside, statuses };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('opt-in', () => {
  it('connects nowhere until it is started, and never without a relay', async () => {
    const off = await remote();
    off.outside.advance(24 * 3_600_000);
    expect(off.outside.controls).toHaveLength(0);
    expect(off.access.status()).toEqual({ state: 'off' });

    const without = await remote({ relay: undefined });
    without.access.start();
    without.access.retryNow();
    without.outside.advance(24 * 3_600_000);
    expect(without.outside.controls).toHaveLength(0);
    expect(without.outside.timers.size).toBe(0);
    expect(without.access.status()).toEqual({ state: 'off' });
    expect(without.access.endpoint).toBeUndefined();
  });

  it('drops everything when it is stopped, and can be started again', async () => {
    const { access, outside } = await remote();
    access.start();
    access.start();
    expect(outside.controls).toHaveLength(1);
    outside.last.options.onReady();
    outside.last.options.onOpen('a');
    await settle();
    access.stop();
    expect(outside.last.terminated).toBe(true);
    expect(outside.streams[0]?.duplex.destroyed).toBe(true);
    outside.last.options.onClose(1006);
    outside.advance(24 * 3_600_000);
    expect(outside.controls).toHaveLength(1);
    expect(access.status()).toEqual({ state: 'off' });
    access.start();
    expect(outside.controls).toHaveLength(2);
  });

  it('refuses a relay URL that is not a wss URL before anything is turned on', async () => {
    for (const relay of ['https://relay.example/', 'ws://relay.example/'])
      await expect(
        createRemoteAccess({ relay, identity, lan: lanServer() }),
      ).rejects.toThrow(TypeError);
  });
});

describe('the key', () => {
  it('stays the same for one LAN identity and differs from its key', async () => {
    const first = await remoteAccessKey(identity);
    const again = await remoteAccessKey({ key: identity.key });
    expect(again.desktopId).toBe(first.desktopId);
    expect(first.privateKey.asymmetricKeyType).toBe('ed25519');
    expect((await remoteAccessKey(newIdentity())).desktopId).not.toBe(
      first.desktopId,
    );
    const { access } = await remote();
    expect(parseRelayEndpoint(access.endpoint as string)).toEqual({
      relayUrl: RELAY,
      desktopId: first.desktopId,
    });
  });
});

describe('reconnecting', () => {
  it('waits longer after each failure, up to a limit, and never gives up', async () => {
    const { access, outside } = await remote();
    access.start();
    const waits: number[] = [];
    for (let i = 0; i < 40; i++) {
      const before = outside.seams.now();
      outside.last.options.onClose(1006);
      const status = access.status();
      if (status.state !== 'waiting') throw new Error(status.state);
      const wait = Date.parse(status.retryAt) - before;
      waits.push(wait);
      outside.advance(wait);
      expect(outside.controls).toHaveLength(i + 2);
    }
    expect(waits.slice(0, 4)).toEqual(
      [1, 2, 4, 8].map((n) => n * FIRST_RETRY_MS),
    );
    expect(waits.at(-1)).toBe(MAX_RETRY_MS);
  });

  it('spreads the waits, so desktops do not all return at once', async () => {
    const outside = world();
    outside.seams.random = () => 0;
    const { access } = await remote({}, outside);
    access.start();
    const before = outside.seams.now();
    outside.last.options.onClose(1006);
    const status = access.status() as { retryAt: string };
    expect(Date.parse(status.retryAt) - before).toBe(FIRST_RETRY_MS / 2);
  });

  it('notices a connection that died during sleep because a ping has no answer', async () => {
    const { access, outside } = await remote();
    access.start();
    outside.last.options.onReady();
    outside.advance(PING_MS);
    expect(outside.last.pings).toBe(1);
    outside.last.options.onPong();
    outside.advance(PING_MS);
    expect(outside.last.pings).toBe(2);
    // No answer, and no close either: that is what a dead socket looks like.
    outside.advance(ANSWER_MS);
    expect(access.status().state).toBe('waiting');
    expect(outside.controls[0]?.terminated).toBe(true);
    outside.advance(FIRST_RETRY_MS);
    expect(outside.controls).toHaveLength(2);
    outside.last.options.onReady();
    expect(access.status()).toEqual({ state: 'connected' });
  });

  it('gives up on an attempt that never answers and on one that cannot start', async () => {
    const { access, outside } = await remote();
    access.start();
    outside.advance(ANSWER_MS);
    expect(access.status().state).toBe('waiting');
    outside.state.refuseToOpen = true;
    outside.advance(FIRST_RETRY_MS);
    expect(access.status().state).toBe('waiting');
    outside.state.refuseToOpen = false;
    outside.advance(2 * FIRST_RETRY_MS);
    expect(access.status().state).toBe('connecting');
  });

  it('starts over with short waits after a connection that lasted, not after one that flapped', async () => {
    const { access, outside } = await remote();
    const failAfter = (ms: number) => {
      outside.last.options.onReady();
      // Keep it alive while time passes.
      for (let passed = 0; passed < ms; passed += PING_MS) {
        outside.advance(Math.min(PING_MS, ms - passed));
        outside.last.options.onPong();
      }
      const before = outside.seams.now();
      outside.last.options.onClose(1006);
      const wait =
        Date.parse((access.status() as { retryAt: string }).retryAt) - before;
      outside.advance(wait);
      return wait;
    };
    access.start();
    expect(failAfter(0)).toBe(1_000);
    expect(failAfter(0)).toBe(2_000);
    expect(failAfter(0)).toBe(4_000);
    expect(failAfter(STABLE_MS)).toBe(1_000);
  });

  it('ignores what an abandoned connection still says', async () => {
    const { access, outside } = await remote();
    access.start();
    outside.advance(ANSWER_MS + FIRST_RETRY_MS);
    const [old] = outside.controls;
    outside.last.options.onReady();
    old?.options.onClose(RELAY_CLOSE.notEntitled);
    old?.options.onReady();
    old?.options.onOpen('stale');
    await settle();
    expect(access.status()).toEqual({ state: 'connected' });
    expect(outside.streams).toHaveLength(0);
  });

  it('tries at once when asked to', async () => {
    const { access, outside } = await remote();
    access.start();
    outside.last.options.onClose(RELAY_CLOSE.notEntitled);
    access.retryNow();
    expect(outside.controls).toHaveLength(2);
    access.retryNow();
    expect(outside.controls).toHaveLength(2);
    expect(outside.timers.size).toBe(1);
  });
});

describe('a refusal', () => {
  it.each([
    [RELAY_CLOSE.notEntitled, 'entitlement'],
    [RELAY_CLOSE.limit, 'limit'],
    [RELAY_CLOSE.replaced, 'replaced'],
    [RELAY_CLOSE.unauthorized, 'unauthorized'],
  ])('with code %i is shown as %s and tried again slowly', async (code, reason) => {
    const { access, outside } = await remote();
    access.start();
    outside.last.options.onClose(code);
    expect(access.status()).toMatchObject({ state: 'refused', reason });
    outside.advance(REFUSED_RETRY_MS / 2);
    expect(outside.controls).toHaveLength(1);
    outside.advance(REFUSED_RETRY_MS / 2);
    expect(outside.controls).toHaveLength(2);
  });

  it('is not what a relay in trouble looks like', async () => {
    const { access, outside } = await remote();
    access.start();
    for (const code of [RELAY_CLOSE.unavailable, RELAY_CLOSE.goingAway, 1006]) {
      outside.last.options.onClose(code);
      expect(access.status().state).toBe('waiting');
      outside.advance(MAX_RETRY_MS);
    }
  });
});

describe('phone streams', () => {
  it('declines above its own limit and while the LAN listener is off', async () => {
    const { access, outside } = await remote({ maxStreams: 1 });
    access.start();
    outside.last.options.onReady();
    outside.last.options.onOpen('a');
    outside.last.options.onOpen('b');
    await settle();
    expect(outside.last.declined).toEqual(['b']);
    outside.streams[0]?.duplex.destroy();
    await settle();
    outside.last.options.onOpen('c');
    await settle();
    expect(outside.last.declined).toEqual(['b']);

    const idle = await remote({ lan: lanServer(false) });
    idle.access.start();
    idle.outside.last.options.onReady();
    idle.outside.last.options.onOpen('a');
    expect(idle.outside.last.declined).toEqual(['a']);
  });

  it('ends a stream that is still being dialled when it is stopped or reconnects', async () => {
    const { access, outside } = await remote({ maxStreams: 1 });
    access.start();
    outside.last.options.onReady();
    outside.state.streamHangs = true;
    outside.last.options.onOpen('a');
    expect(outside.dials.map(({ aborted }) => aborted)).toEqual([false]);
    access.stop();
    expect(outside.dials.map(({ aborted }) => aborted)).toEqual([true]);
    await settle();

    // Its place is free again, and a lost connection ends its dials too.
    access.start();
    outside.last.options.onReady();
    outside.last.options.onOpen('b');
    expect(outside.last.declined).toEqual([]);
    expect(outside.dials.map(({ aborted }) => aborted)).toEqual([true, false]);
    outside.last.options.onClose(1006);
    expect(outside.dials.map(({ aborted }) => aborted)).toEqual([true, true]);
    await settle();
    expect(outside.streams).toEqual([]);
  });

  it('survives a stream that cannot be picked up', async () => {
    const { access, outside } = await remote({ maxStreams: 1 });
    access.start();
    outside.last.options.onReady();
    outside.state.streamFails = true;
    outside.last.options.onOpen('a');
    await settle();
    outside.state.streamFails = false;
    outside.last.options.onOpen('b');
    await settle();
    expect(outside.streams.map(({ token }) => token)).toEqual(['b']);
    expect(access.status()).toEqual({ state: 'connected' });
  });
});
