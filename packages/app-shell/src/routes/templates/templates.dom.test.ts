// New from template: the same catalog picker, reachable later from the menu.
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { TemplateSummary } from '#lib/templates/catalog.js';
import Page from './+page.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async () => {}),
  invalidateAll: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);
let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const templates: TemplateSummary[] = [
  {
    id: 'stock-suppliers',
    name: 'Stock and suppliers',
    description: 'Count what you have and know who to reorder from.',
    icon: 'box',
    source: 'shipped',
    models: [
      { name: 'Item', label: 'Stock items', fields: ['Item', 'In stock'] },
    ],
  },
];
const settle = async () => {
  await new Promise((r) => setTimeout(r, 0));
  await tick();
};

it('lists the catalog, shows what a template creates, and adds it as a checked, applied change', async () => {
  // Nothing waits until the template is added.
  let added = false;
  const send = vi.fn(async (url: string) => {
    if (url === '/api/shell/templates') added = true;
    return new Response(
      JSON.stringify(
        url === '/api/shell/changes'
          ? {
              count: added ? 1 : 0,
              cards: added ? [{ id: 'c1', status: 'active', revision: 1 }] : [],
              digest: 'd',
              generation: 2,
              checkState: 'ok',
              canApply: true,
              blockers: [],
            }
          : url === '/api/shell/templates'
            ? { result: { cardId: 'c1' } }
            : { id: 'x', status: 'applied' },
      ),
    );
  });
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { templates, templateId: null } } as never,
  });
  await settle();
  const click = async (label: string) => {
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent?.includes(label))
      ?.click();
    await settle();
  };
  expect(document.body.textContent).toContain('New from template');
  await click('Stock and suppliers');
  expect(document.body.textContent).toContain('Stock items');
  expect(document.body.textContent).toContain('In stock');
  expect(send).not.toHaveBeenCalled();
  await click('Add to my app');
  await settle();
  expect(send).toHaveBeenCalledWith(
    '/api/shell/templates',
    expect.objectContaining({
      body: JSON.stringify({ id: 'stock-suppliers' }),
    }),
  );
  expect(send).toHaveBeenCalledWith(
    '/api/shell/changes/apply',
    expect.anything(),
  );
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it('shows the server’s reason inline when a template cannot be added', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error:
              'Your app already has something with one of this template’s names.',
          }),
          { status: 409 },
        ),
    ),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { templates, templateId: null } } as never,
  });
  await settle();
  const click = async (label: string) => {
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent?.includes(label))
      ?.click();
    await settle();
  };
  await click('Stock and suppliers');
  await click('Add to my app');
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'already has something',
  );
  expect(navigation.goto).not.toHaveBeenCalled();
});

it('shows the requested template for review without installing it', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { templates, templateId: 'stock-suppliers' } } as never,
  });

  await settle();

  expect(document.body.textContent).toContain('Stock items');
  expect(document.body.textContent).toContain('In stock');
  expect(document.body.textContent).toContain('Add to my app');
  expect(send).not.toHaveBeenCalled();
  expect(navigation.goto).not.toHaveBeenCalled();
});
