import { mount, tick, unmount } from 'svelte';
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import RecordList from '../lib/components/RecordList.svelte';
import { description } from '../test/draft-fixtures.ts';
import ModelPage from './m/[model]/+page.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async (_href: string) => {}),
  invalidate: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);
let component: ReturnType<typeof mount>;
let container: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  if (component) unmount(component);
  container.remove();
  vi.unstubAllGlobals();
});

describe('record list search', () => {
  it('submits an all-record field query and routes manual paging and sorting with the relationship', async () => {
    const app = description('live');
    app.models.Order = {
      ...app.models.Customer,
      label: 'Orders',
      table: 'orders',
      className: 'Order',
      ownFields: ['name', 'priority', 'status', 'customer', 'privateNotes'],
      fields: {
        name: { type: 'text' },
        priority: { type: 'integer' },
        status: { type: 'choice', choices: ['Open', 'Closed'] },
        customer: { type: 'reference', ref: 'Customer' },
        privateNotes: { type: 'text', hidden: true },
      },
    };
    component = mount(ModelPage, {
      target: container,
      props: {
        data: {
          description: app,
          model: 'Order',
          rows: [
            {
              id: 'result-26',
              name: 'Saved order',
              priority: 4,
              customer: 'customer1',
            },
          ],
          references: { Customer: [{ id: 'customer1', name: 'Ada' }] },
          filter: { field: 'customer', id: 'customer1', ref: 'Customer' },
          pathname: '/m/Order',
          persistent: { where: 'customer:customer1', embed: 'plugin' },
          searchForm: { field: 'name', query: 'saved %_', sort: 'name:desc' },
          search: { page: 2, total: 55 },
        },
      } as never,
    });
    await tick();

    const form = container.querySelector<HTMLFormElement>('form');
    assert(form);
    expect(form.method).toBe('get');
    expect(new FormData(form).get('where')).toBe('customer:customer1');
    expect(new FormData(form).get('sort')).toBe('name:desc');
    expect(new FormData(form).get('q')).toBe('saved %_');
    expect(new FormData(form).has('page')).toBe(false);
    expect(
      [...form.querySelectorAll('select[name="searchField"] option')].map(
        (option) => option.textContent,
      ),
    ).toEqual(['Name', 'Priority', 'Status']);
    expect(container.querySelector('header')?.textContent).toContain(
      '55 records',
    );
    expect(
      container.querySelector('[data-smrt-component="DataTable"] table'),
    ).not.toBeNull();
    expect(container.querySelector('table.smrt-app-shell__table')).toBeNull();
    expect(container.querySelector('tbody a')?.getAttribute('href')).toBe(
      '/m/Order/result-26',
    );
    expect(
      [...container.querySelectorAll('tbody a')].map((link) =>
        link.getAttribute('href'),
      ),
    ).toContain('/m/Order/result-26');

    const next = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next page"]',
    );
    assert(next);
    next.click();
    await tick();
    let url = new URL(
      String(navigation.goto.mock.calls.at(-1)?.[0]),
      'http://localhost',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      where: 'customer:customer1',
      embed: 'plugin',
      q: 'saved %_',
      searchField: 'name',
      page: '3',
    });

    const sort = container.querySelector<HTMLButtonElement>(
      'th[data-column-id="priority"] button',
    );
    assert(sort);
    sort.click();
    await tick();
    url = new URL(
      String(navigation.goto.mock.calls.at(-1)?.[0]),
      'http://localhost',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      where: 'customer:customer1',
      embed: 'plugin',
      q: 'saved %_',
      searchField: 'name',
      sort: 'priority:asc',
    });
    const clear = form.querySelector('a[aria-label="Clear search"]');
    expect(clear?.getAttribute('href')).toBe(
      '/m/Order?where=customer%3Acustomer1&embed=plugin',
    );
    const remove = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            status: 'pending_approval',
            approvalId: 'delete-search-result',
            summary: 'Delete saved order',
            preview: {},
          }),
          { status: 202 },
        ),
    );
    vi.stubGlobal('fetch', remove);
    const deleteButton = [
      ...container.querySelectorAll<HTMLButtonElement>('tbody button'),
    ].find((button) => button.textContent?.includes('Delete'));
    assert(deleteButton);
    deleteButton.click();
    await tick();
    container
      .querySelector('dialog')
      ?.querySelectorAll<HTMLButtonElement>('button')[1]
      ?.click();
    await vi.waitFor(() =>
      expect(remove).toHaveBeenCalledWith(
        '/api/shell/records/Order/result-26?target=live',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );

    const query = form.querySelector<HTMLInputElement>('input[type="search"]');
    const submit = form.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    const fields = form.querySelector('details');
    const scope = fields?.querySelector<HTMLSelectElement>(
      'select[name="searchField"]',
    );
    assert(query && submit && fields && scope);
    expect(query.getAttribute('aria-label')).toBe('Name');
    expect(submit.getAttribute('aria-label')).toBe('Search all records');
    expect(fields.open).toBe(false);
    expect(fields.querySelector('dl')?.textContent).toContain('Priority');

    query.value = '   ';
    query.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(submit.disabled).toBe(true);
    const blankSubmit = new Event('submit', { cancelable: true });
    form.dispatchEvent(blankSubmit);
    expect(blankSubmit.defaultPrevented).toBe(true);

    fields.querySelector('summary')?.click();
    await tick();
    expect(fields.open).toBe(true);
    scope.value = 'status';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    const choice = form.querySelector<HTMLSelectElement>('select[name="q"]');
    assert(choice);
    expect(fields.open).toBe(true);
    scope.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(fields.open).toBe(false);
    expect(document.activeElement).toBe(choice);
    expect(choice.getAttribute('aria-label')).toBe('Status');
    expect(choice.value).toBe('');
    expect(submit.disabled).toBe(true);

    choice.value = 'Open';
    choice.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(submit.disabled).toBe(false);
    expect(Object.fromEntries(new FormData(form))).toEqual({
      where: 'customer:customer1',
      embed: 'plugin',
      sort: 'name:desc',
      q: 'Open',
      searchField: 'status',
    });
  });

  it('keeps the capped native table and local sorting when no search is active', async () => {
    component = mount(ModelPage, {
      target: container,
      props: {
        data: {
          description: description(),
          model: 'Customer',
          rows: [
            { id: 'ada', name: 'Ada', createdAt: '2026-12-01T00:00:00Z' },
            { id: 'bea', name: 'Bea', createdAt: '2026-12-02T00:00:00Z' },
          ],
          references: {},
          filter: null,
          pathname: '/m/Customer',
          persistent: {},
          searchForm: { field: 'name', query: '', sort: '' },
          search: null,
        },
      } as never,
    });
    await tick();

    const table = container.querySelector('table.smrt-app-shell__table');
    assert(table);
    expect(
      container.querySelector('[data-smrt-component="DataTable"]'),
    ).toBeNull();
    expect(container.querySelector('header')?.textContent).toContain(
      '2 records',
    );
    expect(container.textContent).toContain('Browse shows up to 500 records.');
    expect(table.querySelector('tbody a')?.getAttribute('href')).toBe(
      '/m/Customer/bea',
    );
    table
      .querySelector('th button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await tick();
    expect(table.querySelector('tbody a')?.getAttribute('href')).toBe(
      '/m/Customer/ada',
    );
    expect(navigation.goto).not.toHaveBeenCalled();
  });
});

