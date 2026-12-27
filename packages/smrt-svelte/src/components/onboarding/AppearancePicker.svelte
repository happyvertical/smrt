<!--
  Choose a theme, colour, density, and light or dark mode. Each theme tile
  draws its preview with that theme's tokens.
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
  type ShippedPaletteId,
  ThemeThumbnail,
} from '@happyvertical/smrt-ui/themes';
import '@happyvertical/smrt-ui/themes/styles/fonts.css';
import '@happyvertical/smrt-ui/themes/styles/happyvertical-fonts.css';
import type { ColorScheme } from '@happyvertical/smrt-ui/themes';
import type { AppearancePickerLabels } from './appearance-labels.js';

interface AccentSwatch {
  light: string | null;
  dark: string | null;
}
function isAppearanceDensity(
  value: unknown,
): value is 'comfortable' | 'compact' {
  return value === 'comfortable' || value === 'compact';
}

interface Props {
  /** The localized labels for every control in the picker. */
  labels: AppearancePickerLabels;
  /** Called when the owner changes their appearance. */
  onpick?: () => void;
  /**
   * The product's accent, when set. It supplies the Default swatch colour.
   */
  accent?: AccentSwatch | null;
}
const { labels, onpick, accent = null }: Props = $props();
const uid = $props.id();
const themeLabelId = `${uid}-theme`;
const colourLabelId = `${uid}-colour`;
const densityLabelId = `${uid}-density`;
const modeLabelId = `${uid}-mode`;
const paletteDefaultHelpId = `${uid}-palette-default-help`;
const { t, hasMessage } = useI18n();
const theme = getThemeContext();
const presets = getThemeOptions();
const densityLabel = $derived(labels.density);
const modeLabel = $derived(labels.mode_label);
const schemeOptions = $derived([
  {
    value: 'light',
    label: labels.light,
    icon: 'sun',
  },
  {
    value: 'dark',
    label: labels.dark,
    icon: 'moon',
  },
  {
    value: 'system',
    label: labels.system,
    icon: 'monitor',
  },
]);
const densityOptions = $derived([
  {
    value: 'comfortable',
    label: labels.density_comfortable,
  },
  {
    value: 'compact',
    label: labels.density_compact,
  },
]);
const palettes = getPaletteOptions();
const paletteLabels = $derived({
  blue: labels.palette_blue,
  violet: labels.palette_violet,
  teal: labels.palette_teal,
  green: labels.palette_green,
  orange: labels.palette_orange,
  rose: labels.palette_rose,
  'charcoal-gold': labels.palette_charcoal_gold ?? 'Charcoal Gold',
} satisfies Record<ShippedPaletteId, string>);
function paletteLabel(option: (typeof palettes)[number]): string {
  if (Object.hasOwn(paletteLabels, option.value)) {
    return paletteLabels[option.value as ShippedPaletteId];
  }
  return option.labelKey && hasMessage(option.labelKey)
    ? t(option.labelKey)
    : option.label;
}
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
  <fieldset class="smrt-app-shell-appearance__group" aria-labelledby={themeLabelId}>
    <legend id={themeLabelId} class="smrt-app-shell-appearance__legend">{labels.theme_label}</legend>
    <div class="smrt-app-shell-appearance__tiles">
      {#each presets as { value: name, label } (name)}
        <div class="smrt-app-shell-appearance__tile" data-selected={preset === name}>
          <ThemeThumbnail preset={name} colorScheme={resolved} />
          <label class="smrt-app-shell-appearance__name">
            <!-- raw-primitive-allow: visually hidden native radio inside a custom tile/swatch label; no primitive owns a radio-card control -->
            <input
              class="smrt-app-shell-appearance__sr-only"
              type="radio"
              name="theme-preset"
              value={name}
              checked={preset === name}
              onchange={() => {
                theme.setPreset(name);
                onpick?.();
              }}
            />
            {label}
          </label>
        </div>
      {/each}
    </div>
  </fieldset>

  <fieldset class="smrt-app-shell-appearance__group" disabled={paletteFixed} aria-labelledby={colourLabelId}>
    <legend id={colourLabelId} class="smrt-app-shell-appearance__legend">{labels.colour}</legend>
    <div class="smrt-app-shell-appearance__swatches">
      {#if !paletteFixed}
        <label class="smrt-app-shell-appearance__swatch" data-selected={!paletteFixed && onDefault} style:--smrt-app-shell-swatch={defaultColour}>
          <!-- raw-primitive-allow: visually hidden native radio inside a custom tile/swatch label; no primitive owns a radio-card control -->
          <input
            class="smrt-app-shell-appearance__sr-only"
            type="radio"
            name="theme-palette"
            value=""
            checked={!paletteFixed && onDefault}
            aria-describedby={paletteDefaultHelpId}
            onchange={() => {
              theme.clearPalette();
              onpick?.();
            }}
          />
          <span class="smrt-app-shell-appearance__dot" data-default data-theme={preset} data-color-scheme={resolved} aria-hidden="true"></span>
          <span class="smrt-app-shell-appearance__swatch-name">{labels.colour_default}</span>
        </label>
      {/if}
      {#each palettes as option (option.value)}
        <label class="smrt-app-shell-appearance__swatch" data-selected={!paletteFixed && paletteSelected === option.value} style:--smrt-app-shell-swatch={swatch(option.value)}>
          <!-- raw-primitive-allow: visually hidden native radio inside a custom tile/swatch label; no primitive owns a radio-card control -->
          <input
            class="smrt-app-shell-appearance__sr-only"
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
          <span class="smrt-app-shell-appearance__swatch-name">{paletteLabel(option)}</span>
        </label>
      {/each}
    </div>
    {#if paletteFixed}
      <p class="smrt-app-shell-appearance__muted smrt-app-shell-appearance__palette-help">{labels.colour_fixed}</p>
    {:else}
      <p id={paletteDefaultHelpId} class="smrt-app-shell-appearance__muted smrt-app-shell-appearance__palette-help">{labels.colour_default_help}</p>
    {/if}
  </fieldset>
  <div class="smrt-app-shell-appearance__segments">
    <span id={densityLabelId} class="smrt-app-shell-appearance__legend">{densityLabel}</span>
    <SegmentedControl
      label={densityLabel}
      labelledBy={densityLabelId}
      value={theme.state.config.density ?? 'comfortable'}
      options={densityOptions}
      onvaluechange={(next) => {
        if (!isAppearanceDensity(next)) return;
        theme.updateConfig({ density: next });
        onpick?.();
      }}
    />
  </div>

  <div class="smrt-app-shell-appearance__segments">
    <span id={modeLabelId} class="smrt-app-shell-appearance__legend">{modeLabel}</span>
    <SegmentedControl
      iconOnly
      tooltipPlacement="below"
      label={modeLabel}
      labelledBy={modeLabelId}
      value={colorScheme}
      options={schemeOptions}
      onvaluechange={(next) => {
        theme.setColorScheme(next as ColorScheme);
        onpick?.();
      }}
    />
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-appearance__sr-only {
    position: absolute;
    width: var(--smrt-spacing-1);
    height: var(--smrt-spacing-1);
    padding: 0;
    margin: calc(-1 * var(--smrt-spacing-1));
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
  .smrt-app-shell-appearance__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-app-shell-appearance__group {
    margin: 0;
    padding: 0;
    min-inline-size: 0;
  }
  .smrt-app-shell-appearance__segments {
    display: grid;
    justify-items: start;
    min-inline-size: 0;
  }
  .smrt-app-shell-appearance__swatches {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
  }
  .smrt-app-shell-appearance__swatch {
    display: grid;
    justify-items: center;
    align-content: start;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2);
    min-inline-size: 2.75rem;
    max-inline-size: 100%;
    cursor: pointer;
  }
  .smrt-app-shell-appearance__swatch-name {
    overflow-wrap: anywhere;
  }
  .smrt-app-shell-appearance__palette-help {
    margin-block: var(--smrt-spacing-2) 0;
  }
  .smrt-app-shell-appearance__dot {
    inline-size: 1.75rem;
    block-size: 1.75rem;
  }
  .smrt-app-shell-appearance__tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 11.125rem), 1fr));
    gap: var(--smrt-spacing-3);
  }
  .smrt-app-shell-appearance__tile {
    position: relative;
    display: grid;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2);
  }
  .smrt-app-shell-appearance__name {
    cursor: pointer;
  }
  .smrt-app-shell-appearance__name::before {
    content: '';
    position: absolute;
    inset: 0;
  }
  .smrt-app-shell-appearance__legend {
    padding: 0;
  }
  fieldset:disabled .smrt-app-shell-appearance__swatch {
    cursor: not-allowed;
  }
}

