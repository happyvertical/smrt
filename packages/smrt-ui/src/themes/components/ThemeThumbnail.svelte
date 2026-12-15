<script lang="ts">
import { getTheme } from '../registry.js';
import ThemeProvider from '../ThemeProvider.svelte';
import type { ResolvedScheme, ThemePreset } from '../types.js';

interface Props {
  /** Candidate preset whose theme tokens style the miniature. */
  preset: ThemePreset;
  /** Resolved light or dark scheme used to render the candidate's colours. */
  colorScheme: ResolvedScheme;
}

const { preset, colorScheme }: Props = $props();
// Keep a fixed palette's own colours even inside a host with product-accent CSS.
const inlineVariables = $derived(getTheme(preset).fixedPalette || undefined);
</script>

<div class="smrt-theme-thumbnail__root" aria-hidden="true" data-smrt-component="ThemeThumbnail">
  <ThemeProvider {preset} {colorScheme} {inlineVariables} scope="local" persist={false} paintSurface={false}>
    <div class="smrt-theme-thumbnail__preview">
      <div class="smrt-theme-thumbnail__sidebar" data-smrt-part="sidebar">
        <span class="smrt-theme-thumbnail__nav-item" data-smrt-part="item"></span>
        <span class="smrt-theme-thumbnail__nav-item" data-smrt-part="item" data-smrt-state="selected"></span>
        <span class="smrt-theme-thumbnail__nav-item" data-smrt-part="item"></span>
      </div>
      <div class="smrt-theme-thumbnail__card" data-smrt-part="panel">
        <span class="smrt-theme-thumbnail__title" data-smrt-part="title"></span>
        <span class="smrt-theme-thumbnail__sample" data-smrt-part="body"></span>
        <div class="smrt-theme-thumbnail__controls">
          <span class="smrt-theme-thumbnail__field" data-smrt-part="field"></span>
          <span class="smrt-theme-thumbnail__action" data-smrt-part="action"></span>
        </div>
      </div>
    </div>
  </ThemeProvider>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-theme-thumbnail__root {
    inline-size: min(100%, 10rem);
    margin-inline: auto;
  }
  .smrt-theme-thumbnail__preview {
    display: grid;
    grid-template-columns: 1fr 2.6fr;
    align-items: stretch;
    aspect-ratio: 8 / 5;
    overflow: hidden;
    box-sizing: border-box;
  }
  .smrt-theme-thumbnail__sidebar {
    display: grid;
    align-content: start;
    gap: 0.125rem;
    padding: 0.25rem;
    margin-inline-end: var(--smrt-spacing-1);
  }
  .smrt-theme-thumbnail__nav-item {
    display: flex;
    align-items: center;
    block-size: 0.625rem;
    padding-inline: 0.25rem;
  }
  .smrt-theme-thumbnail__nav-item::after {
    content: '';
    inline-size: 70%;
    block-size: 0.125rem;
  }
  .smrt-theme-thumbnail__card {
    display: grid;
    align-content: center;
    gap: 0.125rem;
    min-inline-size: 0;
    margin: 7%;
    padding-inline: 8%;
  }
  .smrt-theme-thumbnail__title::before,
  .smrt-theme-thumbnail__sample::before {
    content: 'Aa';
  }
  .smrt-theme-thumbnail__controls {
    display: grid;
    grid-template-columns: 3fr 2fr;
    gap: 0.1875rem;
    block-size: 0.625rem;
    margin-block-start: 0.125rem;
  }
  .smrt-theme-thumbnail__action {
    display: grid;
    place-items: center;
  }
  .smrt-theme-thumbnail__action::after {
    content: '';
    inline-size: 50%;
    block-size: 0.125rem;
  }
}

@layer smrt.theme {
  .smrt-theme-thumbnail__preview {
    color-scheme: var(--smrt-color-scheme);
    color: var(--smrt-color-on-surface);
    background-color: var(--smrt-surface-ground);
    background-image: var(--smrt-ground-image);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
  }
  .smrt-theme-thumbnail__sidebar {
    border-inline-end: var(--smrt-hairline);
    border-radius: var(--smrt-chrome-radius);
    background: var(--smrt-chrome-sidebar-fill);
    box-shadow: var(--smrt-chrome-rim);
    backdrop-filter: var(--smrt-chrome-sidebar-backdrop-filter);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-theme-thumbnail__nav-item {
    border-radius: var(--smrt-nav-item-radius);
  }
  .smrt-theme-thumbnail__nav-item[data-smrt-state='selected'] {
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-theme-thumbnail__nav-item::after,
  .smrt-theme-thumbnail__action::after {
    border-radius: var(--smrt-radius-full);
    background: currentColor;
  }
  .smrt-theme-thumbnail__card {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-panel-radius, var(--smrt-radius-md));
    box-shadow: var(--smrt-panel-rim, var(--smrt-inset-highlight)), var(--smrt-elevation-2);
    background: var(--smrt-panel-fill, var(--smrt-surface-panel));
    backdrop-filter: var(--smrt-panel-backdrop-filter);
  }
  .smrt-theme-thumbnail__title {
    font: var(--smrt-typography-headline-medium-font);
    font-size: calc(var(--smrt-typography-headline-medium-size) * 0.5);
    line-height: 1;
  }
  .smrt-theme-thumbnail__sample {
    font: var(--smrt-typography-body-medium-font);
    font-size: calc(var(--smrt-typography-body-medium-size) * 0.65);
    line-height: 1;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-theme-thumbnail__field {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-control-radius-small);
    background: var(--smrt-surface-control);
  }
  .smrt-theme-thumbnail__action {
    border-radius: var(--smrt-control-radius-small);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
}
</style>
