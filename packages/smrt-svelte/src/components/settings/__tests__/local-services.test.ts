import type { BackupState, PhoneAccessState } from '@happyvertical/smrt-types';
import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { cleanup, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BackupSettings from '../BackupSettings.svelte';
import PhoneAccessSettings from '../PhoneAccessSettings.svelte';
import { serviceFormat } from '../service-client.js';

const backup: BackupState = {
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
