import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ContextHelpReply } from '../help.ts';
import ContextHelp from './ContextHelp.svelte';

let container: HTMLDivElement;
let component: ReturnType<typeof mount>;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  component = mount(ContextHelp, {
    target: container,
    props: {
      context: { view: 'detail', name: 'Sale' },
      manualAvailable: true,
      version: 5,
    },
  });
});
afterEach(() => {
  unmount(component);
  vi.unstubAllGlobals();
  container.remove();
});

const chapter: ContextHelpReply = {
  chapter: {
    version: 5,
    view: 'detail',
    title: '<img src="bad" onerror="doBadThing()">',
    fields: [
      {
        label: 'Amount',
        type: 'money',
        currency: 'CAD',
        required: false,
        calculated: false,
      },
    ],
    tasks: [{ label: 'Browse sales', href: '/m/Sale' }],
    reports: [],
  },
  manual: { label: 'Records', href: '/help/using#records' },
};
const reply = () => new Response(JSON.stringify(chapter));
const shortcut = (key: string, options: KeyboardEventInit = {}) =>
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key, cancelable: true, ...options }),
  );

it('opens context, interprets labels as text, and returns focus on Escape', async () => {
  const fetchMock = vi.fn().mockImplementation(async () => reply());
  vi.stubGlobal('fetch', fetchMock);
  const button = container.querySelector<HTMLButtonElement>('[aria-controls]');
  const panel = container.querySelector('aside');
  if (!button || !panel) throw new Error('Page Help did not mount');
  button.focus();
  button.click();
  await vi.waitFor(() => expect(panel.textContent).toContain('Amount'));
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(panel.querySelector('h2'));
  expect(panel.querySelector('img')).toBeNull();
  expect(panel.querySelector('[href="/help/using#records"]')?.textContent).toBe(
    'Records',
  );
  expect(panel.querySelector('[href="/help"]')?.textContent).toBe(
    'Open full manual',
  );
  expect(fetchMock.mock.calls[0][0]).toBe(
    '/api/shell/help/context?view=detail&name=Sale',
  );
  shortcut('Escape');
  await tick();
  expect(panel.hidden).toBe(true);
  expect(document.activeElement).toBe(button);
});

it('restores the in-progress field after a shortcut and cancels stale fetches', async () => {
  let resolve: (value: Response) => void = () => {};
  const fetchMock = vi.fn().mockImplementation(
    () =>
      new Promise<Response>((done) => {
        resolve = done;
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const field = document.createElement('input');
  container.appendChild(field);
  field.focus();
  shortcut('F1');
  await tick();
  expect(fetchMock).toHaveBeenCalledOnce();
  shortcut('Escape');
  flushSync();
  expect(document.activeElement).toBe(field);
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  resolve(reply());
  await tick();
  expect(container.querySelector('aside')?.textContent).not.toContain('Amount');
  shortcut('?', { metaKey: true });
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('raises Help in the non-modal top layer, then closes it and restores pointer focus', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => reply()),
  );
  const button = container.querySelector<HTMLButtonElement>('[aria-controls]');
  const panel = container.querySelector('aside');
  if (!button || !panel) throw new Error('Page Help did not mount');
  const showPopover = vi.fn();
  const hidePopover = vi.fn();
  Object.assign(panel, { showPopover, hidePopover });
  button.click();
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(panel.querySelector('h2')),
  );
  expect(panel.getAttribute('popover')).toBe('manual');
  expect(showPopover).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(panel.querySelector('h2'));
  panel.querySelector('button')?.click();
  await tick();
  expect(hidePopover).toHaveBeenCalledOnce();
  expect(panel.hidden).toBe(true);
  expect(document.activeElement).toBe(button);
});

it('keeps inline Help usable if the browser denies opening a popover', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => reply()),
  );
  const button = container.querySelector<HTMLButtonElement>('[aria-controls]');
  const panel = container.querySelector('aside');
  if (!button || !panel) throw new Error('Page Help did not mount');
  const hidePopover = vi.fn();
  Object.assign(panel, {
    showPopover: () => {
      throw new Error('Popover unavailable');
    },
    hidePopover,
  });
  button.click();
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(panel.querySelector('h2')),
  );
  expect(panel.hasAttribute('popover')).toBe(false);
  expect(panel.hidden).toBe(false);
  expect(document.activeElement).toBe(panel.querySelector('h2'));
  shortcut('Escape');
  await tick();
  expect(hidePopover).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button);
});