describe('record delete by copy', () => {
  it.each([
    'live',
    'draft',
  ] as const)('handles the %s response and tells the owner what happens', async (target) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              target === 'draft'
                ? { deleted: 'row' }
                : {
                    status: 'pending_approval',
                    approvalId: 'delete',
                    summary: 'Delete customer',
                    preview: {},
                  },
            ),
            { status: target === 'draft' ? 200 : 202 },
          ),
      ),
    );
    component = mount(RecordList, {
      target: container,
      props: {
        model: 'Customer',
        description: description(target),
        rows: [{ id: 'row', name: 'Anna' }],
      },
    });
    await tick();
    container.querySelector<HTMLButtonElement>('td button')?.click();
    await tick();
    const dialog = container.querySelector('dialog');
    expect(dialog?.textContent).toContain(
      target === 'draft'
        ? 'Your live record stays unchanged'
        : 'stays until you approve it',
    );
    dialog?.querySelectorAll<HTMLButtonElement>('button')[1]?.click();
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `/api/shell/records/Customer/row?target=${target}`,
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
    if (target === 'draft')
      await vi.waitFor(() =>
        expect(navigation.invalidate).toHaveBeenCalledWith('smrt:records'),
      );
    else
      await vi.waitFor(() =>
        expect(container.textContent).toContain('Waiting for your approval'),
      );
  });
});
