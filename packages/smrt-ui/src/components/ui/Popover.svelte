<script lang="ts">
import { type Snippet, tick } from 'svelte';

export interface Props {
  /** Accessibility label and default trigger text for the popover. */
  label: string;
  /** Content rendered inside the trigger button in place of the label text. */
  trigger?: Snippet;
  /** Accessible name of the trigger button when it shows only an icon (`aria-label`); omit to use its visible content (an icon trigger then falls back to `label`). */
  triggerLabel?: string;
  /**
   * Trigger look: `button` (bordered, the default) or `icon`, a borderless
   * 44px round icon button that takes the surrounding text colour (set the
   * colour on the popover's `class`).
   */
  variant?: 'button' | 'icon';
  /** The popover content. */
  children?: Snippet;
  /** Whether the popover is visible. */
  open?: boolean;
  /** Blocks opening the popover. */
  disabled?: boolean;
  /** Position of the popover relative to the trigger. */
  placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';
  /** Closes the popover when clicking outside of it. */
  closeOnOutsideClick?: boolean;
  /** Fired when the open state changes. */
  onopenchange?: (open: boolean) => void;
  /** Additional CSS class names. */
  class?: string;
}

let {
  label,
  trigger,
  triggerLabel,
  variant = 'button',
  children,
  open = $bindable(false),
  disabled = false,
  placement = 'bottom-start',
  closeOnOutsideClick = true,
  onopenchange,
  class: className = '',
}: Props = $props();

const instanceId = $props.id();
const panelId = `popover-${instanceId}`;
let rootEl = $state<HTMLSpanElement | null>(null);
let triggerEl = $state<HTMLButtonElement | null>(null);
let panelEl = $state<HTMLDivElement | null>(null);

async function setOpen(next: boolean, focusPanel = false) {
  if (disabled) return;
  open = next;
  onopenchange?.(next);
  if (next && focusPanel) {
    await tick();
    panelEl?.focus();
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open) {
    event.preventDefault();
    setOpen(false);
    triggerEl?.focus();
  }
}

$effect(() => {
  if (!open || !closeOnOutsideClick) return;
  const handlePointerDown = (event: PointerEvent) => {
    if (rootEl && !rootEl.contains(event.target as Node)) setOpen(false);
  };
  document.addEventListener('pointerdown', handlePointerDown, true);
  return () =>
    document.removeEventListener('pointerdown', handlePointerDown, true);
});
</script>

<span bind:this={rootEl} class="smrt-popover__root {className}" data-smrt-component="Popover">
  <button
    bind:this={triggerEl}
    type="button"
    class="smrt-popover__trigger"
    class:smrt-popover__trigger-icon={variant === 'icon'}
    data-smrt-part="trigger"
    aria-haspopup="dialog"
    aria-label={triggerLabel ?? (variant === 'icon' ? label : undefined)}
    aria-expanded={open}
    aria-controls={open ? panelId : undefined}
    {disabled}
    onclick={() => setOpen(!open, !open)}
    onkeydown={handleKeydown}
  >
    {#if trigger}{@render trigger()}{:else}{label}{/if}
  </button>
  {#if open}
    <div
      bind:this={panelEl}
      id={panelId}
      class="smrt-popover__panel smrt-popover__panel-{placement}"
      data-smrt-part="panel"
      role="dialog"
      aria-label={label}
      tabindex="-1"
      onkeydown={handleKeydown}
    >
      {#if children}{@render children()}{/if}
    </div>
  {/if}
</span>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-popover__root {
    position: relative;
    display: inline-flex;
  }
  .smrt-popover__trigger {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
  .smrt-popover__trigger:disabled {
    cursor: not-allowed;
  }
  /* Icon trigger: a 44px round glyph in the surrounding colour. Hover and open nudge the glyph; focus keeps the standard primary ring (a soft ring in the glyph's colour fell under 3:1 on ordinary surfaces). */
  .smrt-popover__trigger-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 2.75rem;
    block-size: 2.75rem;
    padding: 0;
  }
  .smrt-popover__panel {
    position: absolute;
    z-index: var(--smrt-z-index-popover, 1000);
    box-sizing: border-box;
    inline-size: var(--smrt-popover-panel-width, auto);
    min-width: min(16rem, calc(100vw - 2rem));
    max-width: calc(100vw - 2rem);
    padding: var(--smrt-popover-panel-padding, var(--smrt-spacing-4));
  }
  .smrt-popover__panel-bottom-start {
    top: calc(100% + var(--smrt-spacing-1));
    left: 0;
  }
  .smrt-popover__panel-bottom-end {
    top: calc(100% + var(--smrt-spacing-1));
    right: 0;
  }
  .smrt-popover__panel-top-start {
    bottom: calc(100% + var(--smrt-spacing-1));
    left: 0;
  }
  .smrt-popover__panel-top-end {
    right: 0;
    bottom: calc(100% + var(--smrt-spacing-1));
  }
}

@layer smrt.theme {
  .smrt-popover__trigger {
    appearance: none;
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-control-radius);
    background: var(--smrt-fallback-floating-fill, var(--smrt-surface-control));
    color: var(--smrt-color-on-surface);
    font: inherit;
    font-weight: var(--smrt-control-weight);
  }
  .smrt-popover__trigger:focus-visible, .smrt-popover__panel:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-popover__trigger:disabled {
    opacity: var(--smrt-state-disabled);
  }
  /* Icon trigger: a 44px round glyph in the surrounding colour. Hover and open nudge the glyph; focus keeps the standard primary ring (a soft ring in the glyph's colour fell under 3:1 on ordinary surfaces). */
  .smrt-popover__trigger-icon {
    border: none;
    border-radius: var(--smrt-radius-full);
    background: transparent;
    color: inherit;
  }
  .smrt-popover__trigger-icon:hover:not(:disabled), .smrt-popover__trigger-icon[aria-expanded='true'] {
    background: transparent;
    color: color-mix(in srgb, currentColor 80%, var(--smrt-color-on-surface));
  }
  .smrt-popover__trigger-icon:focus-visible {
    background: transparent;
  }
  .smrt-popover__panel {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-floating-radius, var(--smrt-radius-large));
    background: var(--smrt-fallback-floating-fill, var(--smrt-glass-surface));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-floating-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-floating-backdrop-filter));
    color: var(--smrt-color-on-surface);
    box-shadow: var(--smrt-inset-highlight), var(--smrt-elevation-3);
  }
}

</style>
