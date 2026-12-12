import { mount, tick, unmount } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RecordList from '../lib/components/RecordList.svelte';
import { description } from '../test/draft-fixtures.ts';
import ModelPage from './m/[model]/+page.svelte';

const navigation = vi.hoisted(() => ({ invalidate: vi.fn(async () => {}) }));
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

describe('generated record list', () => {
  it('uses the shared table and keeps the count, filter, add and record links', async () => {
    const app = description();
    app.models.Order = {
      ...app.models.Order,
      fields: {
        name: { type: 'text' },
        customer: { type: 'reference', ref: 'Customer' },
      },
    };
    component = mount(ModelPage, {
      target: container,
      props: {
        data: {
          description: app,
          model: 'Order',
          rows: [{ id: 'order/1', name: 'First order', customer: 'customer1' }],
          references: { Customer: [{ id: 'customer1', name: 'Ada' }] },
          filter: { field: 'customer', id: 'customer1', ref: 'Customer' },
        },
      } as never,
    });
    await tick();

    const table = container.querySelector(
      '[data-smrt-component="DataTable"] table',
    );
    expect(table?.querySelector('caption')?.textContent).toContain('Orders');
    expect(container.querySelector('.smrt-app-shell__table')).toBeNull();
    expect(container.querySelector('header')?.textContent).toContain(
      '1 record',
    );
    expect(container.querySelector('header a')?.getAttribute('href')).toBe(
      '/m/Order/new?with=customer%3Acustomer1',
    );
    const filter = container.querySelector('[data-smrt-part="status"]');
    expect(filter?.textContent).toContain('Ada');
    expect(filter?.querySelector('a')?.textContent).toBe('Show all');
    expect(filter?.querySelector('a')?.getAttribute('href')).toBe('/m/Order');
    const link = table?.querySelector('tbody td:first-child a');
    expect(link?.textContent?.trim()).toBe('First order');
    expect(link?.getAttribute('href')).toBe('/m/Order/order%2F1');
    expect(
      table?.querySelector('tbody td:nth-child(2)')?.textContent?.trim(),
    ).toBe('Ada');
  });

  it('keeps a record link and matching cells when there are no visible fields', async () => {
    const app = description('live');
    app.models.Customer = { ...app.models.Customer, fields: {} };
    component = mount(RecordList, {
      target: container,
      props: { model: 'Customer', description: app, rows: [{ id: 'row' }] },
    });
    await tick();

    const link = container.querySelector('tbody td:first-child a');
    expect(link?.textContent?.trim()).toBe('row');
    expect(link?.getAttribute('href')).toBe('/m/Customer/row');
    expect(container.querySelectorAll('thead th')).toHaveLength(2);
    expect(container.querySelectorAll('tbody tr:first-child td')).toHaveLength(
      2,
    );
  });

  it('updates cells and action names when a refresh returns the same record ID', async () => {
    const list = createClassComponent({
      component: RecordList,
      target: container,
      props: {
        model: 'Customer',
        description: description('live'),
        rows: [{ id: 'row', name: 'Ada' }],
      },
    });
    try {
      await tick();
      const link = container.querySelector('tbody td:first-child a');
      expect(link?.textContent?.trim()).toBe('Ada');
      list.$set({ rows: [{ id: 'row', name: 'Grace' }] });
      await tick();

      expect(container.querySelector('tbody td:first-child a')).toBe(link);
      expect(link?.textContent?.trim()).toBe('Grace');
      const actions = container.querySelector(
        'tbody [data-smrt-part="actions"]',
      );
      for (const [control, verb] of [
        ['a', 'Edit'],
        ['button', 'Delete'],
      ]) {
        const action = actions?.querySelector(control);
        expect(action?.textContent?.trim()).toMatch(new RegExp(`^${verb}`));
        expect(
          action
            ?.querySelector('[data-smrt-part="label"]')
            ?.textContent?.trim(),
        ).toBe('Grace');
      }
    } finally {
      list.$destroy();
    }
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
