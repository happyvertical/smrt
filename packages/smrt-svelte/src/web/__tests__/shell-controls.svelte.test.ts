import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import {
  createShellConnections,
  resolveShellCapabilities,
  type ShellConnection,
  type ShellOutboxSummary,
} from '@happyvertical/smrt-web';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { expect, it, onTestFinished, vi } from 'vitest';
import ShellControls from '../ShellControls.svelte';

const north = {
  id: 'hidden-north',
  target: 'cloud',
  installation: 'private-server',
  principal: 'private-user',
  tenant: 'private-tenant',
} as const;
const south = { ...north, id: 'hidden-south', tenant: 'private-other' };
const label = (choice: ShellConnection) =>
  choice.id === north.id ? 'North' : 'South';

function session(choices: ShellConnection[] = [north, south]) {
  const connections = createShellConnections({
    app: 'app',
    capabilities: resolveShellCapabilities({
      preset: 'local-and-cloud',
      offline: true,
    }),
    connections: choices,
    async authorize({ target, tenant, principal, installation }) {
      const scope = {
        app: 'app',
        tenant,
        principal,
        server: installation,
        authorization: 'private-grant',
        contract: 'v1',
      };
      return target === 'local'
        ? {
            target,
            scope: { ...scope, mode: 'local' },
            service: {
              async load() {
                return { kind: 'denied' };
              },
            },
          }
        : { target, scope };
    },
    signOut: vi.fn(),
  });
  onTestFinished(() => connections.dispose());
  return connections;
}

const work: ShellOutboxSummary = {
  draft: 2,
  pending: 1,
  uploading: 0,
  failed: 1,
  conflict: 1,
  requiresAuth: false,
};

// The UI consumes counts and never opens the draft store or requests file bytes.
function makeOutbox() {
  const listeners = new Set<() => void>();
  const outbox = {
    scope: {
      ...north,
      app: 'app',
      destination: 'private-destination',
      contract: 'v1',
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      listener();
      return () => listeners.delete(listener);
    },
    summary: vi.fn(async () => work),
    resume: vi.fn(async () => {}),
  };
  return {
    outbox,
    listeners,
    notify() {
      for (const listener of listeners) listener();
    },
  };
}

it('keeps the account picker hidden for a standalone owner', async () => {
  const connections = session([{ ...north, target: 'local' }]);
  expect(await connections.restore()).toBe(true);
  const { container } = render(ShellControls, {
    props: { connections, label },
  });
  expect(screen.queryByRole('button')).toBeNull();
  expect(container.textContent?.trim()).toBe('');
});

it('uses authenticated selections and hides previous work on switches, expiry and sign-out', async () => {
  const user = userEvent.setup();
  const connections = session();
  const { outbox, listeners } = makeOutbox();
  await connections.select(north.id);
  const { container } = render(ShellControls, {
    props: { connections, label, outbox },
  });
  expect(await screen.findByRole('status')).toHaveTextContent('5 unsent');
  await user.click(
    screen.getByRole('button', { name: /Open account menu Connection North/ }),
  );
  expect(
    screen.getByRole('menuitem', { name: 'North — current' }),
  ).toBeDisabled();
  expect(container.innerHTML).not.toMatch(/private-|hidden-/);
  await user.click(screen.getByRole('menuitem', { name: 'South' }));
  expect(connections.state.connection?.tenant).toBe(south.tenant);
  expect(screen.queryByText(/unsent/)).toBeNull();
  expect(listeners.size).toBe(0);
  const owner = connections.owner;
  if (!owner) throw new Error('Missing admitted owner');
  connections.expire(owner);
  await user.click(
    await screen.findByRole('button', { name: 'Sign in again' }),
  );
  expect(connections.state.status).toBe('active');
  expect(connections.state.connection?.tenant).toBe(south.tenant);
  expect(outbox.summary).toHaveBeenCalledOnce();
  await connections.signOut();
  await tick();
  expect(screen.queryByRole('status')).toBeNull();
  expect(outbox.resume).not.toHaveBeenCalled();
});

it('shows scoped totals, delegates conflict decisions and resumes only on request', async () => {
  const user = userEvent.setup();
  const connections = session();
  const { outbox, listeners, notify } = makeOutbox();
  const onReview = vi.fn();
  await connections.select(north.id);
  const { container, unmount } = render(ShellControls, {
    props: { connections, outbox, onReview },
  });
  const status = await screen.findByRole('status');
  expect(status).toHaveTextContent('Conflicts (1)');
  expect(status).toHaveTextContent('Failed (1)');
  await expectNoA11yViolations(container);
  await user.click(screen.getByRole('button', { name: 'Review conflicts' }));
  expect(onReview).toHaveBeenCalledWith(north, work);
  expect(outbox.resume).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Sync now' }));
  expect(outbox.resume).toHaveBeenCalledOnce();
  outbox.summary.mockResolvedValue({ ...work, uploading: 1 });
  notify();
  await waitFor(() => expect(status).toHaveTextContent(/5 unsent.*Syncing/));
  expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
  outbox.summary.mockResolvedValue({ ...work, requiresAuth: true });
  notify();
  expect(
    await screen.findByRole('button', { name: 'Sign in again' }),
  ).toBeVisible();
  expect(screen.queryByRole('status')).toBeNull();
  unmount();
  expect(listeners.size).toBe(0);
});

it('drops delayed reads and never renders raw storage or transport errors', async () => {
  const user = userEvent.setup();
  const connections = session([north]);
  const { outbox, notify } = makeOutbox();
  const slow = Promise.withResolvers<ShellOutboxSummary>();
  outbox.summary.mockReturnValueOnce(slow.promise);
  const { container } = render(ShellControls, {
    props: { connections, label, outbox },
  });
  await user.click(screen.getByRole('button', { name: 'Connect to North' }));
  outbox.summary.mockRejectedValueOnce(new Error('private-token'));
  notify();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Pending work is unavailable.',
  );
  slow.resolve(work);
  await slow.promise;
  await tick();
  expect(screen.queryByRole('status')).toBeNull();
  notify();
  outbox.resume.mockRejectedValueOnce(new Error('private-server'));
  await user.click(await screen.findByRole('button', { name: 'Sync now' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not complete the action',
  );
  expect(container.innerHTML).not.toMatch(/private-|hidden-/);
});

it('treats an already disposed outbox as unavailable after reauthorization', async () => {
  const connections = session();
  await connections.select(north.id);
  const { outbox } = makeOutbox();
  outbox.subscribe = () => {
    throw new Error('private-destination');
  };
  const { container } = render(ShellControls, {
    props: { connections, outbox },
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Pending work is unavailable.',
  );
  expect(container.innerHTML).not.toContain('private-destination');
  expect(outbox.summary).not.toHaveBeenCalled();
});
