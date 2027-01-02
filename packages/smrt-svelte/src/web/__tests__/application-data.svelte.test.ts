import {
  type ApplicationView,
  type ApplicationViewHandle,
  type ApplicationViewSeed,
  createApplicationData,
} from '@happyvertical/smrt-web';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { render } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { createServer } from 'vite';
import { expect, it, onTestFinished, vi } from 'vitest';
import Harness from './application-data-harness.svelte';

function owner(tenant: string) {
  const data = createApplicationData({
    app: 'example',
    server: 'local',
    tenant,
    principal: 'reader',
    authorization: 'session',
    contract: 'v1',
  });
  onTestFinished(() => data.dispose());
  return data;
}

function parseString(value: unknown) {
  if (typeof value !== 'string') throw new Error('Expected a string');
  return value;
}

function summary() {
  const load = vi.fn<ApplicationView<string, string>['load']>(
    async (_, { scope }) => ({ kind: 'data', value: scope.tenant }),
  );
  return {
    name: 'example.summary',
    version: '1',
    dependencies: ['articles'],
    policy: 'protected',
    parseParams: parseString,
    parseResult: parseString,
    load,
  } satisfies ApplicationView<string, string>;
}

function seed(data: ReturnType<typeof owner>): ApplicationViewSeed {
  return {
    scope: data.scope,
    name: 'example.summary',
    version: '1',
    params: 'summary',
    value: 'server',
    issuedAt: Date.now(),
    revision: 'r1',
  };
}

it('keeps authorized markup through the first admission only', async () => {
  const data = owner('north');
  const view = summary();
  const initial = seed(data);
  const admission = Promise.withResolvers<{
    kind: 'unchanged';
    revision: string;
  }>();
  view.load.mockReturnValueOnce(admission.promise);
  const listener = vi.fn();
  const screen = render(Harness, {
    props: {
      data,
      view,
      initial,
      onReady: (handle) => handle.subscribe(listener),
    },
  });
  await tick();
  expect(screen.container.textContent).toBe('north:ready:server');
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenLastCalledWith({
    status: 'ready',
    value: 'server',
    initial: true,
  });
  expect(view.load.mock.calls[0][1].revision).toBe('r1');
  const sibling = render(Harness, { props: { data, view, initial } });
  await tick();
  expect(sibling.container.textContent).toBe('north:loading:');
  expect(view.load).toHaveBeenCalledTimes(1);
  admission.resolve({ kind: 'unchanged', revision: 'r1' });
  await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
  expect(listener).toHaveBeenLastCalledWith({
    status: 'ready',
    value: 'server',
  });
  expect(screen.container.textContent).toBe('north:ready:server');
  expect(sibling.container.textContent).toBe('north:ready:server');
  sibling.unmount();
  const refresh = Promise.withResolvers<{ kind: 'denied' }>();
  view.load.mockReturnValueOnce(refresh.promise);
  data.invalidate(['articles']);
  flushSync();
  expect(screen.container.textContent).toBe('north:loading:');
  refresh.resolve({ kind: 'denied' });
  await vi.waitFor(() =>
    expect(screen.container.textContent).toBe('north:denied:'),
  );
  screen.unmount();
  const remount = render(Harness, { props: { data, view, initial } });
  await tick();
  expect(remount.container.textContent).toBe('north:denied:');
  expect(view.load).toHaveBeenCalledTimes(2);
});

it('hides initial markup when its bootstrap age expires during admission', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  onTestFinished(() => vi.useRealTimers());
  const data = owner('north');
  const view = summary();
  const initial = { ...seed(data), issuedAt: Date.now() - 29_999 };
  const pending = Promise.withResolvers<{ kind: 'denied' }>();
  view.load.mockReturnValueOnce(pending.promise);
  const screen = render(Harness, { props: { data, view, initial } });
  await tick();
  expect(screen.container.textContent).toBe('north:ready:server');
  vi.advanceTimersByTime(2);
  flushSync();
  expect(screen.container.textContent).toBe('north:loading:');
  pending.resolve({ kind: 'denied' });
  await vi.advanceTimersByTimeAsync(0);
  await tick();
  expect(screen.container.textContent).toBe('north:denied:');
});

it('hides the initial value if the owner closes during component setup', async () => {
  const data = owner('north');
  const view = summary();
  const screen = render(Harness, {
    props: {
      data,
      view,
      initial: seed(data),
      onReady: (handle) => {
        expect(handle.state.value).toBe('server');
        void data.dispose();
        expect(handle.state.value).toBeUndefined();
      },
    },
  });
  await tick();
  expect(screen.container.textContent).toBe('north:idle:');
  expect(view.load).not.toHaveBeenCalled();
});

