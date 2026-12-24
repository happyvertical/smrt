import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../src/i18n/catalog.js';
import Harness from './AttentionPagesHarness.svelte';

vi.mock('$app/forms', () => ({
  enhance: () => ({ destroy() {} }),
  invalidateAll: async () => {},
}));

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  );

let target: HTMLElement;
let instance: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  target.remove();
  vi.unstubAllGlobals();
});

async function render(page: 'attention' | 'approvals', data: unknown, locale = 'en') {
  if (page === 'attention')
    data = { openTotal: 0, history: [], historyTotal: 0, ...(data as object) };
  const store = createI18nContext({ locale, messages: messages(locale) });
  instance = mount(Harness, { target, props: { store, page, data: data as never } });
  await tick();
}
const item = (id: string, title: string, kind: 'approval' | 'change', href: string) => ({
  sourceId: kind === 'approval' ? 'approvals' : 'changes',
  key: `k-${id}`,
  id,
  tenantId: 't',
  recipient: { type: 'human', id: 'u' },
  title,
  status: 'pending',
  href,
  data: { kind },
});

it('attention: says so naturally when nothing needs the owner', async () => {
  await render('attention', { items: [], unavailable: [] });
  expect(target.querySelector('[data-testid="attention-empty"]')?.textContent).toContain(
    'You’re all caught up',
  );
  expect(target.querySelector('[data-testid="attention-unavailable"]')).toBeNull();
  expect(target.querySelector('[data-smrt-component="AttentionCount"]')).toBeNull();
});

