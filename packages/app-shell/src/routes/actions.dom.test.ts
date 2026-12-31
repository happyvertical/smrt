// The Actions pages in a browser (#6693): the list, the form made from an
// operation's schema, what is sent, and what a person is told afterwards.
import { operationFormView } from '@happyvertical/smrt-svelte/operations/forms';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  operationForm,
  type PackageOperationView,
} from '../lib/ui/operation-forms.ts';
import ActionsPage from './actions/+page.svelte';
import ActionPage from './actions/[recipe]/[operation]/+page.svelte';

vi.mock('$app/navigation', () => ({
  invalidate: vi.fn(async () => {}),
  goto: vi.fn(async () => {}),
}));
let container: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  if (component) unmount(component);
  component = undefined;
  container.remove();
  vi.unstubAllGlobals();
});

const KEY = '2f1c9a56-0b0e-4f0a-9d57-3c2a1b0e4d11';
const id = { type: 'string', minLength: 1 };
const receive: PackageOperationView = {
  recipe: 'stock.basic',
  name: 'postReceipt',
  description: 'Receive available stock.',
  effect: 'write',
  inputSchema: {
    type: 'object',
    properties: {
      operationId: id,
      skuId: id,
      qty: { type: 'number' },
      note: { type: 'string' },
    },
    required: ['operationId', 'skuId', 'qty'],
  },
};
const models = { Item: { extends: '@acme/catalog:Sku', label: 'Items' } };

async function data(info = receive, missing: object[] = []) {
  const admitted = operationForm(info, models);
  if (!admitted) throw new Error('no form');
  return {
    recipe: info.recipe,
    operation: info.name,
    title: 'Post receipt',
    effect: info.effect,
    admitted,
    view: await operationFormView(admitted, async () => [
      { id: 'sku-1', label: 'Mug' },
    ]),
    missing,
    rows: null,
    operationId: KEY,
  };
}

const field = (name: string) =>
  container.querySelector<HTMLInputElement | HTMLSelectElement>(
    `[name="${name}"]`,
  );
function type(name: string, value: string) {
  const input = field(name);
  if (!input) throw new Error(`no field ${name}`);
  input.value = value;
  input.dispatchEvent(
    new Event(input.tagName === 'SELECT' ? 'change' : 'input', {
      bubbles: true,
    }),
  );
}
const submit = () =>
  container
    .querySelector('form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

it('lists each recipe’s actions, or says there are none', async () => {
  component = mount(ActionsPage, {
    target: container,
    props: {
      data: {
        groups: [
          {
            recipe: 'stock.basic',
            actions: [
              {
                href: '/actions/stock.basic/postReceipt',
                title: 'Post receipt',
                description: 'Receive available stock.',
              },
            ],
          },
        ],
      },
    } as never,
  });
  await tick();
  expect(container.querySelector('h2')?.textContent).toBe('Stock basic');
  const link = container.querySelector('a[href$="/postReceipt"]');
  expect(link?.textContent).toContain('Post receipt');
  expect(link?.textContent).toContain('Receive available stock.');
  unmount(component);
  component = mount(ActionsPage, {
    target: container,
    props: { data: { groups: [] } } as never,
  });
  await tick();
  expect(container.textContent).toContain('no actions to run here yet');
});

it('sends what was typed, says it is done, and takes a new key', async () => {
  const sent = vi.fn(
    async (_path: string, _init: RequestInit) =>
      new Response(
        JSON.stringify({ status: 'done', result: { skuCode: 'MUG-1' } }),
      ),
  );
  vi.stubGlobal('fetch', sent);
  component = mount(ActionPage, {
    target: container,
    props: { data: await data() } as never,
  });
  await tick();
  // The request key rides along unseen; it is never a box to fill in.
  expect(field('operationId')?.type).toBe('hidden');
  expect(field('operationId')?.value).toBe(KEY);
  expect(
    [...(field('skuId') as HTMLSelectElement).options].map((o) => o.text),
  ).toContain('Mug');
  type('skuId', 'sku-1');
  type('qty', '5');
  await tick();
  submit();
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  const [path, init] = sent.mock.calls[0];
  expect(path).toBe('/api/shell/package-operations/stock.basic/postReceipt');
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual({
    operationId: KEY,
    skuId: 'sku-1',
    qty: 5,
  });
  await vi.waitFor(() =>
    expect(
      container.querySelector('[role="status"] p')?.textContent?.trim(),
    ).toBe('Done.'),
  );
  // What the action answered is there to read: the next one may ask for it.
  expect(
    [...container.querySelectorAll('[role="status"] li')].map(
      (line) => line.textContent,
    ),
  ).toEqual(['Sku code: MUG-1']);
  // The next thing recorded is a new request.
  expect(field('operationId')?.value).toMatch(/^[\da-f-]{36}$/);
  expect(field('operationId')?.value).not.toBe(KEY);
  expect(field('qty')?.value).toBe('');
});

it('shows the package’s own reason, and keeps what was typed and its key', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: 'Insufficient stock: 5 available.' }),
          { status: 400 },
        ),
    ),
  );
  component = mount(ActionPage, {
    target: container,
    props: { data: await data() } as never,
  });
  await tick();
  type('skuId', 'sku-1');
  type('qty', '99');
  await tick();
  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Insufficient stock: 5 available.',
    ),
  );
  expect(field('qty')?.value).toBe('99');
  // Trying again is the same request: it cannot be recorded twice.
  expect(field('operationId')?.value).toBe(KEY);
});

it('asks for what is missing before sending anything', async () => {
  const sent = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', sent);
  component = mount(ActionPage, {
    target: container,
    props: {
      data: await data(receive, [
        { label: 'Items', model: 'Item', addable: true },
      ]),
    } as never,
  });
  await tick();
  expect(container.querySelector('a[href="/m/Item"]')?.textContent).toBe(
    'Add one first',
  );
  type('skuId', 'sku-1');
  await tick();
  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Check Qty.',
    ),
  );
  expect(sent).not.toHaveBeenCalled();
});

it('says an action that cannot be undone waits for approval', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ status: 'pending_approval', approvalId: 'a1' }),
          { status: 202 },
        ),
    ),
  );
  component = mount(ActionPage, {
    target: container,
    props: { data: await data({ ...receive, effect: 'destructive' }) } as never,
  });
  await tick();
  expect(container.textContent).toContain('waits for your approval');
  type('skuId', 'sku-1');
  type('qty', '1');
  await tick();
  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('a[href="/approvals"]')).toBeTruthy(),
  );
  expect(container.textContent).not.toContain('Done.');
});
