import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import QaOverlay from '../../cookbook-template/src/lib/components/QaOverlay.svelte';

const report = {
  enabled: false,
  sessionId: null,
  startedAt: null,
  markers: [],
  build: { revision: null, version: null, fingerprint: null },
};

afterEach(() => vi.unstubAllGlobals());

it('places the non-modal QA controls above isolated main chrome and dismisses without intercepting outside actions', async () => {
  const fetch = vi.fn(async () => Response.json(report));
  vi.stubGlobal('fetch', fetch);
  const shell = document.createElement('div');
  shell.dataset.smrtComponent = 'AdminShell';
  const main = document.createElement('main');
  main.style.isolation = 'isolate';
  const outside = document.createElement('button');
  outside.textContent = 'Sales';
  shell.append(main, outside);
  document.body.append(shell);
  const overlay = mount(QaOverlay, { target: main });
  let mounted = true;
  try {
    await tick();
    outside.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3' }));
    await vi.waitFor(() => expect(shell.querySelector('[aria-label="Local QA"]')).toBeTruthy());
    const hud = shell.querySelector('[aria-label="Local QA"]')!;
    expect(hud.parentElement).toBe(shell);
    expect(main.contains(hud)).toBe(false);
    await vi.waitFor(() => expect(hud.querySelector('button')).toBe(document.activeElement));
    const enable = [...hud.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Enable QA');
    await vi.waitFor(() => expect(enable?.disabled).toBe(false));
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    window.dispatchEvent(escape);
    await tick();
    expect(escape.defaultPrevented).toBe(true);
    expect(shell.querySelector('[aria-label="Local QA"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3' }));
    await vi.waitFor(() => expect(shell.querySelector('[aria-label="Local QA"]')).toBeTruthy());
    const pointer = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    outside.dispatchEvent(pointer);
    await tick();
    expect(pointer.defaultPrevented).toBe(false);
    expect(shell.querySelector('[aria-label="Local QA"]')).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3' }));
    await vi.waitFor(() => expect(shell.querySelector('[aria-label="Local QA"]')).toBeTruthy());
    await unmount(overlay);
    mounted = false;
    expect(shell.querySelector('[aria-label="Local QA"]')).toBeNull();
    const callCount = fetch.mock.calls.length;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3' }));
    await tick();
    expect(fetch.mock.calls.length).toBe(callCount);
  } finally {
    if (mounted) await unmount(overlay);
    shell.remove();
  }
});