it('attention: lists each item with its kind and a link to where it is resolved', async () => {
  await render('attention', {
    items: [
      item('a1', 'Disable the Customers list', 'approval', '/approvals'),
      item('c1', 'march.xlsx', 'change', '/workbook?proposal=c1'),
    ],
    unavailable: [],
  });
  const links = [...target.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
  expect(links).toEqual([
    ['Disable the Customers list', '/approvals'],
    ['march.xlsx', '/workbook?proposal=c1'],
  ]);
  expect(target.textContent).toContain('Waiting for your approval');
  expect(target.textContent).toContain('Workbook import waiting to apply');
  expect(target.querySelector('[data-smrt-component="AttentionCount"]')?.textContent).toBe('2');
  expect(target.querySelector('[data-testid="attention-empty"]')).toBeNull();
});

it('attention: an unreadable source is a warning, never the empty state', async () => {
  await render('attention', { items: [], unavailable: ['approvals'] });
  expect(target.querySelector('[data-testid="attention-unavailable"] [role="alert"]')).not.toBeNull();
  expect(target.querySelector('[data-testid="attention-empty"]')).toBeNull();
  // The readable items still show beside the warning.
  await unmount(instance!);
  target.innerHTML = '';
  await render('attention', {
    items: [item('c1', 'march.xlsx', 'change', '/workbook?proposal=c1')],
    unavailable: ['approvals'],
  });
  expect(target.textContent).toContain('march.xlsx');
  expect(target.querySelector('[data-testid="attention-unavailable"]')).not.toBeNull();
});

const approval = {
  id: 'ap-1',
  revision: 'rev-1',
  requester: { kind: 'client', name: 'Claude Code' },
  tool: 'recipes.disable',
  summary: 'Turn off the Customers list',
  args: { id: 'host.customers', note: { nested: true } },
  expiresAt: 1,
};

it('approvals: shows what is asked, by what, the exact action and the consequences', async () => {
  await render('approvals', { approvals: [approval], unavailable: false });
  const text = target.textContent ?? '';
  expect(text).toContain('Turn off the Customers list');
  expect(text).toContain('Claude Code (connected AI)');
  expect(target.querySelector('code')?.textContent).toBe('recipes.disable');
  expect(text).toContain('host.customers');
  expect(text).toContain('"nested": true');
  expect(text).toContain('If you approve, this runs once, as you.');
  expect(text).toContain('It can remove or turn off parts of your app.');
  expect(text).toContain('If you reject, it is cancelled and nothing changes.');
  expect([...target.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Approve', 'Reject']);
});

it('approvals: shows the values as the owner reads them, with the request itself behind', async () => {
  const held = {
    ...approval,
    tool: 'customers.create',
    summary: 'Add to Customers',
    args: { creditLimit: 125_000 },
    details: [{ label: 'Credit limit', value: '1250.00' }],
  };
  await render('approvals', { approvals: [held], unavailable: false });
  const request = target.querySelector('details')!;
  expect(request.open).toBe(false);
  expect(request.textContent).toContain('125000');
  request.remove();
  expect(target.textContent).toContain('1250.00');
  expect(target.textContent).not.toContain('125000');
});

it('approvals: empty and unavailable are different states', async () => {
  await render('approvals', { approvals: [], unavailable: false });
  expect(target.querySelector('[data-testid="approvals-empty"]')?.textContent).toContain('Nothing to approve');
  await unmount(instance!);
  target.innerHTML = '';
  await render('approvals', { approvals: [], unavailable: true });
  expect(target.querySelector('[data-testid="approvals-empty"]')).toBeNull();
  expect(target.querySelector('[data-testid="approvals-unavailable"]')).not.toBeNull();
});

it('approvals: a decision names the approval id and the revision shown, to the one decide route', async () => {
  const fetchMock = vi.fn(async () => Response.json({ approval: { status: 'succeeded' } }));
  vi.stubGlobal('fetch', fetchMock);
  await render('approvals', { approvals: [approval], unavailable: false });
  const [approve] = [...target.querySelectorAll('button')];
  approve.click();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/assistant/approvals/ap-1/decide');
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual({ approve: true, expectedRevision: 'rev-1' });
});

it('approvals: reject sends approve:false; a 409 is explained and nothing is claimed as done', async () => {
  const fetchMock = vi.fn(async () => Response.json({ code: 'stale_revision' }, { status: 409 }));
  vi.stubGlobal('fetch', fetchMock);
  await render('approvals', { approvals: [approval], unavailable: false });
  const [, reject] = [...target.querySelectorAll('button')];
  reject.click();
  await vi.waitFor(() => expect(target.textContent).toContain('This request changed or was already decided.'));
  expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
    approve: false,
    expectedRevision: 'rev-1',
  });
  expect(target.textContent).not.toContain('Approved and done.');
});

it('attention: the summary says where questions are answered', async () => {
  await render('attention', { items: [], unavailable: [] }, 'es');
  expect(target.textContent).toContain('Responde las preguntas aquí');
});

it('approvals and attention are translated', async () => {
  await render('approvals', { approvals: [approval], unavailable: false }, 'es');
  expect([...target.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Aprobar', 'Rechazar']);
  expect(target.textContent).toContain('Solicitado por');
});

it('attention: a document row has its own translated title and kind, and links to the document', async () => {
  const row = {
    sourceId: 'documents',
    key: 'k-doc',
    id: 'document-1',
    tenantId: 't',
    recipient: { type: 'human', id: 'u' },
    title: 'A document needs your review',
    status: 'pending',
    href: '/intake/1',
    data: { kind: 'document' },
  };
  await render('attention', { items: [row], unavailable: [] });
  expect(target.textContent).toContain('A document needs your review');
  expect(target.textContent).toContain('Document waiting for your review');
  expect(target.querySelector('a[href="/intake/1"]')).not.toBeNull();
  if (instance) await unmount(instance);
  target.replaceChildren();
  await render('attention', { items: [row], unavailable: [] }, 'es');
  expect(target.textContent).toContain('Un documento necesita tu revisión');
  expect(target.textContent).toContain('Documento pendiente de tu revisión');
  expect(target.textContent).not.toContain('Unknown');
});

it('approvals: a second press while a decision is being sent is ignored, and the button shows it is busy', async () => {
  let answer: (response: Response) => void = () => {};
  const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
  vi.stubGlobal('fetch', fetchMock);
  await render('approvals', { approvals: [approval], unavailable: false });
  const [approve, reject] = [...target.querySelectorAll('button')];
  approve.click();
  approve.click();
  reject.click();
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(approve.getAttribute('aria-busy')).toBe('true');
  expect(reject.disabled).toBe(true);
  answer(Response.json({ approval: { status: 'succeeded' } }));
  await vi.waitFor(() => expect(approve.disabled).toBe(false));
});

it('attention and approvals each say what belongs there', async () => {
  await render('attention', { items: [], unavailable: [] });
  expect(target.querySelector('h1')?.textContent).toBe('Needs your attention');
  expect(target.textContent).toContain('waiting for you');
  await unmount(instance!);
  target.innerHTML = '';
  await render('approvals', { approvals: [], unavailable: false });
  expect(target.querySelector('h1')?.textContent).toBe('Actions to approve');
  expect(target.textContent).toContain('Nothing here happens until you approve it.');
});
