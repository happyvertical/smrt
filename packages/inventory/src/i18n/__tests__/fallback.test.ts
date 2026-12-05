// @vitest-environment jsdom

import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import Harness from './FallbackHarness.svelte';

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  document.body.innerHTML = '';
});
async function submit() {
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
}
describe('inventory error provenance', () => {
  it('translates only the owned fallback and reacts after the failed action', async () => {
    component = mount(Harness, { target: document.body });
    flushSync();
    await submit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'No se pudo guardar la ubicación.',
    );
    document.querySelector('button')!.click();
    await tick();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Unable to save location.',
    );
  });
  it('retains caller error text even when it equals a known catalog key', async () => {
    component = mount(Harness, {
      target: document.body,
      props: { hostError: true },
    });
    flushSync();
    await submit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'inventory.location_form.unable_to_save_location',
    );
    document.querySelector('button')!.click();
    await tick();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'inventory.location_form.unable_to_save_location',
    );
  });
});
