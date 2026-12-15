<!--
  Choose a look: the built-in theme presets as preview tiles (each one
  drawn with its own theme tokens), then Light / Dark / Match my computer.
  Picking applies at once to the whole page; the layout saves it for the owner
  (see AppearanceSync). The welcome step and Settings > Appearance share it.
-->
<script lang="ts">
import { SegmentedControl } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  defaultPaletteId,
  getPaletteOptions,
  getThemeContext,
  getThemeOptions,
  resolvePalette,
} from '@happyvertical/smrt-ui/themes';
import type { AccentSwatch } from '#lib/ui/accent.js';
import { type ColorScheme, isAppearanceDensity } from '#lib/ui/theme.js';
import { M as ShellM } from '../../i18n/messages.js';

interface Props {
  /** Called when the owner changes their appearance. */
  onpick?: () => void;
  /**
   * The product's accent, when set. It supplies the Default swatch colour.
   */
  accent?: AccentSwatch | null;
}
const { onpick, accent = null }: Props = $props();
const { t } = useI18n();
const theme = getThemeContext();
const presets = getThemeOptions();
const schemeOptions = $derived([
  {
    value: 'light',
    label: t(ShellM['app_shell.appearance.light']),
    icon: 'sun',
  },
  {
    value: 'dark',
    label: t(ShellM['app_shell.appearance.dark']),
    icon: 'moon',
  },
  {
    value: 'system',
    label: t(ShellM['app_shell.appearance.system']),
    icon: 'monitor',
  },
]);
const densityOptions = $derived([
  {
    value: 'comfortable',
    label: t(ShellM['app_shell.appearance.density_comfortable']),
  },
  {
    value: 'compact',
    label: t(ShellM['app_shell.appearance.density_compact']),
  },
]);
const palettes = getPaletteOptions();
const paletteFixed = $derived(theme.state.theme.fixedPalette ?? false);
const paletteSelected = $derived(
  theme.state.palettePicked ? theme.state.palette : null,
);
const onDefault = $derived(paletteSelected === null);
const defaultPalette = $derived(
  theme.state.config.palette === defaultPaletteId &&
    !theme.state.theme.systemAccent
    ? undefined
    : theme.state.config.palette,
);
const swatch = (id: string) =>
  resolvePalette(id)[theme.state.resolvedScheme === 'dark' ? 'dark' : 'light']
    .primary;
const defaultColour = $derived(
  accent?.[theme.state.resolvedScheme] ??
    (defaultPalette ? swatch(defaultPalette) : undefined),
);
const preset = $derived(theme.state.preset);
const colorScheme = $derived(theme.state.colorScheme);
const resolved = $derived(theme.state.resolvedScheme);
</script>

