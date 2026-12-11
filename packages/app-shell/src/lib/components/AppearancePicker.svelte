<!--
  Choose a look: the five built-in theme presets as preview tiles (each one
  drawn with its own theme tokens), then Light / Dark / Match my computer.
  Picking applies at once to the whole page; the layout saves it for the owner
  (see AppearanceSync). The welcome step and Settings > Appearance share it.
-->
<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { getThemeContext } from '@happyvertical/smrt-ui/themes';
import type { Snippet } from 'svelte';
import {
  type ColorScheme,
  THEME_PRESETS,
  type ThemePreset,
} from '#lib/ui/theme.js';
import { M as ShellM } from '../../i18n/messages.js';

interface Props {
  /** Called when the owner picks a preset or a colour scheme. */
  onpick?: () => void;
  /** Reserved slot for a colour (accent) row, below the theme tiles. */
  colour?: Snippet;
}
const { onpick, colour }: Props = $props();
const { t } = useI18n();
const theme = getThemeContext();
const NAMES: Record<ThemePreset, string> = {
  smrt: 'Smrt',
  material: 'Material',
  studio: 'Studio',
  glass: 'Glass',
  happyvertical: 'HappyVertical',
};
const SCHEME_LABELS: Record<ColorScheme, string> = {
  system: ShellM['app_shell.appearance.system'],
  light: ShellM['app_shell.appearance.light'],
  dark: ShellM['app_shell.appearance.dark'],
};
const SCHEME_ORDER: readonly ColorScheme[] = ['light', 'dark', 'system'];
const preset = $derived(theme.state.preset);
const colorScheme = $derived(theme.state.colorScheme);
const resolved = $derived(theme.state.resolvedScheme);
</script>

<div class="smrt-app-shell-appearance" data-smrt-component="AppearancePicker">
  <fieldset class="smrt-app-shell-appearance__group">
    <legend class="smrt-app-shell__sr-only">{t(ShellM['app_shell.appearance.scheme'])}</legend>
    <div class="smrt-app-shell-appearance__schemes">
      {#each SCHEME_ORDER as scheme (scheme)}
        <label class="smrt-app-shell-appearance__scheme" data-selected={colorScheme === scheme}>
          <input
            class="smrt-app-shell__sr-only"
            type="radio"
            name="theme-scheme"
            value={scheme}
            checked={colorScheme === scheme}
            onchange={() => {
              theme.setColorScheme(scheme);
              onpick?.();
            }}
          />
          <span>{t(SCHEME_LABELS[scheme])}</span>
        </label>
      {/each}
    </div>
  </fieldset>

  <fieldset class="smrt-app-shell-appearance__group">
    <legend class="smrt-app-shell__sr-only">{t(ShellM['app_shell.appearance.theme'])}</legend>
    <div class="smrt-app-shell-appearance__tiles">
      {#each THEME_PRESETS as name (name)}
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
          <span class="smrt-app-shell-appearance__name">{NAMES[name]}</span>
        </label>
      {/each}
    </div>
  </fieldset>

  <!-- Colour (accent) row: reserved slot, filled once the colour model is confirmed. -->
  {#if colour}{@render colour()}{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-appearance {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-app-shell-appearance__group {
    margin: 0;
    padding: 0;
    min-inline-size: 0;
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
  .smrt-app-shell-appearance__name {
    text-align: center;
  }
  .smrt-app-shell-appearance__schemes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-app-shell-appearance__scheme {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-app-shell-appearance__group {
    border: 0;
  }
  .smrt-app-shell-appearance__tile,
  .smrt-app-shell-appearance__scheme {
    border: thin solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-app-shell-appearance__tile[data-selected='true'],
  .smrt-app-shell-appearance__scheme[data-selected='true'] {
    border-color: var(--smrt-color-primary);
    box-shadow: inset 0 0 0 0.125rem var(--smrt-color-primary);
  }
  .smrt-app-shell-appearance__tile:has(:focus-visible),
  .smrt-app-shell-appearance__scheme:has(:focus-visible) {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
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
}
</style>