@layer smrt.theme {
  .smrt-app-shell-appearance__sr-only {
    border: 0;
  }
  .smrt-app-shell-appearance__muted {
    color: var(--smrt-color-on-surface-variant, inherit);
    font-size: var(--smrt-typography-body-medium-size);
  }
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
  .smrt-app-shell-appearance__dot[data-default] {
    background-image: linear-gradient(
      135deg,
      var(--smrt-app-shell-swatch, var(--smrt-color-primary)) 50%,
      var(--smrt-color-surface-container-highest) 50%
    );
  }
  .smrt-app-shell-appearance__swatch {
    color: var(--smrt-color-on-surface);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-app-shell-appearance__swatch-name {
    font-size: var(--smrt-typography-label-medium-size);
    text-align: center;
  }
  .smrt-app-shell-appearance__swatch[data-selected='true'] .smrt-app-shell-appearance__dot {
    outline: 0.125rem solid var(--smrt-color-on-surface);
    outline-offset: 0.125rem;
  }
  .smrt-app-shell-appearance__swatch:has(:focus-visible) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  fieldset:disabled .smrt-app-shell-appearance__swatch {
    color: var(--smrt-color-on-surface-variant);
  }
  fieldset:disabled .smrt-app-shell-appearance__dot {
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
  .smrt-app-shell-appearance__name {
    text-align: center;
  }
}
</style>