it('drops initial markup on supersession during admission and rejects stale scope on remount', async () => {
  const data = owner('north');
  const view = summary();
  const initial = seed(data);
  const first = Promise.withResolvers<{ kind: 'data'; value: string }>();
  const second = Promise.withResolvers<{ kind: 'data'; value: string }>();
  view.load
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  let handle!: ApplicationViewHandle<string>;
  const screen = render(Harness, {
    props: {
      data,
      view,
      initial,
      onReady: (next) => {
        handle = next;
      },
    },
  });
  await tick();
  expect(handle.state.value).toBe('server');
  const refresh = handle.refresh();
  expect(handle.state).toEqual({ status: 'loading', value: undefined });
  first.resolve({ kind: 'data', value: 'late' });
  await tick();
  expect(screen.container.textContent).toBe('north:loading:');
  second.resolve({ kind: 'data', value: 'current' });
  await refresh;
  await tick();
  expect(screen.container.textContent).toBe('north:ready:current');
  screen.unmount();
  const next = render(Harness, {
    props: { data: owner('south'), view, initial },
  });
  expect(next.container.textContent).not.toContain('server');
  await vi.waitFor(() =>
    expect(next.container.textContent).toBe('south:ready:south'),
  );
});

it('cancels an eager plan on unmount and skips a denied owner', async () => {
  const data = owner('north');
  const view = summary();
  const plan = vi.fn(() => [data.preload(view, 'other')]);
  const pending = Promise.withResolvers<{ kind: 'data'; value: string }>();
  view.load.mockImplementation(async (params) =>
    params === 'other' ? pending.promise : { kind: 'data', value: 'north' },
  );
  const screen = render(Harness, {
    props: { data, view, plan, timing: 'eager' },
  });
  await tick();
  expect(plan).toHaveBeenCalledWith(data);
  const signal = view.load.mock.calls.find(
    ([params]) => params === 'other',
  )?.[1].signal;
  expect(signal?.aborted).toBe(false);
  screen.unmount();
  expect(signal?.aborted).toBe(true);
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  const denied = render(Harness, { props: { data, view } });
  await vi.waitFor(() => expect(data.status).toBe('denied'));
  denied.unmount();
  render(Harness, { props: { data, view, plan, timing: 'eager' } });
  await tick();
  expect(plan).toHaveBeenCalledTimes(1);
});

