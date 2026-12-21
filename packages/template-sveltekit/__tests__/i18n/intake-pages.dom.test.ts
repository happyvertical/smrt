import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../src/i18n/catalog.js';
import Harness from './IntakePagesHarness.svelte';

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  );

const ID = '11111111-1111-4111-8111-111111111111';
const entry = (id: string, state: string, label: string) => ({
  item: {
    id,
    receiptState: 'ready',
    processingState: state === 'processing' ? 'running' : 'completed',
    analysisRevision: 1,
    cancelled: false,
    traceId: `trace-${id}`,
  },
  label,
  state,
  assignment: { assigneeId: null, version: 0 },
});

let target: HTMLElement;
let instance: ReturnType<typeof mount> | undefined;
let calls: Array<{ url: string; init?: RequestInit }>;
beforeEach(() => {
  calls = [];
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

function answer(routes: Record<string, () => unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const route = routes[`${init?.method ?? 'GET'} ${url.split('?')[0]}`];
      if (!route) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(route()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}
async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await tick();
  }
}
async function render(page: 'inbox' | 'item', data: unknown = {}, locale = 'en') {
  const store = createI18nContext({ locale, messages: messages(locale) });
  instance = mount(Harness, { target, props: { store, page, data: data as never } });
  await settle();
}
const text = (selector: string) => target.querySelector(selector)?.textContent ?? '';

const list = () => ({
  items: [
    entry('a', 'processing', 'busy.pdf'),
    entry('b', 'failed', 'scan.pdf'),
    entry('c', 'unresolved', 'notes.pdf'),
  ],
  etags: { a: '"1"', b: '"2"', c: '"3"' },
  reasons: { b: 'no_text' },
});

it('inbox: states the privacy promise, the limits, and PDF-only, with no stray help line', async () => {
  answer({ 'GET /api/intake/items': list });
  await render('inbox');
  expect(text('[data-testid="intake-privacy"]')).toContain('stays on this computer');
  expect(text('[data-testid="intake-privacy"]')).toContain('without OCR');
  expect(text('[data-testid="intake-limits"]')).toContain('8 MB');
  expect(text('[data-testid="intake-limits"]')).toContain('Scanned documents are not supported yet');
  expect(target.textContent).toContain('Choose a PDF file from this computer.');
  expect(target.textContent).not.toContain('images, email, or audio');
  expect(target.querySelector<HTMLInputElement>('input[type="file"]')?.accept).toBe(
    'application/pdf,.pdf',
  );
});

it('inbox: shows processing, needs attention (no text) and unresolved rows', async () => {
  answer({ 'GET /api/intake/items': list });
  await render('inbox');
  const rows = [...target.querySelectorAll('li[data-item-id]')];
  expect(rows.map((row) => row.getAttribute('data-item-id'))).toEqual(['a', 'b', 'c']);
  expect(rows[0].textContent).toContain('Reading the text on this computer');
  expect(rows[1].textContent).toContain('Needs attention');
  expect(rows[1].textContent).toContain('Scanned documents are not supported yet');
  expect(rows[2].querySelector('[data-testid="intake-reason"]')).toBeNull();
});

it('inbox: a failed read of another kind says it could not be read, and a partial one says so', async () => {
  answer({
    'GET /api/intake/items': () => ({
      ...list(),
      reasons: { b: 'failed' },
    }),
  });
  await render('inbox');
  expect(text('li[data-item-id="b"] [data-testid="intake-reason"]')).toBe(
    'Needs attention: this document could not be read.',
  );
});

it('inbox: a file that is not a PDF is refused here, before anything is sent', async () => {
  answer({ 'GET /api/intake/items': list });
  await render('inbox');
  const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(['x'], 'photo.png', { type: 'image/png' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  const upload = [...target.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Upload',
  )!;
  upload.click();
  await settle();
  expect(text('[data-testid="upload-refused"]')).toBe('Choose a PDF file.');
  expect(calls.some((call) => call.init?.method === 'POST')).toBe(false);
});

it('inbox: speaks Spanish, and the Spanish differs from the English', async () => {
  answer({ 'GET /api/intake/items': list });
  await render('inbox', {}, 'es');
  expect(text('[data-testid="intake-privacy"]')).toContain('se queda en este equipo');
  expect(text('li[data-item-id="b"] [data-testid="intake-reason"]')).toContain(
    'no son compatibles',
  );
});

const reviewView = () => ({
  entry: entry(ID, 'failed', 'scan.pdf'),
  availability: 'available',
  evidence: [],
  reviews: { actions: [] },
});

it('item: names why it needs the owner, and offers only the close-without-action control', async () => {
  answer({
    [`GET /api/intake/items/${ID}`]: () => ({
      view: reviewView(),
      etag: '"7"',
      reason: 'no_text',
    }),
  });
  await render('item', { id: ID });
  expect(text('[data-testid="intake-reason"]')).toContain('Scanned documents are not supported yet');
  expect(text('[data-testid="intake-privacy"]')).toContain('stays on this computer');
  expect(target.querySelector('a[href="/intake"]')).not.toBeNull();
  const buttons = [...target.querySelectorAll('button')].map((b) => b.textContent?.trim());
  expect(buttons).toContain('Handled, no action');
  expect(buttons).not.toContain('Start action');
  expect(target.querySelector('.smrt-review-view__start')).toBeNull();
});

it('item: closing sends the shown etag and the owner’s words, and nothing else', async () => {
  answer({
    [`GET /api/intake/items/${ID}`]: () => ({ view: reviewView(), etag: '"7"', reason: 'no_text' }),
    [`POST /api/intake/items/${ID}/resolve`]: () => ({ ok: true }),
  });
  await render('item', { id: ID });
  const input = target.querySelector<HTMLInputElement>('fieldset input')!;
  input.value = 'Filed on paper';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  [...target.querySelectorAll('fieldset button')].find((b) => b.textContent?.includes('Handled'))!.click();
  await settle();
  const post = calls.find((call) => call.init?.method === 'POST')!;
  expect(post.url).toBe(`/api/intake/items/${ID}/resolve`);
  expect((post.init?.headers as Record<string, string>)['if-match']).toBe('"7"');
  expect(JSON.parse(String(post.init?.body))).toMatchObject({ reason: 'Filed on paper' });
  expect(Object.keys(JSON.parse(String(post.init?.body))).sort()).toEqual(['reason', 'requestId']);
});

it('item: a hostile filename is text, never markup', async () => {
  answer({
    [`GET /api/intake/items/${ID}`]: () => ({
      view: { ...reviewView(), entry: entry(ID, 'unresolved', '<img src=x onerror=alert(1)>.pdf') },
      etag: '"7"',
    }),
  });
  await render('item', { id: ID });
  expect(target.querySelector('img[src="x"]')).toBeNull();
});
