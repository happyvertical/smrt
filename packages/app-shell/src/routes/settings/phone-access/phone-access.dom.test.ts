// The owner's phone access page (#6447, jsdom): what is shown in each state,
// and what each control sends.
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  qrModules,
  qrPath,
} from '../../../../../smrt-svelte/src/components/settings/qr.ts';
import type { PhoneAccessState } from '../../../lib/server/phone-access.ts';
import SettingsPage from '../+page.svelte';
import PhoneAccessPage from './+page.svelte';

// The menu itself needs the whole shell around it: only its sections matter.
const menu = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('@happyvertical/smrt-svelte/app', () => ({
  ShellSettingsPage: (
    _anchor: unknown,
    props: { extraSections: { id: string }[] },
  ) => {
    menu.ids = props.extraSections.map(({ id }) => id);
  },
}));

const TICKET = `ticket.${'a'.repeat(300)}`;
const base: PhoneAccessState = {
  available: true,
  enabled: false,
  running: false,
  problem: null,
  port: null,
  lan: [],
  tailnet: [],
  tailnetHost: null,
  relay: null,
  phones: [],
};
const running: PhoneAccessState = {
  ...base,
  enabled: true,
  running: true,
  port: 47110,
  lan: ['https://192.168.1.20:47110/'],
  phones: [
    {
      id: 'p1',
      name: 'Pixel',
      pairedAt: new Date().toISOString(),
      lastSeenAt: null,
    },
  ],
};

let container: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;
let state: PhoneAccessState;
let calls: { method: string; path: string; body?: unknown }[];
let refuse: { status: number; code: string } | null;
const originalFetch = globalThis.fetch;
const tickets = () => calls.filter(({ path }) => path.endsWith('/ticket'));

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
        { error: 'raw text', code: refuse.code },
        { status: refuse.status },
      );
    if (path.endsWith('/ticket'))
      return Response.json({
        ticket: TICKET,
        endpoints: state.lan,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      });
    if (method === 'DELETE') state = { ...state, phones: [] };
    if (body?.enabled === true) state = running;
    if (body?.enabled === false) state = { ...state, ...base };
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

async function show(next: PhoneAccessState) {
  state = next;
  component = mount(PhoneAccessPage, {
    target: container,
    props: { data: next } as never,
  });
  await settle();
}
const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
    await tick();
  }
};
const part = (name: string) =>
  container.querySelector(`[data-smrt-part="${name}"]`);
const button = (text: string, within: ParentNode = container) =>
  [...within.querySelectorAll('button')].find(
    (found) => found.textContent?.trim() === text,
  ) as HTMLButtonElement;
const switches = () =>
  [...container.querySelectorAll('input[role="switch"]')] as HTMLInputElement[];

describe('phone access page', () => {
  it('off: one switch, no code and no request for one', async () => {
    await show(base);
    expect(switches()).toHaveLength(1);
    expect(part('pair')).toBeNull();
    expect(part('ways')).toBeNull();
    expect(calls).toEqual([]);

    switches()[0].click();
    await settle();
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/api/shell/phone-access',
      body: { enabled: true },
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'Phone access is on.',
    );
    // The code is exactly the ticket the API made, and only as a picture.
    expect(tickets()).toHaveLength(1);
    expect(part('qr')?.querySelector('path')?.getAttribute('d')).toBe(
      qrPath(qrModules(TICKET)),
    );
    expect(container.innerHTML).not.toContain(TICKET);
    expect(part('ways')?.textContent).toContain('https://192.168.1.20:47110/');
    // No relay in this product: the choice is not there at all.
    expect(container.textContent).not.toMatch(/relay/i);
  });

  it('shows a new code before the old one expires and when a phone paired', async () => {
    vi.useFakeTimers();
    await show(running);
    expect(tickets()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(240_000);
    expect(tickets()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(tickets()).toHaveLength(2);
    state = {
      ...running,
      phones: [...running.phones, { ...running.phones[0], id: 'p2' }],
    };
    await vi.advanceTimersByTimeAsync(4_100);
    expect(tickets()).toHaveLength(3);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('revokes a phone only after the person confirms', async () => {
    await show(running);
    button('Revoke', part('phones') as Element).click();
    await settle();
    expect(calls.some(({ method }) => method === 'DELETE')).toBe(false);
    const dialog = container.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Revoke Pixel?');
    button('Revoke', dialog).click();
    await settle();
    expect(calls).toContainEqual({
      method: 'DELETE',
      path: '/api/shell/phone-access/phones/p1',
    });
    expect(part('phones')?.textContent).toContain('No phones are paired yet.');
  });

  it('says in its own words why a tailnet address was refused', async () => {
    await show(running);
    const input = container.querySelector(
      '#phone-access-tailnet',
    ) as HTMLInputElement;
    input.value = 'https://my-mac/';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    refuse = { status: 400, code: 'tailnet_host_invalid' };
    await settle();
    button('Save address').click();
    await settle();
    expect(calls.at(-1)?.body).toEqual({ tailnetHost: 'https://my-mac/' });
    expect(
      container.querySelector('#phone-access-tailnet-error')?.textContent,
    ).toContain('Enter only a name or address');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).not.toContain('raw text');
  });

  it('shows the relay when offered, with a refusal as a line and Retry', async () => {
    await show({
      ...running,
      relay: {
        enabled: true,
        desktopId: 'd',
        state: 'refused',
        reason: 'limit',
        retryAt: new Date().toISOString(),
      },
    });
    expect(switches()).toHaveLength(2);
    expect(part('relay-state')?.textContent).toContain('reached its limit');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    button('Try again', part('ways') as Element).click();
    await settle();
    expect(calls.at(-1)?.path).toMatch(/\/retry$/);
  });

  it('shows a problem with Retry and still lists the phones', async () => {
    await show({ ...running, running: false, problem: 'port_in_use' });
    expect(part('problem')?.textContent).toContain('Another program');
    expect(button('Try again', part('switch') as Element)).toBeTruthy();
    expect(part('pair')).toBeNull();
    expect(part('phones')?.textContent).toContain('Pixel');
  });
});

it.each([
  true,
  false,
])('the settings menu lists it only on the desktop (%s)', (phoneAccess) => {
  component = mount(SettingsPage, {
    target: container,
    props: { data: { phoneAccess } } as never,
  });
  expect(menu.ids).toContain('access');
  expect(menu.ids.includes('phone-access')).toBe(phoneAccess);
});
