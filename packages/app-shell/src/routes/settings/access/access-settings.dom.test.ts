// Owner UI for staff access, public (guest) access, and allowed cross-site
// origins (#5197 G2, G3, jsdom).
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessSettingsState } from '../../../lib/server/access-settings.ts';
import AccessPage from './+page.svelte';

let container: HTMLDivElement;
let component: ReturnType<typeof mount>;
const originalFetch = globalThis.fetch;

function fixture(
  overrides: Partial<AccessSettingsState> = {},
): AccessSettingsState {
  return {
    guestHosted: false,
    allowedOrigins: [],
    models: [
      {
        model: 'Order',
        label: 'Orders',
        grantable: true,
        read: false,
        create: false,
        update: false,
        guest: {
          grantable: true,
          read: false,
          create: false,
          allowedFields: [],
          fields: [
            {
              name: 'customerEmail',
              label: 'Customer email',
              required: true,
              eligible: true,
            },
            {
              name: 'message',
              label: 'Message',
              required: false,
              eligible: true,
            },
            {
              name: 'account',
              label: 'Account',
              required: false,
              eligible: false,
              reason: 'Links to another record',
            },
          ],
        },
      },
      {
        model: 'Person',
        label: 'People',
        grantable: true,
        read: false,
        create: false,
        update: false,
        guest: {
          grantable: false,
          reason: 'Built-in profile records cannot be shared publicly.',
          read: false,
          create: false,
          allowedFields: [],
          fields: [],
        },
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (component) unmount(component);
  container.remove();
});

const boxByLabel = (label: string) =>
  container.querySelector(
    `input[type="checkbox"][aria-label="${label}"]`,
  ) as HTMLInputElement | null;

describe('/settings/access UI (#5197 G2, G3)', () => {
  it('shows cloud-hosting notice when not guest-hosted and disables ineligible models', async () => {
    component = mount(AccessPage, {
      target: container,
      props: { data: fixture({ guestHosted: false }) } as never,
    });
    await tick();

    expect(
      container.querySelector('[data-smrt-part="guest-hosting-note"]')
        ?.textContent,
    ).toContain('hosted cloud workspace');
    expect(container.textContent).toContain(
      'Built-in profile records cannot be shared publicly.',
    );
    expect(boxByLabel('Visible to the public: People')).toBeNull();
    expect(boxByLabel('Visible to the public: Orders')?.checked).toBe(false);
    expect(boxByLabel('Accept public submissions: Orders')?.checked).toBe(
      false,
    );
  });

  it('toggles public visibility, public submission fields, and cross-site origins', async () => {
    let state = fixture({ guestHosted: true });
    const calls: Array<{ method: string; body: Record<string, unknown> }> = [];

    globalThis.fetch = vi.fn(async (_input, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<
          string,
          unknown
        >;
        calls.push({ method, body });
        const order = state.models[0];
        if (body.audience === 'guest' && body.action === 'read') {
          order.guest.read = Boolean(body.allowed);
        } else if (body.audience === 'guest' && body.action === 'create') {
          order.guest.create = Boolean(body.allowed);
          order.guest.allowedFields = body.allowed
            ? (body.allowedFields as string[])
            : [];
        } else if (Array.isArray(body.allowedOrigins)) {
          state = {
            ...state,
            allowedOrigins: [...(body.allowedOrigins as string[])],
          };
        }
      }
      return new Response(JSON.stringify(state), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    component = mount(AccessPage, {
      target: container,
      props: { data: state } as never,
    });
    await tick();
    expect(
      container.querySelector('[data-smrt-part="guest-hosting-note"]'),
    ).toBeNull();

    // 1. Toggle Visible to the public on Orders
    const readBox = boxByLabel('Visible to the public: Orders')!;
    readBox.checked = true;
    readBox.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({
      audience: 'guest',
      model: 'Order',
      action: 'read',
      allowed: true,
    });

    // 2. Toggle Accept public submissions on Orders -> sends eligible fields
    const createBox = boxByLabel('Accept public submissions: Orders')!;
    createBox.checked = true;
    createBox.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(
        boxByLabel('Allow public field Customer email on Orders'),
      ).not.toBeNull(),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toEqual({
      audience: 'guest',
      model: 'Order',
      action: 'create',
      allowed: true,
      allowedFields: ['customerEmail', 'message'],
    });

    // Required field checkbox is disabled (must remain selected); reference field is disabled.
    const reqField = boxByLabel('Allow public field Customer email on Orders')!;
    const optField = boxByLabel('Allow public field Message on Orders')!;
    const refField = boxByLabel('Allow public field Account on Orders')!;
    expect(reqField.checked).toBe(true);
    expect(reqField.disabled).toBe(true);
    expect(optField.checked).toBe(true);
    expect(optField.disabled).toBe(false);
    expect(refField.checked).toBe(false);
    expect(refField.disabled).toBe(true);

    // Uncheck optional field 'message'
    optField.checked = false;
    optField.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].body).toEqual({
      audience: 'guest',
      model: 'Order',
      action: 'create',
      allowed: true,
      allowedFields: ['customerEmail'],
    });

    // 3. Add and remove an allowed cross-site origin
    const originInput = container.querySelector(
      'input[aria-label="Add allowed origin"]',
    ) as HTMLInputElement;
    originInput.value = 'https://marketing.example';
    originInput.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const form = originInput.closest('form')!;
    form.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(container.textContent).toContain('https://marketing.example'),
    );
    expect(calls[3].body).toEqual({
      allowedOrigins: ['https://marketing.example'],
    });

    const removeBtn = container.querySelector(
      'button[aria-label="Remove origin https://marketing.example"]',
    ) as HTMLButtonElement;
    removeBtn.click();
    await vi.waitFor(() =>
      expect(container.textContent).not.toContain('https://marketing.example'),
    );
    expect(calls[4].body).toEqual({ allowedOrigins: [] });
  });
});
