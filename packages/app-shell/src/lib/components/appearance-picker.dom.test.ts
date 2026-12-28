import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { getThemeOptions, themeScript } from '@happyvertical/smrt-ui/themes';
import {
  type Component,
  type ComponentProps,
  mount,
  tick,
  unmount,
} from 'svelte';
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest';
import I18nHarness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from '../../i18n/catalog.js';
import AppearancePickerHarness from './AppearancePickerHarness.svelte';

let component: ReturnType<typeof mount> | undefined;
const save = vi.fn().mockResolvedValue(new Response('{}'));
beforeEach(() => {
  save.mockClear();
  vi.stubGlobal('fetch', save);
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
  props: ComponentProps<typeof AppearancePickerHarness>,
  store = createI18nContext(),
) => {
  component = mount(I18nHarness, {
    target: document.body,
    props: {
      store,
      component: AppearancePickerHarness as Component<Record<string, unknown>>,
      viewProps: props,
    },
  });
  await tick();
};
const radios = () => [
  ...document.querySelectorAll<HTMLInputElement>('input[name="theme-palette"]'),
];
const checked = () => radios().find((r) => r.checked)?.value;
const ACCENT = { light: '#1a1a1a', dark: '#e6e6e6' };

it.each([
  ['en', ['Theme', 'Colour', 'Density', 'Mode']],
  ['es', ['Tema', 'Color', 'Densidad', 'Modo']],
] as const)('names the four visible groups in order (%s)', async (locale, names) => {
  const store = createI18nContext();
  store.snapshot = {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  };
  await mountPicker({}, store);

  const picker = document.querySelector(
    '[data-smrt-component="AppearancePicker"]',
  );
  assert(picker);
  const groups = [...picker.querySelectorAll('fieldset, [role="radiogroup"]')];
  expect(groups).toHaveLength(names.length);
  for (const [index, group] of groups.entries()) {
    const labelId = group.getAttribute('aria-labelledby');
    assert(labelId);
    const label = document.getElementById(labelId);
    assert(label);
    expect(label.classList.contains('smrt-app-shell-appearance__legend')).toBe(
      true,
    );
    expect(label.hidden).toBe(false);
    expect(label.textContent?.trim()).toBe(names[index]);
    expect(group.hasAttribute('aria-label')).toBe(false);
  }
});

it('applies density immediately, caches it, and restores the owner’s saved choice', async () => {
  localStorage.removeItem('smrt-theme');
  await mountPicker({ persist: true });
  const option = (value: string) => {
    const input = document.querySelector<HTMLInputElement>(
      `[role="radiogroup"] input[value="${value}"]`,
    );
    assert(input);
    return input;
  };
  expect(option('comfortable').checked).toBe(true);
  option('compact').click();
  await tick();
  expect(document.documentElement.getAttribute('data-density')).toBe('compact');
  expect(JSON.parse(localStorage.getItem('smrt-theme') ?? '{}').density).toBe(
    'compact',
  );
  expect(save).toHaveBeenLastCalledWith(
    '/api/shell/appearance',
    expect.objectContaining({
      body: JSON.stringify({ density: 'compact' }),
    }),
  );

  if (component) await unmount(component);
  localStorage.setItem(
    'smrt-theme',
    JSON.stringify({ density: 'comfortable' }),
  );
  await mountPicker({
    persist: true,
    initialAppearance: {
      preset: 'smrt',
      colorScheme: 'system',
      palettePick: null,
      density: 'compact',
    },
  });
  expect(option('compact').checked).toBe(true);
  expect(document.documentElement.getAttribute('data-density')).toBe('compact');
  option('comfortable').click();
  await tick();
  expect(document.documentElement.getAttribute('data-density')).toBe(
    'comfortable',
  );
  expect(save).toHaveBeenLastCalledWith(
    '/api/shell/appearance',
    expect.objectContaining({
      body: JSON.stringify({ density: 'comfortable' }),
    }),
  );
  localStorage.removeItem('smrt-theme');
});

it('keeps one labelled theme radio per decorative thumbnail', async () => {
  await mountPicker({
    initialAppearance: {
      preset: 'native',
      colorScheme: 'dark',
      palettePick: 'teal',
    },
  });
  const choices = document.querySelectorAll<HTMLInputElement>(
    'input[name="theme-preset"]',
  );
  const options = getThemeOptions();
  expect(Array.from(choices, (choice) => choice.value)).toEqual(
    options.map((option) => option.value),
  );
  expect(Array.from(choices).filter((choice) => choice.checked)).toHaveLength(
    1,
  );
  for (const [index, choice] of Array.from(choices).entries()) {
    const name = choice.labels?.item(0);
    const thumbnail = name?.parentElement?.querySelector(
      '[data-smrt-component="ThemeThumbnail"]',
    );
    const preview = thumbnail?.querySelector('[data-theme]');
    expect(name?.textContent?.trim()).toBe(options[index].label);
    expect(thumbnail?.getAttribute('aria-hidden')).toBe('true');
    expect(preview?.getAttribute('data-theme')).toBe(choice.value);
    expect(preview?.getAttribute('data-color-scheme')).toBe('dark');
    expect(preview?.getAttribute('data-palette')).toBe(
      choice.value === 'happyvertical' ? null : 'teal',
    );
    expect(thumbnail?.querySelector('button, input, a, [tabindex]')).toBeNull();
  }
  expect(document.documentElement.dataset.theme).toBe('native');
  const glass = Array.from(choices).find((choice) => choice.value === 'glass');
  glass?.labels?.item(0).click();
  await tick();
  expect(glass?.checked).toBe(true);
  expect(document.documentElement.dataset.theme).toBe('glass');
});

it('a product accent leads the colour row as Default and is selected until another colour is picked', async () => {
  await mountPicker({ accent: ACCENT });
  expect(radios().map((r) => r.value)).toEqual([
    '',
    'blue',
    'violet',
    'teal',
    'green',
    'orange',
    'rose',
    'charcoal-gold',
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

it('shows localized palette labels and describes Default separately from Blue', async () => {
  const store = createI18nContext();
  const snapshot = (locale: string) => ({
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  });
  store.snapshot = snapshot('en');
  await mountPicker({}, store);

  const labels = () =>
    radios().map((radio) =>
      radio.labels?.[0]
        ?.querySelector('span:not([aria-hidden], .smrt-app-shell__sr-only)')
        ?.textContent?.trim(),
    );
  expect(labels()).toEqual([
    'Default',
    'Blue',
    'Violet',
    'Teal',
    'Green',
    'Orange',
    'Rose',
    'Charcoal Gold',
  ]);
  const [defaultRadio, blueRadio] = radios();
  expect(defaultRadio.value).toBe('');
  expect(blueRadio.value).toBe('blue');
  expect(
    defaultRadio.labels?.[0]?.querySelector(
      '[data-default][aria-hidden="true"]',
    ),
  ).toBeTruthy();
  expect(blueRadio.labels?.[0]?.querySelector('[data-default]')).toBeNull();
  const help = document.getElementById(
    defaultRadio.getAttribute('aria-describedby') ?? '',
  );
  expect(help?.textContent?.trim()).toBe('Default uses the product colour.');
  expect(checked()).toBe('');

  store.snapshot = snapshot('es');
  await tick();
  expect(labels()).toEqual([
    'Predeterminado',
    'Azul',
    'Violeta',
    'Verde azulado',
    'Verde',
    'Naranja',
    'Rosa',
    'Carbón y oro',
  ]);
  expect(help?.textContent?.trim()).toBe(
    'La opción predeterminada usa el color del producto.',
  );
  blueRadio.labels?.[0]?.click();
  await tick();
  expect(checked()).toBe('blue');
  defaultRadio.labels?.[0]?.click();
  await tick();
  expect(checked()).toBe('');

  document
    .querySelector<HTMLInputElement>(
      'input[name="theme-preset"][value="happyvertical"]',
    )
    ?.click();
  await tick();
  expect(radios().map((radio) => radio.value)).toEqual([
    'blue',
    'violet',
    'teal',
    'green',
    'orange',
    'rose',
    'charcoal-gold',
  ]);
  expect(radios().every((radio) => radio.matches(':disabled'))).toBe(true);
  expect(help?.isConnected).toBe(false);
  expect(document.body.textContent).toContain(
    'El aspecto HappyVertical mantiene sus propios colores.',
  );
});

it('picking teal selects it, and picking Default again clears the pick', async () => {
  await mountPicker({ accent: ACCENT });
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

it.each([
  'teal',
  undefined,
])('without an accent, Default clears an explicit Blue pick and restores the default on reload (product palette: %s)', async (palette) => {
  const initialAppearance = {
    preset: 'native',
    colorScheme: 'light',
    palettePick: null,
  } as const;
  await mountPicker({ initialAppearance, palette });
  expect(checked()).toBe('');
  expect(radios().map((r) => r.value)).toContain('blue');
  const defaultSwatch = radios()[0].closest('label');
  const defaultColour = defaultSwatch?.style.getPropertyValue(
    '--smrt-app-shell-swatch',
  );
  radios()
    .find((r) => r.value === 'blue')
    ?.click();
  await tick();
  expect(checked()).toBe('blue');
  expect(defaultSwatch?.style.getPropertyValue('--smrt-app-shell-swatch')).toBe(
    defaultColour,
  );
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    true,
  );
  radios()[0].click();
  await tick();
  expect(checked()).toBe('');
  expect(document.documentElement.getAttribute('data-palette')).toBe(
    palette ?? null,
  );
  expect(save).toHaveBeenLastCalledWith(
    '/api/shell/appearance',
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ palette: null }),
    }),
  );

  if (component) await unmount(component);
  await mountPicker({ initialAppearance, palette });
  expect(checked()).toBe('');
  expect(document.documentElement.getAttribute('data-palette')).toBe(
    palette ?? null,
  );
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    false,
  );
});

it.each([
  true,
  false,
])('a delayed palette save cannot overwrite Default on reload (older save succeeds: %s)', async (olderSucceeds) => {
  const older = Promise.withResolvers<void>();
  const writes: (string | null)[] = [];
  let storedPalette: string | null = 'rose';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const { palette } = JSON.parse(init.body) as { palette: string | null };
      writes.push(palette);
      if (palette === 'blue') {
        await older.promise;
        if (!olderSucceeds) throw new Error('save failed');
      }
      storedPalette = palette;
      return new Response('{}');
    }),
  );

  await mountPicker({ palette: 'teal' });
  radios()
    .find((radio) => radio.value === 'blue')
    ?.click();
  await tick();
  radios()
    .find((radio) => radio.value === 'green')
    ?.click();
  await tick();
  radios()[0].click();
  await tick();

  expect(checked()).toBe('');
  expect(writes).toEqual(['blue']);
  older.resolve();
  await vi.waitFor(() => expect(storedPalette).toBeNull());
  expect(writes).toEqual(['blue', null]);

  if (component) await unmount(component);
  await mountPicker({
    palette: 'teal',
    initialAppearance: {
      preset: 'smrt',
      colorScheme: 'light',
      palettePick: storedPalette,
    },
  });
  expect(checked()).toBe('');
  expect(document.documentElement.getAttribute('data-palette')).toBe('teal');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    false,
  );
});

