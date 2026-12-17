// Staff see only the controls their grants allow (#5197 S5, jsdom). The
// record routes still decide; this hides what they would refuse.
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Description, RecordRow } from '../lib/ui/types.ts';
import { description } from '../test/draft-fixtures.ts';
import ListPage from './m/[model]/+page.svelte';
import RecordPage from './m/[model]/[id]/+page.svelte';
import NewPage from './m/[model]/new/+page.svelte';

vi.mock('$app/navigation', () => ({
  invalidate: vi.fn(async () => {}),
  goto: vi.fn(async () => {}),
}));

let container: HTMLDivElement;
let component: ReturnType<typeof mount>;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  if (component) unmount(component);
  container.remove();
});

const row: RecordRow = { id: 'c1', name: 'Ada' };
function app(
  staff: boolean,
  access?: { read: boolean; create: boolean; update: boolean },
): Description {
  const d = description('live');
  d.models = {
    Customer: {
      ...d.models.Customer,
      label: 'Customers',
      fields: { name: { type: 'text' } },
      methods: {},
    },
  };
  if (staff) {
    d.staff = true;
    d.access = access ? { Customer: access } : {};
  }
  return d;
}
const edit = () => container.querySelector('a[aria-label="Edit Ada"]');
const remove = () => container.querySelector('button[aria-label="Delete Ada"]');
const create = () => container.querySelector('a[href$="/new"]');
const text = () => container.textContent ?? '';
const list = (d: Description, rows: RecordRow[] = [row]) => {
  component = mount(ListPage, {
    target: container,
    props: {
      data: { model: 'Customer', description: d, rows, references: {} },
    } as never,
  });
};

describe('staff controls', () => {
  it('the owner sees New, Edit and Delete', async () => {
    list(app(false));
    await tick();
    expect(edit()).not.toBeNull();
    expect(remove()).not.toBeNull();
    expect(create()).not.toBeNull();
  });

  it('read-only staff see no Edit, Delete or New', async () => {
    list(app(true, { read: true, create: false, update: false }));
    await tick();
    expect(text()).toContain('Ada');
    expect(edit()).toBeNull();
    expect(remove()).toBeNull();
    expect(create()).toBeNull();
    unmount(component);
    list(app(true, { read: true, create: false, update: false }), []);
    await tick();
    expect(create()).toBeNull();
  });

  it('staff with create and update see Edit and New, never Delete', async () => {
    const d = app(true, { read: true, create: true, update: true });
    list(d);
    await tick();
    expect(edit()).not.toBeNull();
    expect(remove()).toBeNull();
    unmount(component);
    list(d, []);
    await tick();
    expect(create()).not.toBeNull();
  });

  it('a staff description with no entry for the model is closed', async () => {
    list(app(true));
    await tick();
    expect(edit()).toBeNull();
    expect(remove()).toBeNull();
    expect(create()).toBeNull();
  });

  it('the record page has no Edit or Delete for read-only staff', async () => {
    component = mount(RecordPage, {
      target: container,
      props: {
        data: {
          description: app(true, { read: true, create: false, update: false }),
          model: 'Customer',
          record: row,
          references: {},
          related: [],
          relatedReferences: {},
        },
      } as never,
    });
    await tick();
    expect(container.querySelector('dl')?.textContent).toContain('Ada');
    expect(
      [...container.querySelectorAll('button')].map((b) =>
        b.textContent?.trim(),
      ),
    ).not.toContain('Edit');
    expect(
      [...container.querySelectorAll('button')].map((b) =>
        b.textContent?.trim(),
      ),
    ).not.toContain('Delete');
  });

  it('the new page shows no form to staff without create', async () => {
    component = mount(NewPage, {
      target: container,
      props: {
        data: {
          description: app(true, { read: true, create: false, update: false }),
          model: 'Customer',
          references: {},
          prefill: {},
          returnTo: null,
        },
      } as never,
    });
    await tick();
    expect(container.querySelector('form')).toBeNull();
    expect(
      container.querySelector(
        'button[type="submit"], input[type="submit"], input[type="image"], [formaction]',
      ),
    ).toBeNull();
    expect(container.querySelector('a[href$="/new"]')).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Customers',
    );
  });
});
