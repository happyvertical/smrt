import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import Harness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from '../../i18n/catalog.js';
import { description } from '../../test/draft-fixtures.js';
import RecordList from './RecordList.svelte';
import RecordSearchForm from './RecordSearchForm.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async (_href: string) => {}),
  invalidate: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);

let instance: ReturnType<typeof mount>;
let target: HTMLDivElement;

afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function render<T extends Record<string, unknown>>(
  component: Component<T>,
  viewProps: T,
) {
  target = document.createElement('div');
  document.body.append(target);
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter(({ locale }) => locale === 'en')
      .map(({ key, template }) => [key, template]),
  );
  instance = mount(Harness, {
    target,
    props: {
      store: createI18nContext({ locale: 'en', messages }),
      component: component as unknown as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  await tick();
}

function requireElement<T extends Element>(
  root: ParentNode,
  selector: string,
): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

it('submits a named search icon only for a value and preserves the form context', async () => {
  await render(RecordSearchForm, {
    action: '/m/Customer',
    options: [
      { name: 'name', label: 'Customer name', def: { type: 'text' } },
      {
        name: 'status',
        label: 'Status',
        def: {
          type: 'choice',
          choices: ['Active', '   ', 'x'.repeat(401), '\n', '\r'],
        },
      },
    ],
    field: 'name',
    query: '',
    sort: 'name:asc',
    persistent: { where: 'organization:123', task: 'choose-customer' },
    clearHref: '/m/Customer?where=organization:123&task=choose-customer',
  });
  const form = requireElement<HTMLFormElement>(target, 'form');
  const submit = requireElement<HTMLButtonElement>(
    form,
    'button[type="submit"]',
  );
  const search = requireElement<HTMLInputElement>(form, 'input[type="search"]');
  expect(submit.getAttribute('aria-label')).toBe('Search');
  expect(submit.textContent?.trim()).toBe('');
  expect(submit.disabled).toBe(true);
  expect(search.getAttribute('aria-label')).toBe('Search by Customer name');
  expect(search.placeholder).toBe('Customer name');

  search.value = 'Alder Run';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  expect(submit.disabled).toBe(false);
  expect(Object.fromEntries(new FormData(form))).toEqual({
    searchField: 'name',
    q: 'Alder Run',
    sort: 'name:asc',
    task: 'choose-customer',
    where: 'organization:123',
  });

  const field = requireElement<HTMLSelectElement>(
    form,
    'select[name="searchField"]',
  );
  field.value = 'status';
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
  expect(submit.disabled).toBe(true);
  const choice = requireElement<HTMLSelectElement>(form, 'select[name="q"]');
  choice.value = 'Active';
  choice.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
  expect(submit.disabled).toBe(false);
  expect(new FormData(form).get('searchField')).toBe('status');
  expect(new FormData(form).get('q')).toBe('Active');
  for (const value of ['   ', 'x'.repeat(401), '\n', '\r']) {
    choice.value = value;
    choice.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(submit.disabled).toBe(false);
    expect(new FormData(form).get('q')).toBe(value);
    const submitEvent = new Event('submit', {
      bubbles: true,
      cancelable: true,
    });
    form.dispatchEvent(submitEvent);
    await tick();
    expect(submitEvent.defaultPrevented).toBe(true);
    const [href] = navigation.goto.mock.lastCall ?? [];
    expect(
      Object.fromEntries(new URL(href ?? '', 'http://localhost').searchParams),
    ).toEqual({
      searchField: 'status',
      q: value,
      sort: 'name:asc',
      task: 'choose-customer',
      where: 'organization:123',
    });
  }
});

it('gives row icons record names, preserves the list return, and requires confirmation', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await render(RecordList, {
    model: 'Customer',
    description: description('live'),
    returnTo: '/m/Customer?q=run',
    rows: [
      { id: 'draft-1', name: 'Alder Run' },
      { id: 'locked-1', name: 'Locked Customer' },
    ],
    lockedIds: ['locked-1'],
  });
  const edit = requireElement<HTMLAnchorElement>(
    target,
    'a[aria-label="Edit Alder Run"]',
  );
  const remove = requireElement<HTMLButtonElement>(
    target,
    'button[aria-label="Delete Alder Run"]',
  );
  expect(edit.getAttribute('href')).toBe(
    '/m/Customer/draft-1?returnTo=%2Fm%2FCustomer%3Fq%3Drun',
  );
  expect(edit.textContent?.trim()).toBe('');
  expect(remove.textContent?.trim()).toBe('');
  expect(
    target.querySelector('[aria-label="Delete Locked Customer"]'),
  ).toBeNull();
  expect(
    target.querySelector('[aria-label="Edit Locked Customer"]'),
  ).toBeNull();
  remove.click();
  await tick();
  const dialog = requireElement<HTMLDialogElement>(target, 'dialog');
  expect(dialog.open).toBe(true);
  expect(dialog.textContent).toContain('Alder Run');
  expect(dialog.textContent).toMatch(/Ask to delete/i);
  expect(fetch).not.toHaveBeenCalled();
  const cancel = [...dialog.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Cancel',
  );
  cancel?.click();
  await tick();
  expect(dialog.open).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it('gives a read-only staff list no edit or delete action', async () => {
  await render(RecordList, {
    model: 'Customer',
    description: { ...description('live'), staff: true },
    rows: [{ id: 'allowed', name: 'Alder Run' }],
  });
  expect(target.querySelector('a[href="/m/Customer/allowed"]')).not.toBeNull();
  expect(target.querySelector('[aria-label^="Edit "]')).toBeNull();
  expect(target.querySelector('[aria-label^="Delete "]')).toBeNull();
});
