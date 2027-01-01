import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { createApplicationData } from '@happyvertical/smrt-web';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { flushSync } from 'svelte';
import { createServer } from 'vite';
import { expect, it, onTestFinished, vi } from 'vitest';
import Inspection from './application-data-inspection.fixture.svelte';

function owner() {
  const base = createApplicationData({
    app: 'example',
    server: 'local',
    tenant: 'private-tenant',
    principal: 'private-reader',
    authorization: 'private-session',
    contract: 'v1',
  });
  const listeners = new Set<() => void>();
  let disposed = false;
  const data = {
    ...base,
    diagnostics: vi.fn(base.diagnostics),
    onDispose: vi.fn((listener: () => void) => {
      if (disposed) listener();
      else listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    dispose() {
      disposed = true;
      for (const listener of listeners) listener();
      listeners.clear();
      return base.dispose();
    },
  };
  onTestFinished(() => data.dispose());
  return data;
}

const view = {
  name: 'example.summary',
  dependencies: ['articles', 'authors'],
  policy: 'public',
  status: 'ready',
  subscribers: 2,
  inFlight: false,
} as const;

it('renders only projected diagnostics, including zero metrics, and refreshes on request', async () => {
  const data = owner();
  const diagnostics = data.diagnostics.mockReturnValue({
    total: 1,
    views: [view],
  });
  const user = userEvent.setup();
  const { container } = render(Inspection, { props: { data } });
  const panel = screen.getByRole('region', {
    name: 'Application data inspection',
  });
  expect(within(panel).getByRole('status')).toHaveTextContent(
    'Showing 1 of 1 views',
  );
  expect(within(panel).getByRole('heading', { name: view.name })).toBeVisible();
  expect(
    within(panel)
      .getAllByRole('term')
      .map((term) => term.textContent),
  ).toEqual(['Dependencies', 'Policy', 'Status', 'Subscribers', 'In flight']);

  const detail = {
    ...view,
    inFlight: true,
    updatedAt: 1000,
    ageMs: 0,
    source: 'offline',
    reason: 'recheck',
    hits: 0,
    misses: 3,
    failure: 'load',
    lastRefreshAt: 999,
    key: 'private-key',
  } as const;
  diagnostics.mockReturnValue({ total: 2, views: [detail] });
  await user.click(
    within(panel).getByRole('button', { name: 'Refresh diagnostics' }),
  );
  expect(within(panel).getByRole('status')).toHaveTextContent(
    'Showing 1 of 2 views',
  );
  expect(
    within(panel)
      .getAllByRole('term')
      .map((term) => term.textContent),
  ).toEqual([
    'Dependencies',
    'Policy',
    'Status',
    'Subscribers',
    'In flight',
    'Updated (Unix ms)',
    'Age (ms)',
    'Source',
    'Reason',
    'Hits',
    'Misses',
    'Failure',
    'Last refresh (Unix ms)',
  ]);
  expect(
    within(panel)
      .getAllByRole('definition')
      .map((item) => item.textContent),
  ).toEqual([
    'articles, authors',
    'public',
    'ready',
    '2',
    'Yes',
    '1000',
    '0',
    'offline',
    'recheck',
    '0',
    '3',
    'load',
    '999',
  ]);
  expect(container.innerHTML).not.toContain('private-');
  await expectNoA11yViolations(container);

  diagnostics.mockImplementationOnce(() => {
    throw new Error('private-error');
  });
  await user.click(
    within(panel).getByRole('button', { name: 'Refresh diagnostics' }),
  );
  expect(within(panel).getByRole('status')).toHaveTextContent(
    'Diagnostics unavailable',
  );
  expect(within(panel).queryByRole('heading', { name: view.name })).toBeNull();
  expect(container.innerHTML).not.toContain('private-');
});

it('clears the snapshot on disposal and disables refresh even for an already disposed owner', async () => {
  const data = owner();
  const diagnostics = data.diagnostics.mockReturnValue({
    total: 1,
    views: [view],
  });
  const first = render(Inspection, { props: { data } });
  expect(screen.getByRole('heading', { name: view.name })).toBeVisible();
  const shutdown = data.dispose();
  flushSync();
  expect(screen.queryByRole('heading', { name: view.name })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Diagnostics unavailable',
  );
  expect(screen.getByRole('button')).toBeDisabled();
  first.unmount();
  await shutdown;
  render(Inspection, { props: { data } });
  expect(screen.getByRole('button')).toBeDisabled();
  expect(diagnostics).toHaveBeenCalledTimes(1);
});

it('unregisters its disposal listener on unmount', () => {
  const data = owner();
  const unsubscribe = vi.fn();
  data.onDispose.mockReturnValue(unsubscribe);
  const { unmount } = render(Inspection, { props: { data } });
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it('leaves diagnostics and disposal registration untouched during SSR', async () => {
  const data = owner();
  const diagnostics = data.diagnostics;
  const register = data.onDispose;
  const vite = await createServer({
    appType: 'custom',
    configFile: false,
    plugins: [svelte()],
    root: process.cwd(),
    server: { middlewareMode: true },
  });
  try {
    const { default: ServerInspection } = await vite.ssrLoadModule(
      '/src/web/__tests__/application-data-inspection.fixture.svelte',
    );
    const { render: renderServer } = await vite.ssrLoadModule('svelte/server');
    const { body } = renderServer(ServerInspection, { props: { data } });
    expect(body).toContain('Diagnostics unavailable');
    expect(body).not.toContain('private-');
    expect(diagnostics).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  } finally {
    await vite.close();
  }
});
