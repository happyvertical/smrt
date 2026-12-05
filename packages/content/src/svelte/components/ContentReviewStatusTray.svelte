<script module lang="ts">
export type {
  ContentReviewStatusIcon,
  ContentReviewStatusTone,
  ContentReviewStatusTrayItem,
} from '../types.js';
</script>

<script lang="ts">
import { useI18n as useUIText } from '../i18n-context.js';
import { L } from '../i18n.remaining.js';
const { t: uiText } = useUIText();

import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  ContentReviewStatusIcon,
  ContentReviewStatusTrayItem,
} from '../types.js';

export interface Props {
  /** Review status items to display in the tray. */
  items?: ContentReviewStatusTrayItem[];
  /** ID of the currently selected status item. */
  activeId?: string | null;
  /** Whether the tray dropdown menu is displayed. */
  open?: boolean;
  /** Label text shown when the tray is collapsed. */
  label?: string;
  /** Invoked when the user selects a status item. */
  onSelect?: (item: ContentReviewStatusTrayItem) => void;
}

let {
  items = [],
  activeId = null,
  open = false,
  label: labelProp,
  onSelect = undefined,
}: Props = $props();

const label = $derived(labelProp ?? uiText(L["content.content_review_status_tray.dynamic_1"]));
</script>

{#snippet trayIcon(icon: ContentReviewStatusIcon)}
  {#if icon === 'content'}
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 11l2 2 4-4"></path>
      <path d="M8 5h8"></path>
      <path d="M8 19h8"></path>
      <path d="M5 7h14"></path>
      <path d="M5 17h14"></path>
    </svg>
  {:else if icon === 'facts'}
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path>
      <path d="M14 2v6h6"></path>
      <path d="M9 15h6"></path>
      <path d="M9 11h2"></path>
    </svg>
  {:else if icon === 'safety'}
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"></path>
      <path d="m9 12 2 2 4-4"></path>
    </svg>
  {:else}
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m12 3 1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8Z"></path>
      <path d="m5 15 .9 2.1L8 18l-2.1.9L5 21l-.9-2.1L2 18l2.1-.9Z"></path>
      <path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9Z"></path>
    </svg>
  {/if}
{/snippet}

{#if items.length > 0}
  <div class="smrt-content-review-status-tray__root" role="group" aria-label={label} data-smrt-component="ContentReviewStatusTray">
    {#each items as item (item.id)}
      <Button
        variant="ghost"
        type="button"
        aria-pressed={activeId === item.id && open}
        class={`tray-button tray-button--${item.tone}${
          activeId === item.id && open ? ' tray-button--active' : ''
        }`}
        title={`${item.label}: ${item.status}`}
        onclick={() => onSelect?.(item)}
      >
        {@render trayIcon(item.icon)}
        <span class="smrt-content-review-status-tray__indicator" aria-hidden="true" data-smrt-part="indicator"></span>
        <span class="smrt-content-review-status-tray__sr-only" data-smrt-part="label">{item.label}: {item.status}</span>
      </Button>
    {/each}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-review-status-tray__root {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.5rem;
  }
  .smrt-content-review-status-tray__root :global(.tray-button) {
    position: relative;
    display: inline-grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    cursor: pointer;
    padding: 0;
  }
  .smrt-content-review-status-tray__root :global(.tray-button svg) {
    width: 1.15rem;
    height: 1.15rem;
  }
  .smrt-content-review-status-tray__root :global(.smrt-content-review-status-tray__indicator) {
    position: absolute;
    right: 0.35rem;
    bottom: 0.35rem;
    width: 0.45rem;
    height: 0.45rem;
  }
  .smrt-content-review-status-tray__root :global(.smrt-content-review-status-tray__sr-only) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-content-review-status-tray__root :global(.tray-button) {
    border: var(--smrt-hairline);
    border-radius: 0.55rem;
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-content-review-status-tray__root :global(.tray-button:hover),
  .smrt-content-review-status-tray__root :global(.tray-button.tray-button--active) {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
  }
  .smrt-content-review-status-tray__root :global(.tray-button svg) {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.9;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .smrt-content-review-status-tray__root :global(.smrt-content-review-status-tray__indicator) {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-outline);
  }
  .smrt-content-review-status-tray__root :global(.tray-button--danger .smrt-content-review-status-tray__indicator) {
    background: var(--smrt-color-error);
  }
  .smrt-content-review-status-tray__root :global(.tray-button--warning .smrt-content-review-status-tray__indicator) {
    background: var(--smrt-color-tertiary);
  }
  .smrt-content-review-status-tray__root :global(.tray-button--success .smrt-content-review-status-tray__indicator) {
    background: var(--smrt-color-primary);
  }
}

</style>