it('schedules after a frame and a task and cancels either stage on teardown', async () => {
  vi.useFakeTimers({
    toFake: [
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'setTimeout',
      'clearTimeout',
    ],
  });
  onTestFinished(() => vi.useRealTimers());
  const data = owner('north');
  const view = summary();
  const cancel = vi.fn();
  const plan = vi.fn(() => [{ done: Promise.resolve(), cancel }]);
  const props = { data, view, plan };
  const early = render(Harness, { props });
  await tick();
  early.unmount();
  vi.advanceTimersToNextFrame();
  vi.advanceTimersByTime(1);
  expect(plan).not.toHaveBeenCalled();
  const between = render(Harness, { props });
  await tick();
  vi.advanceTimersToNextFrame();
  expect(plan).not.toHaveBeenCalled();
  between.unmount();
  vi.advanceTimersByTime(1);
  expect(plan).not.toHaveBeenCalled();
  const active = render(Harness, { props });
  await tick();
  vi.advanceTimersToNextFrame();
  expect(plan).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(plan).toHaveBeenCalledWith(data);
  await data.dispose();
  active.unmount();
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('shares a flight across screens and rechecks protected data on revisit', async () => {
  const data = owner('north');
  const view = summary();
  const first = render(Harness, { props: { data, view } });
  const second = render(Harness, { props: { data, view } });
  await vi.waitFor(() => {
    expect(first.container.textContent).toBe('north:ready:north');
    expect(second.container.textContent).toBe('north:ready:north');
  });
  expect(view.load).toHaveBeenCalledTimes(1);

  first.unmount();
  data.invalidate(['articles']);
  await vi.waitFor(() => {
    expect(view.load).toHaveBeenCalledTimes(2);
    expect(second.container.textContent).toBe('north:ready:north');
  });
  second.unmount();
  data.resume();
  expect(view.load).toHaveBeenCalledTimes(2);

  const revisit = render(Harness, { props: { data, view } });
  await vi.waitFor(() =>
    expect(revisit.container.textContent).toBe('north:ready:north'),
  );
  expect(view.load).toHaveBeenCalledTimes(3);
});

it('clears the old scope synchronously and renders only the new scope after remount', async () => {
  const data = owner('north');
  const view = summary();
  let other!: ApplicationViewHandle<string>;
  const observed = vi.fn();
  const old = render(Harness, {
    props: {
      data,
      view,
      onReady(handle) {
        handle.subscribe(({ status }) => {
          if (status === 'idle' && other) observed(other.state);
        });
      },
    },
  });
  const sibling = render(Harness, {
    props: {
      data,
      view,
      onReady(handle) {
        other = handle;
      },
    },
  });
  await vi.waitFor(() => {
    expect(old.container.textContent).toBe('north:ready:north');
    expect(sibling.container.textContent).toBe('north:ready:north');
  });
  const shutdown = data.dispose();
  expect(observed).toHaveBeenCalledWith({ status: 'idle', value: undefined });
  flushSync();
  expect(old.container.textContent).toBe('north:idle:');
  expect(sibling.container.textContent).toBe('north:idle:');
  old.unmount();
  sibling.unmount();
  await shutdown;

  const next = render(Harness, { props: { data: owner('south'), view } });
  await vi.waitFor(() =>
    expect(next.container.textContent).toBe('south:ready:south'),
  );
});

it('forwards refresh and publishes denial to the screen and its subscribers', async () => {
  const data = owner('north');
  const view = summary();
  const listener = vi.fn();
  let handle!: ApplicationViewHandle<string>;
  const screen = render(Harness, {
    props: {
      data,
      view,
      onReady(next) {
        handle = next;
        handle.subscribe(listener);
      },
    },
  });
  await vi.waitFor(() =>
    expect(screen.container.textContent).toBe('north:ready:north'),
  );
  expect(listener).toHaveBeenCalledWith({ status: 'idle', value: undefined });
  expect(listener).toHaveBeenLastCalledWith({
    status: 'ready',
    value: 'north',
  });
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await handle.refresh();
  await tick();
  expect(screen.container.textContent).toBe('north:denied:');
  expect(listener).toHaveBeenLastCalledWith({
    status: 'denied',
    value: undefined,
  });
  screen.unmount();
  const remounted = render(Harness, { props: { data, view } });
  await tick();
  expect(remounted.container.textContent).toBe('north:denied:');
  expect(view.load).toHaveBeenCalledTimes(2);
});

it('shows an error instead of crashing on invalid view parameters', async () => {
  const data = owner('north');
  const view = summary();
  const screen = render(Harness, {
    props: {
      data,
      view: {
        ...view,
        parseParams() {
          throw new Error('Invalid parameters');
        },
      },
    },
  });
  await tick();
  expect(screen.container.textContent).toBe('north:error:');
  expect(view.load).not.toHaveBeenCalled();
});

it('releases the last reader on unmount and ignores late results', async () => {
  const data = owner('north');
  const view = summary();
  const pending = Promise.withResolvers<{ kind: 'data'; value: string }>();
  view.load.mockReturnValueOnce(pending.promise);
  let handle!: ApplicationViewHandle<string>;
  const screen = render(Harness, {
    props: {
      data,
      view,
      onReady: (next) => {
        handle = next;
      },
    },
  });
  await tick();
  const signal = view.load.mock.calls[0][1].signal;
  expect(signal.aborted).toBe(false);
  screen.unmount();
  expect(signal.aborted).toBe(true);
  pending.resolve({ kind: 'data', value: 'late' });
  await tick();
  expect(handle.state).toEqual({ status: 'idle', value: undefined });
  await handle.refresh();
  expect(view.load).toHaveBeenCalledTimes(1);
});

it('rejects pre-mount refresh and skips activation if disposed during setup', async () => {
  const view = summary();
  let refresh!: Promise<void>;
  render(Harness, {
    props: {
      data: owner('north'),
      view,
      onReady(handle) {
        refresh = handle.refresh();
        handle.dispose();
      },
    },
  });
  await expect(refresh).rejects.toThrow('Application view has not mounted');
  await tick();
  expect(view.load).not.toHaveBeenCalled();
});

it('requires an owner in component context', () => {
  expect(() => render(Harness, { props: { view: summary() } })).toThrow(
    /context/i,
  );
});

it('isolates SSR request owners and leaves views idle without transport', async () => {
  const vite = await createServer({
    appType: 'custom',
    configFile: false,
    plugins: [svelte()],
    root: process.cwd(),
    server: { middlewareMode: true },
  });
  try {
    const { default: ServerHarness } = await vite.ssrLoadModule(
      '/src/web/__tests__/application-data-harness.svelte',
    );
    const { render: renderServer } = await vite.ssrLoadModule('svelte/server');
    const view = summary();
    const north = owner('north');
    const south = owner('south');
    const first = renderServer(ServerHarness, { props: { data: north, view } });
    const second = renderServer(ServerHarness, {
      props: { data: south, view },
    });
    expect(first.body).toContain('north:idle:');
    expect(second.body).toContain('south:idle:');
    expect(view.load).not.toHaveBeenCalled();
    expect(north.diagnostics().total).toBe(0);
    expect(south.diagnostics().total).toBe(0);
    const plan = vi.fn(() => []);
    const initial = seed(north);
    const hydrated = renderServer(ServerHarness, {
      props: { data: north, view, initial, plan, timing: 'eager' },
    });
    const mismatch = renderServer(ServerHarness, {
      props: { data: south, view, initial, plan },
    });
    expect(hydrated.body).toContain('north:ready:server');
    expect(mismatch.body).toContain('south:idle:');
    expect(plan).not.toHaveBeenCalled();
    expect(view.load).not.toHaveBeenCalled();
  } finally {
    await vite.close();
  }
});
