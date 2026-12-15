import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AppearanceSyncHarness from './AppearanceSyncHarness.svelte';

let component: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-palette-picked');
  document.documentElement.removeAttribute('data-palette');
  vi.unstubAllGlobals();
});
const radio = (value: string) =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      'input[name="theme-palette"]',
    ),
  ].find((r) => r.value === value);

it('saves one at a time, so a slow teal save cannot land after Default', async () => {
  const bodies: string[] = [];
  const releases: (() => void)[] = [];
  let active = 0;
  let overlap = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      active++;
      if (active > 1) overlap = true;
      bodies.push(init.body);
      await new Promise<void>((resolve) => releases.push(resolve));
      active--;
      return new Response('{}');
    }),
  );
  component = mount(AppearanceSyncHarness, { target: document.body });
  await tick();
  await tick();
  radio('teal')?.click();
  await tick();
  radio('')?.click();
  await tick();
  expect(bodies).toHaveLength(1);
  expect(JSON.parse(bodies[0]).palette).toBe('teal');
  releases[0]();
  await vi.waitFor(() => expect(bodies).toHaveLength(2));
  expect(JSON.parse(bodies[1]).palette).toBeNull();
  releases[1]();
  expect(overlap).toBe(false);
});

it('retries a failed density patch alongside a newer colour choice', async () => {
  const first = Promise.withResolvers<Response>();
  const save = vi.fn().mockResolvedValue(new Response('{}'));
  save.mockReturnValueOnce(first.promise);
  vi.stubGlobal('fetch', save);
  component = mount(AppearanceSyncHarness, { target: document.body });
  await tick();
  await tick();
  document
    .querySelector<HTMLInputElement>(
      '[aria-label="Density"] input[value="compact"]',
    )
    ?.click();
  await tick();
  expect(save).toHaveBeenCalledWith(
    '/api/shell/appearance',
    expect.objectContaining({
      body: JSON.stringify({ density: 'compact' }),
    }),
  );
  radio('teal')?.click();
  await tick();
  first.resolve(new Response('{}', { status: 503 }));
  await vi.waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(
      '/api/shell/appearance',
      expect.objectContaining({
        body: JSON.stringify({ density: 'compact', palette: 'teal' }),
      }),
    ),
  );
});
