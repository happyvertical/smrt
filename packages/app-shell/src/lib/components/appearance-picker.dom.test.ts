import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AppearancePickerHarness from './AppearancePickerHarness.svelte';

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
const mountPicker = async (
  accent: { light: string | null; dark: string | null } | null,
) => {
  component = mount(AppearancePickerHarness, {
    target: document.body,
    props: { accent },
  });
  await tick();
};
const radios = () => [
  ...document.querySelectorAll<HTMLInputElement>('input[name="theme-palette"]'),
];
const checked = () => radios().find((r) => r.checked)?.value;
const ACCENT = { light: '#1a1a1a', dark: '#e6e6e6' };

it('a product accent leads the colour row as Default and is selected until another colour is picked', async () => {
  await mountPicker(ACCENT);
  expect(radios().map((r) => r.value)).toEqual([
    '',
    'blue',
    'violet',
    'teal',
    'green',
    'orange',
    'rose',
  ]);
  const first = radios()[0].closest('label');
  expect(first?.textContent?.trim()).toBe('Default');
  // Blue is the provider's palette, but it is not the one in use.
  expect(checked()).toBe('');
  expect(first?.getAttribute('data-selected')).toBe('true');
  expect(first?.style.getPropertyValue('--smrt-app-shell-swatch')).toBe(
    '#1a1a1a',
  );
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    false,
  );
});

it('picking teal selects it, and picking Default again clears the pick', async () => {
  await mountPicker(ACCENT);
  document
    .querySelector<HTMLInputElement>(
      'input[name="theme-preset"][value="native"]',
    )
    ?.click();
  await tick();
  expect(document.documentElement.getAttribute('data-theme')).toBe('native');
  expect(checked()).toBe('');
  radios()
    .find((r) => r.value === 'teal')
    ?.click();
  await tick();
  expect(checked()).toBe('teal');
  expect(
    document.documentElement.getAttribute('data-palette-picked'),
  ).not.toBeNull();
  radios()[0].click();
  await tick();
  expect(checked()).toBe('');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    false,
  );
});

it('without an accent the picker leaves Blue available as an explicit choice', async () => {
  await mountPicker(null);
  expect(radios().map((r) => r.value)).toEqual([
    'blue',
    'violet',
    'teal',
    'green',
    'orange',
    'rose',
  ]);
  expect(checked()).toBeUndefined();
  expect(document.body.textContent).not.toContain('Default');
  radios()[0].click();
  await tick();
  expect(checked()).toBe('blue');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    true,
  );
});
