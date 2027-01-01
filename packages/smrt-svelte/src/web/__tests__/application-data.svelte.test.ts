import {
  type ApplicationView,
  type ApplicationViewHandle,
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
  } finally {
    await vite.close();
  }
});