it.each([
  true,
  false,
])('preserves the server choice before paint and after mount when writes fail (reads available: %s)', async (canRead) => {
  const initialAppearance = {
    preset: 'native',
    colorScheme: 'dark',
    palettePick: 'rose',
  } as const;
  const getItem = vi.fn(() =>
    JSON.stringify({
      preset: 'glass',
      colorScheme: 'light',
      palette: 'orange',
      density: 'compact',
    }),
  );
  const setItem = vi.fn(() => {
    throw new DOMException('Blocked', 'QuotaExceededError');
  });
  vi.stubGlobal('localStorage', { getItem, setItem });
  if (!canRead) {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  }

  // biome-ignore lint/security/noGlobalEval: executes the actual inline bootstrap
  (0, eval)(themeScript({ palette: 'teal', initialAppearance }));
  const root = document.documentElement;
  const expectAppearance = () => {
    expect(root.getAttribute('data-theme')).toBe('native');
    expect(root.getAttribute('data-color-scheme')).toBe('dark');
    expect(root.getAttribute('data-palette')).toBe('rose');
    expect(root.hasAttribute('data-palette-picked')).toBe(true);
    expect(root.getAttribute('data-density')).toBe(canRead ? 'compact' : null);
  };
  expectAppearance();

  await mountPicker({ palette: 'teal', initialAppearance, persist: true });
  expect(setItem).toHaveBeenCalledTimes(canRead ? 1 : 0);
  expect(checked()).toBe('rose');
  expectAppearance();
  expect(save).not.toHaveBeenCalled();
});
