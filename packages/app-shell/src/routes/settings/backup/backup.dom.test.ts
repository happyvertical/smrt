// The owner's backup page (#6445, jsdom): what is shown in each state, and what
// each control sends.
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupState } from '../../../lib/server/backup.ts';
import SettingsPage from '../+page.svelte';
import BackupPage from './+page.svelte';

const menu = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('@happyvertical/smrt-svelte/app', () => ({
  ShellSettingsPage: (
    _anchor: unknown,
    props: { extraSections: { id: string }[] },
  ) => {
    menu.ids = props.extraSections.map(({ id }) => id);
  },
}));

const CODE = 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH';
const base: BackupState = {
  target: null,
  folder: null,
  schedule: 'daily',
  vaultOffered: false,
  code: null,
  running: false,
  nextRunAt: null,
  last: null,
  problem: null,
  vault: null,
  restore: { prepared: null, result: null, vault: null },
};
const kept: BackupState = {
  ...base,
  target: 'folder',
  folder: '/Volumes/Drive',
  code: 'kept',
  nextRunAt: new Date(Date.now() + 5 * 3_600_000).toISOString(),
  last: {
    at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    byteSize: 12_300_000,
    target: 'folder',
  },
};
const vaulted: BackupState = {
  ...kept,
  target: 'vault',
  folder: null,
  vaultOffered: true,
  vault: {
    chain: 'followed',
    fingerprint: 'ABCD-EFGH-JKMN',
    pending: true,
    writable: true,
    action: null,
    issue: null,
  },
  restore: { prepared: null, result: null, vault: { needsCode: false } },
};

let container: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;
let state: BackupState;
let calls: { method: string; path: string; body?: Record<string, unknown> }[];
let refuse: string | null;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  calls = [];
  refuse = null;
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, ...(body ? { body } : {}) });
    if (refuse && method !== 'GET')
      return Response.json(
        { error: 'raw text', code: refuse },
        { status: 409 },
      );
    if (path.endsWith('/code') && method === 'POST')
      return Response.json({ code: CODE });
    if (path.endsWith('/code')) state = { ...state, code: 'kept' };
    if (path.endsWith('/find'))
      return Response.json({
        sets: [
          {
            id: 's1',
            needsCode: true,
            snapshots: [
              { id: 'b', at: '2026-12-20T10:00:00.000Z', byteSize: 2_000_000 },
              { id: 'a', at: '2026-12-19T10:00:00.000Z', byteSize: 1_000_000 },
            ],
          },
        ],
      });
    if (path.endsWith('/restore') && method === 'POST')
      state = {
        ...state,
        restore: {
          ...state.restore,
          prepared: { snapshotAt: null, restarts: false },
        },
      };
    if (path.endsWith('/restore') && method === 'DELETE') state = kept;
    if (method === 'PUT' && body?.target)
      state = { ...state, ...body, code: 'create' };
    if (path.endsWith('/run')) state = { ...state, running: true };
    return Response.json(state);
  }) as typeof fetch;
});
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  container.remove();
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
});

const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
    await tick();
  }
};
async function show(next: BackupState) {
  state = next;
  component = mount(BackupPage, {
    target: container,
    props: { data: next } as never,
  });
  await settle();
}
const part = (name: string) =>
  container.querySelector(`[data-smrt-part="${name}"]`);
const button = (text: string, within: ParentNode = container) =>
  [...within.querySelectorAll('button')].find(
    (found) => found.textContent?.trim() === text,
  ) as HTMLButtonElement;
const press = async (text: string, within?: ParentNode) => {
  button(text, within).click();
  await settle();
};
async function fill(id: string, value: string) {
  const field = container.querySelector(`#${id}`) as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(
    new Event(field.tagName === 'SELECT' ? 'change' : 'input', {
      bubbles: true,
    }),
  );
  await settle();
}