<div class="smrt-app-shell-appearance__root" data-smrt-component="AppearancePicker">
  <div class="smrt-app-shell-appearance__scheme-row">
    <SegmentedControl
      iconOnly
      label={t(ShellM['app_shell.appearance.scheme'])}
      value={colorScheme}
      options={schemeOptions}
      onvaluechange={(next) => {
        theme.setColorScheme(next as ColorScheme);
        onpick?.();
      }}
    />
  </div>

  <fieldset class="smrt-app-shell-appearance__group">
    <legend class="smrt-app-shell__sr-only">{t(ShellM['app_shell.appearance.theme'])}</legend>
    <div class="smrt-app-shell-appearance__tiles">
      {#each presets as { value: name, label } (name)}
        <label class="smrt-app-shell-appearance__tile" data-selected={preset === name}>
          <input
            class="smrt-app-shell__sr-only"
            type="radio"
            name="theme-preset"
            value={name}
            checked={preset === name}
            onchange={() => {
              theme.setPreset(name);
              onpick?.();
            }}
          />
          <!-- A small mock of the app drawn with this preset's own tokens. -->
          <span class="smrt-app-shell-appearance__mock" data-theme={name} data-color-scheme={resolved} aria-hidden="true">
            <span class="smrt-app-shell-appearance__bar"></span>
            <span class="smrt-app-shell-appearance__body">
              <span class="smrt-app-shell-appearance__card">
                <span class="smrt-app-shell-appearance__line"></span>
                <span class="smrt-app-shell-appearance__line smrt-app-shell-appearance__line-short"></span>
              </span>
              <span class="smrt-app-shell-appearance__button"></span>
            </span>
          </span>
          <span class="smrt-app-shell-appearance__name">{label}</span>
        </label>
      {/each}
    </div>
  </fieldset>

  <fieldset class="smrt-app-shell-appearance__group" disabled={paletteFixed}>
    <legend class="smrt-app-shell-appearance__legend">{t(ShellM['app_shell.appearance.colour'])}</legend>
    <div class="smrt-app-shell-appearance__swatches">
      {#if !paletteFixed}
        <label class="smrt-app-shell-appearance__swatch" data-selected={!paletteFixed && onDefault} style:--smrt-app-shell-swatch={defaultColour}>
          <input
            class="smrt-app-shell__sr-only"
            type="radio"
            name="theme-palette"
            value=""
            checked={!paletteFixed && onDefault}
            onchange={() => {
              theme.clearPalette();
              onpick?.();
            }}
          />
          <span class="smrt-app-shell-appearance__dot" data-theme={preset} data-color-scheme={resolved} aria-hidden="true"></span>
          <span class="smrt-app-shell__sr-only">{t(ShellM['app_shell.appearance.colour_default'])}</span>
        </label>
      {/if}
      {#each palettes as option (option.value)}
        <label class="smrt-app-shell-appearance__swatch" data-selected={!paletteFixed && paletteSelected === option.value} style:--smrt-app-shell-swatch={swatch(option.value)}>
          <input
            class="smrt-app-shell__sr-only"
            type="radio"
            name="theme-palette"
            value={option.value}
            checked={!paletteFixed && paletteSelected === option.value}
            onchange={() => {
              theme.setPalette(option.value);
              onpick?.();
            }}
          />
          <span class="smrt-app-shell-appearance__dot" aria-hidden="true"></span>
          <span class="smrt-app-shell__sr-only">{option.label}</span>
        </label>
      {/each}
    </div>
    {#if paletteFixed}
      <p class="smrt-app-shell__muted">{t(ShellM['app_shell.appearance.colour_fixed'])}</p>
    {/if}
  </fieldset>
  <SegmentedControl
    label={t(ShellM['app_shell.appearance.density'])}
    value={theme.state.config.density ?? 'comfortable'}
    options={densityOptions}
    onvaluechange={(next) => {
      if (!isAppearanceDensity(next)) return;
      theme.updateConfig({ density: next });
      onpick?.();
    }}
  />
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-appearance__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-app-shell-appearance__group {
    margin: 0;
    padding: 0;
    min-inline-size: 0;
  }
  .smrt-app-shell-appearance__swatches {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
  }
  .smrt-app-shell-appearance__swatch {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2.75rem;
    block-size: 2.75rem;
    cursor: pointer;
  }
  .smrt-app-shell-appearance__dot {
    inline-size: 1.75rem;
    block-size: 1.75rem;
  }
  .smrt-app-shell-appearance__tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: var(--smrt-spacing-3);
  }
  .smrt-app-shell-appearance__tile {
    display: grid;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2);
    cursor: pointer;
  }
  .smrt-app-shell-appearance__mock {
    display: grid;
    grid-template-rows: 0.75rem 1fr;
    aspect-ratio: 4 / 3;
    overflow: hidden;
  }
  .smrt-app-shell-appearance__body {
    display: grid;
    align-content: space-between;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2);
  }
  .smrt-app-shell-appearance__card {
    display: grid;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-2);
  }
  .smrt-app-shell-appearance__line {
    block-size: 0.25rem;
  }
  .smrt-app-shell-appearance__line-short {
    inline-size: 60%;
  }
  .smrt-app-shell-appearance__button {
    justify-self: start;
    inline-size: 2.5rem;
    block-size: 0.875rem;
  }
  .smrt-app-shell-appearance__legend {
    padding: 0;
  }
  fieldset:disabled .smrt-app-shell-appearance__swatch {
    cursor: not-allowed;
  }
}

@layer smrt.theme {
  .smrt-app-shell-appearance__group {
    border: 0;
  }
  .smrt-app-shell-appearance__legend {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-shell-appearance__dot {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-app-shell-swatch, var(--smrt-color-primary));
  }
  .smrt-app-shell-appearance__swatch {
    border: 0.125rem solid transparent;
    border-radius: var(--smrt-radius-full);
  }
  .smrt-app-shell-appearance__swatch[data-selected='true'] {
    border-color: var(--smrt-color-on-surface);
  }
  .smrt-app-shell-appearance__swatch:has(:focus-visible) {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
  }
  fieldset:disabled .smrt-app-shell-appearance__swatch {
    opacity: 0.38;
  }
  .smrt-app-shell-appearance__tile {
    border: var(--smrt-card-border, var(--smrt-hairline));
    border-radius: var(--smrt-radius-medium);
    box-shadow: var(--smrt-card-shadow, var(--smrt-inset-highlight));
    background: var(--smrt-card-background, var(--smrt-surface-panel));
    color: var(--smrt-color-on-surface);
  }
  .smrt-app-shell-appearance__tile[data-selected='true'] {
    border-color: var(--smrt-color-primary);
    box-shadow: inset 0 0 0 0.125rem var(--smrt-color-primary);
  }
  .smrt-app-shell-appearance__tile:has(:focus-visible) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-app-shell-appearance__mock {
    border: thin solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-background);
  }
  .smrt-app-shell-appearance__bar {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-app-shell-appearance__card {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-surface);
  }
  .smrt-app-shell-appearance__line {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-on-surface-variant);
    opacity: 0.6;
  }
  .smrt-app-shell-appearance__button {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-primary);
  }
  .smrt-app-shell-appearance__name {
    text-align: center;
  }
}
</style>
