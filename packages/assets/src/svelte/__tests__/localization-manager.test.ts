// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import AssetManager from '../AssetManager.svelte';
import Harness from './media-localization-harness.svelte';

vi.mock('../AssetList.svelte', async () => ({
  default: (await import('./date-child-probe.svelte')).default,
}));
vi.mock('../AssetDetail.svelte', async () => ({
  default: (await import('./date-child-probe.svelte')).default,
}));
it.each([
  undefined,
  'America/Edmonton',
])('forwards the documented manager zone to both date-bearing children: %s', async (timeZone) => {
  const target = document.createElement('div');
  document.body.append(target);
  const instance = mount(Harness, {
    target,
    props: {
      component: AssetManager,
      props: { initialView: 'list', timeZone },
      snapshot: { locale: 'en', messages: {} },
    },
  });
  try {
    flushSync();
    expect(
      [...target.querySelectorAll('[data-testid=date-child-zone]')].map(
        (el) => el.textContent,
      ),
    ).toEqual([timeZone ?? 'UTC', timeZone ?? 'UTC']);
    instance.switchSnapshot({ locale: 'es', messages: {} });
    flushSync();
    expect(
      [...target.querySelectorAll('[data-testid=date-child-zone]')].map(
        (el) => el.textContent,
      ),
    ).toEqual([timeZone ?? 'UTC', timeZone ?? 'UTC']);
  } finally {
    await unmount(instance);
    target.remove();
  }
});