describe('backup page', () => {
  it('starts with a choice and a restore, and no word of a vault', async () => {
    await show(base);
    expect(part('status')).toBeNull();
    expect(part('code')).toBeNull();
    expect(part('restore')).not.toBeNull();
    expect(container.textContent).not.toMatch(/vault/i);
    expect(calls).toEqual([]);

    await fill('backup-target', 'folder');
    await fill('backup-folder', '/Volumes/Drive');
    await press('Save');
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/api/shell/backup',
      body: { target: 'folder', schedule: 'daily', folder: '/Volumes/Drive' },
    });
    // Nothing runs before the code was kept, so there is no button for it.
    expect(button('Back up now')).toBeUndefined();
  });

  it('shows the recovery code once and forgets it when it was typed back', async () => {
    await show({ ...kept, code: 'create', last: null, nextRunAt: null });
    expect(container.textContent).not.toContain(CODE);
    await press('Create a recovery code');
    expect(part('recovery-code')?.textContent).toBe(CODE);

    refuse = 'code_wrong';
    await fill('backup-code-typed', 'nope');
    await press('Confirm');
    expect(
      part('code')?.querySelector('[role="alert"]')?.textContent,
    ).toContain('does not match');
    expect(container.textContent).not.toContain('raw text');
    refuse = null;
    await fill('backup-code-typed', CODE);
    await press('Confirm');
    expect(calls.at(-1)).toEqual({
      method: 'PUT',
      path: '/api/shell/backup/code',
      body: { code: CODE },
    });
    expect(part('code')).toBeNull();
    expect(container.innerHTML).not.toContain(CODE);
  });

  it('says when and how large the last backup was, when the next one is, and runs one', async () => {
    vi.useFakeTimers();
    await show(kept);
    expect(part('last')?.textContent?.trim()).toBe(
      '2 hours ago, 12.3 MB in total',
    );
    expect(part('next')?.textContent).toBe('in 5 hours');
    await press('Back up now');
    expect(calls.at(-1)?.path).toBe('/api/shell/backup/run');
    expect(button('Backing up…').disabled).toBe(true);
    // Its end shows within seconds, not at the next slow look.
    state = { ...state, running: false };
    await vi.advanceTimersByTimeAsync(2_100);
    await settle();
    expect(button('Back up now').disabled).toBe(false);
  });

  it('says why a backup failed, in plain words and without a dialog', async () => {
    await show({
      ...kept,
      problem: { code: 'folder_unusable', at: new Date().toISOString() },
    });
    expect(part('problem')?.textContent).toMatch(
      /did not run[\s\S]*drive is connected[\s\S]*tried again by itself/,
    );
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(button('Back up now').disabled).toBe(false);
  });

  it('shows the vault’s fingerprint, and each issue with what to do', async () => {
    await show(vaulted);
    expect(part('fingerprint')?.textContent).toBe('ABCD-EFGH-JKMN');
    expect(part('read-only')).toBeNull();
    for (const [issue, words] of [
      ['subscription-lapsed', /Renew the plan, or choose a folder/],
      ['relay-unavailable', /backs up when it answers again/],
      ['position-unreadable', /Restore from the vault/],
    ] as const) {
      if (component) await unmount(component);
      await show({
        ...vaulted,
        vault: {
          ...(vaulted.vault as NonNullable<typeof vaulted.vault>),
          issue,
        },
      });
      expect(part('vault-issue')?.textContent).toMatch(words);
      // A state, not a stop.
      expect(part('read-only')).toBeNull();
    }
    if (component) await unmount(component);
    await show({
      ...vaulted,
      vault: {
        ...(vaulted.vault as NonNullable<typeof vaulted.vault>),
        writable: false,
        action: 'restore-first',
      },
    });
    expect(part('read-only')?.textContent).toMatch(/Restore the latest backup/);
  });

  it('offers both ways out of a refusal, whatever the target and the plan are', async () => {
    await show({
      ...kept,
      vaultOffered: false,
      vault: {
        ...(vaulted.vault as NonNullable<typeof vaulted.vault>),
        writable: false,
        action: 'restore-first',
      },
      restore: vaulted.restore,
    });
    expect(part('read-only')?.textContent).toMatch(
      /Restore the latest backup[\s\S]*stop using the vault/,
    );
    // Not a target to choose, but the source of the restore, without a code.
    const values = (id: string) =>
      [...container.querySelectorAll(`#${id} option`)].map(
        (option) => (option as HTMLOptionElement).value,
      );
    expect(values('backup-target')).toEqual(['', 'folder']);
    expect(values('backup-source')).toEqual(['folder', 'vault']);
    expect(container.querySelector('#backup-restore-code')).toBeNull();
    await press('Restore…');
    await press(
      'Restore',
      container.querySelector('dialog') as HTMLDialogElement,
    );
    expect(calls.at(-1)?.body).toEqual({ source: 'vault' });

    // Nowhere, and the vault cannot be reached by this app: only the other way.
    if (component) await unmount(component);
    await show({
      ...base,
      vault: {
        ...(vaulted.vault as NonNullable<typeof vaulted.vault>),
        writable: false,
        action: 'restore-first',
      },
    });
    expect(part('read-only')?.textContent).toMatch(/stop using the vault/);
    expect(part('read-only')?.textContent).not.toMatch(/Restore the latest/);
    expect(container.querySelector('#backup-source')).toBeNull();
    await press('Save');
    expect(calls.at(-1)?.body).toEqual({ target: null, schedule: 'daily' });
  });

  it('keeps the vault as a source for a restore after the plan ended', async () => {
    await show({ ...kept, restore: vaulted.restore });
    expect(part('read-only')).toBeNull();
    await fill('backup-source', 'vault');
    await press('Restore…');
    const dialog = container.querySelector('dialog') as HTMLDialogElement;
    await press('Restore', dialog);
    expect(calls.at(-1)?.body).toEqual({ source: 'vault' });
    // The key is gone after all: the code can be typed then.
    refuse = 'code_needed';
    await press('Restore…');
    await press('Restore', dialog);
    refuse = null;
    await fill('backup-restore-code', CODE);
    await press('Restore…');
    await press('Restore', dialog);
    expect(calls.at(-1)?.body).toEqual({ source: 'vault', code: CODE });
  });

  it('restores a chosen backup with its code, only after the person confirms', async () => {
    await show(base);
    await fill('backup-restore-folder', '/Volumes/Drive');
    await press('Find backups');
    expect(calls.at(-1)?.body).toEqual({ folder: '/Volumes/Drive' });
    await fill('backup-snapshot', 's1/a');
    await fill('backup-restore-code', CODE);
    await press('Restore…');
    expect(calls.some(({ path }) => path.endsWith('/restore'))).toBe(false);
    refuse = 'other_computer';
    const dialog = container.querySelector('dialog') as HTMLDialogElement;
    await press('Restore', dialog);
    expect(part('restore')?.textContent).toContain('from another computer');
    refuse = null;
    (container.querySelector('#backup-retired') as HTMLInputElement).click();
    await settle();
    await press('Restore…');
    await press('Restore', dialog);
    expect(calls.at(-1)).toEqual({
      method: 'POST',
      path: '/api/shell/backup/restore',
      body: {
        source: 'folder',
        folder: '/Volumes/Drive',
        set: 's1',
        snapshot: 'a',
        code: CODE,
        originRetired: true,
      },
    });
    expect(part('prepared')?.textContent).toContain('open it again');
    await press('Do not restore');
    expect(calls.at(-1)?.method).toBe('DELETE');
    expect(part('prepared')).toBeNull();
  });

  it('asks to accept an unproven vault backup only after it was refused', async () => {
    await show(vaulted);
    expect(container.querySelector('#backup-accept')).toBeNull();
    refuse = 'head_unverified';
    await press('Restore…');
    const dialog = container.querySelector('dialog') as HTMLDialogElement;
    await press('Restore', dialog);
    const accept = container.querySelector(
      '#backup-accept',
    ) as HTMLInputElement;
    expect(accept.checked).toBe(false);
    refuse = null;
    accept.click();
    await fill('backup-expect', 'ABCD-EFGH-JKMN');
    await press('Restore…');
    await press('Restore', dialog);
    expect(calls.at(-1)?.body).toEqual({
      source: 'vault',
      expectHead: 'ABCD-EFGH-JKMN',
      acceptUnverifiedHead: true,
    });
  });

  it('tells how a restore ended', async () => {
    const at = new Date().toISOString();
    await show({
      ...kept,
      restore: {
        ...kept.restore,
        result: { at, problem: null, previous: '/data/.previous' },
      },
    });
    expect(part('result')?.textContent).toContain('/data/.previous');
    if (component) await unmount(component);
    await show({
      ...kept,
      restore: {
        ...kept.restore,
        result: { at, problem: 'head_mismatch', previous: null },
      },
    });
    expect(part('result')?.textContent).toMatch(
      /nothing was changed[\s\S]*another fingerprint/,
    );
  });
});

it.each([
  true,
  false,
])('the settings menu lists it only on the desktop (%s)', (backup) => {
  component = mount(SettingsPage, {
    target: container,
    props: { data: { backup } } as never,
  });
  expect(menu.ids.includes('backup')).toBe(backup);
});
