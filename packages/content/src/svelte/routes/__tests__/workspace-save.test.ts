// @vitest-environment jsdom

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import ContentWorkspaceRoute from '../ContentWorkspaceRoute.svelte';

vi.mock(
  '../../components/GovernedContentEditor.svelte',
  () => import('./workspace-save-harness.svelte'),
);

const mounted: Array<ReturnType<typeof mount>> = [];

afterEach(() => {
  while (mounted.length) unmount(mounted.pop()!);
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

type Call = { method: string; path: string; body?: Record<string, unknown> };

/** A content API that records writes; `saveStatus` answers the create. */
function stubApi(saveStatus: number) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = String(url).replace('/api/v1', '').split('?')[0];
      if (method !== 'GET') {
        calls.push({ method, path, body: JSON.parse(String(init?.body)) });
      }
      if (method === 'POST' && path === '/contents') {
        return saveStatus < 300
          ? Response.json({ id: 'new-1', title: 'With facts' })
          : new Response('refused', { status: saveStatus });
      }
      return Response.json({ data: [] });
    }),
  );
  return calls;
}

function render() {
  const target = document.createElement('div');
  document.body.appendChild(target);
  mounted.push(
    mount(ContentWorkspaceRoute, { target, props: { embedded: true } }),
  );
  return target;
}

function button(target: HTMLElement, text: string) {
  return [...target.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

async function click(target: HTMLElement, text: string) {
  await vi.waitFor(() => expect(button(target, text)).toBeTruthy());
  button(target, text)!.click();
  flushSync();
}

it('keeps the editor and the draft when a save is refused', async () => {
  const calls = stubApi(403);
  const target = render();
  await click(target, 'Add Content');
  const title = () =>
    target.querySelector<HTMLInputElement>('input.document-title-input');
  await vi.waitFor(() => expect(title()).toBeTruthy());
  title()!.value = 'Unsaved draft';
  title()!.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();

  target.querySelector('form')!.requestSubmit();

  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'refused',
    ),
  );
  expect(calls).toHaveLength(1);
  expect(title()?.value).toBe('Unsaved draft');
});

it('saves a new governed article, then links the chosen facts', async () => {
  const calls = stubApi(201);
  const target = render();
  await click(target, 'Create governed article');
  await click(target, 'Save governed');

  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[0]).toEqual({
    method: 'POST',
    path: '/contents',
    body: { type: 'article', title: 'With facts' },
  });
  expect(calls[1]).toEqual({
    method: 'PUT',
    path: '/contents/new-1/facts',
    body: { factIds: ['fact-1'] },
  });
});
