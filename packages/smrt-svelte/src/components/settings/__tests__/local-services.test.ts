import type { BackupState, PhoneAccessState } from '@happyvertical/smrt-types';
import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { cleanup, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BackupSettings from '../BackupSettings.svelte';
import PhoneAccessSettings from '../PhoneAccessSettings.svelte';
import { serviceFormat } from '../service-client.js';

const backup: BackupState = {
  account: null,
  target: 'folder',
  folder: '/Volumes/Drive',
  schedule: 'daily',
  vaultOffered: false,
  code: 'create',
  running: false,
  nextRunAt: null,
  last: null,
  problem: { code: 'folder_unusable', at: null },
  vault: null,
  restore: { prepared: null, result: null, vault: null },
};
const phones: PhoneAccessState = {
  available: true,
  enabled: true,
  running: false,
  problem: 'port_in_use',
  port: null,
  lan: [],
  tailnet: [],
  tailnetHost: null,
  relay: null,
  phones: [
    {
      id: 'p1',
      name: 'Pixel',
      pairedAt: new Date().toISOString(),
      lastSeenAt: null,
    },
  ],
};
const answer = (body: unknown, status = 200) => {
  const fetcher = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json(body, { status }),
  );
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the panels of the local services', () => {
  it('are accessible, and ask the server nothing by being shown', async () => {
    const fetcher = answer({});
    const first = render(BackupSettings, { props: { initial: backup } });
    await expectNoA11yViolations(first.container);
    first.unmount();
    const second = render(PhoneAccessSettings, { props: { initial: phones } });
    await expectNoA11yViolations(second.container);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('call the routes where the host mounted them, and never show their text', async () => {
    const fetcher = answer({ error: 'raw text', code: 'code_exists' }, 409);
    const { container } = render(BackupSettings, {
      props: { initial: backup, endpoint: '/elsewhere' },
    });
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Create a recovery code' }));
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('/elsewhere/code');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The recovery code was already confirmed.',
    );
    expect(container).not.toHaveTextContent('raw text');
  });

  it('offer the hosted service only where the product has one', async () => {
    const title = 'Backup service';
    const view = render(BackupSettings, { props: { initial: backup } });
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
    view.unmount();

    const alone = {
      ...backup,
      target: null,
      folder: null,
      code: null,
      problem: null,
    };
    const { container } = render(BackupSettings, {
      props: {
        initial: {
          ...alone,
          account: { state: 'not_connected' as const, pending: false },
        },
      },
    });
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    // A credential, so an assistant on the page cannot read its field.
    expect(
      container.querySelector('[data-smrt-control="backup-account-code"]'),
    ).toBeNull();
    const user = userEvent.setup();
    answer({ code: 'connect_code' }, 400);
    await user.type(screen.getByLabelText('One-time code'), 'CODE-1');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This code was not accepted.',
    );

    const connected = answer({
      ...alone,
      account: { state: 'connected', pending: false },
      vaultOffered: true,
    });
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(
      await screen.findByText('This computer is connected.'),
    ).toBeVisible();
    expect(connected.mock.calls[0]).toEqual([
      '/api/shell/backup/account',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ code: 'CODE-1' }),
      }),
    ]);
    expect(screen.getByLabelText('Back up to')).toHaveValue('vault');
    expect(container).toHaveTextContent('It cannot be replaced');
    await expectNoA11yViolations(container);

    const gone = answer({
      ...alone,
      account: { state: 'not_connected', pending: false },
    });
    await user.click(screen.getByRole('button', { name: 'Disconnect…' }));
    expect(gone).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByLabelText('One-time code')).toHaveValue('');
    expect(gone.mock.calls[0]?.[1]).toMatchObject({ method: 'DELETE' });
  });

  it('say plainly that the service may still hold a disconnected computer', async () => {
    const { container } = render(BackupSettings, {
      props: {
        initial: {
          ...backup,
          account: { state: 'not_connected', pending: false, mayBeHeld: true },
        },
      },
    });
    expect(container).toHaveTextContent('may still hold it');
    // Not a failure: another code can be entered.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('One-time code')).toBeEnabled();
  });

  it('finish a connection that was cut off without the code', async () => {
    render(BackupSettings, {
      props: {
        initial: {
          ...backup,
          account: { state: 'not_connected', pending: true },
        },
      },
    });
    const fetcher = answer({
      ...backup,
      account: { state: 'not_included', pending: false },
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ body: '{}' });
    expect(
      await screen.findByText(/the plan does not include backup/),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ body: '{}' });
  });

  it('drop a code that lost to another computer’s', async () => {
    render(BackupSettings, {
      props: { initial: { ...backup, target: 'vault' } },
    });
    const user = userEvent.setup();
    answer({ code: 'LOST-CODE' });
    await user.click(
      screen.getByRole('button', { name: 'Create a recovery code' }),
    );
    expect(await screen.findByText('LOST-CODE')).toBeVisible();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) =>
        init?.method === 'PUT'
          ? Response.json({ code: 'joined_elsewhere' }, { status: 409 })
          : Response.json({ ...backup, target: 'vault', code: 'enter' }),
      ),
    );
    await user.type(
      screen.getByLabelText('Type the code to confirm that you kept it'),
      'LOST-CODE',
    );
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(
      await screen.findByLabelText('Recovery code', { selector: 'input' }),
    ).toHaveValue('');
    expect(screen.queryByText('LOST-CODE')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Another computer set up this vault first.',
    );
  });

  it('keep the recovery code out of the controls an assistant can read', () => {
    answer({});
    const { container } = render(BackupSettings, {
      props: { initial: { ...backup, code: 'enter' } },
    });
    expect(container.querySelector('#backup-code-typed')).not.toBeNull();
    expect(
      container.querySelector('[data-smrt-control="backup-code-typed"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-smrt-control="backup-folder"]'),
    ).not.toBeNull();
  });
});

it('words times and sizes in the chosen language', () => {
  const { fileSize, timeAgo } = serviceFormat('en', 'just now');
  expect(timeAgo(new Date().toISOString())).toBe('just now');
  expect(timeAgo(new Date(Date.now() - 7_200_000).toISOString())).toBe(
    '2 hours ago',
  );
  expect(timeAgo('nonsense')).toBe('');
  expect(fileSize(12_300_000)).toBe('12.3 MB');
  expect(fileSize(0)).toBe('0.001 kB');
});
