<script lang="ts">
/**
 * Tooltip — anchored, delayed text bubble for a trigger.
 *
 * Shows on hover and keyboard focus. Use the trigger snippet to wire the
 * focusable element to the persistent tooltip with `aria-describedby`.
 */
import { onDestroy, type Snippet } from 'svelte';
import type { TooltipPlacement } from '../../types-generic';

export interface Props {
  /** Tooltip text. */
  text: string;
  /** Placement relative to the trigger. */
  placement?: TooltipPlacement;
  /** Show delay in ms. */
  delay?: number;
  /** Renders the trigger. Apply the supplied ID to its `aria-describedby`. */
  trigger?: Snippet<[descriptionId: string]>;
  /** The trigger content when no trigger snippet is supplied. */
  children?: Snippet;
}

const {
  text,
  placement = 'top',
  delay = 400,
  trigger,
  children,
}: Props = $props();

const tipId = $props.id();
let open = $state(false);
let timer: ReturnType<typeof setTimeout> | undefined;
let hovered = false;
let focused = false;

function show() {
  if (open || timer !== undefined) return;
  timer = setTimeout(() => {
    timer = undefined;
    open = true;
  }, delay);
}

function hide() {
  clearTimeout(timer);
  timer = undefined;
  open = false;
}

function hideIfInactive() {
  if (!hovered && !focused) hide();
}

function onFocusOut(event: FocusEvent & { currentTarget: HTMLSpanElement }) {
  if (
    event.relatedTarget instanceof Node &&
    event.currentTarget.contains(event.relatedTarget)
  ) {
    return;
  }
  focused = false;
  hideIfInactive();
}

onDestroy(hide);
</script>

<svelte:window onkeydown={(event) => {
  if (event.key === 'Escape') hide();
}} />

<!-- Presentational wrapper: it only listens for hover/focus/Escape to toggle the
     bubble; the real interactive element is the consumer's trigger child. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<span
  class="smrt-tooltip__root"
  onmouseenter={() => {
    hovered = true;
    show();
  }}
  onmouseleave={() => {
    hovered = false;
    hideIfInactive();
  }}
  onfocusin={() => {
    focused = true;
    show();
  }}
  onfocusout={onFocusOut}
  data-smrt-component="Tooltip"
>
  <span class="smrt-tooltip__trigger" data-smrt-part="trigger" aria-describedby={trigger ? undefined : tipId}>
    {#if trigger}
      {@render trigger(tipId)}
    {:else}
      {@render children?.()}
    {/if}
  </span>
  <span id={tipId} role="tooltip" class="smrt-tooltip__panel smrt-tooltip__panel-{placement}" hidden={!open} data-smrt-part="panel">
    {text}
  </span>
</span>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-tooltip__root {
    position: relative;
    display: inline-flex;
  }
  .smrt-tooltip__panel {
    position: absolute;
    z-index: var(--smrt-z-index-tooltip, 1080);
    display: none;
    width: max-content;
    max-width: 16rem;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-tooltip__panel:not([hidden]) {
    display: block;
  }
  /* Bridge the gap so a pointer can move from the trigger onto the tooltip. */
  .smrt-tooltip__panel::before {
    content: '';
    position: absolute;
    inset: 0 calc(-1 * var(--smrt-spacing-1));
  }
  .smrt-tooltip__panel-top::before,
  .smrt-tooltip__panel-bottom::before {
    inset: calc(-1 * var(--smrt-spacing-1)) 0;
  }
  .smrt-tooltip__panel-top {
    bottom: 100%;
    left: 50%;
    margin-bottom: var(--smrt-spacing-1);
    transform: translateX(-50%);
  }
  .smrt-tooltip__panel-bottom {
    top: 100%;
    left: 50%;
    margin-top: var(--smrt-spacing-1);
    transform: translateX(-50%);
  }
  .smrt-tooltip__panel-left {
    right: 100%;
    top: 50%;
    margin-right: var(--smrt-spacing-1);
    transform: translateY(-50%);
  }
  .smrt-tooltip__panel-right {
    left: 100%;
    top: 50%;
    margin-left: var(--smrt-spacing-1);
    transform: translateY(-50%);
  }
}

@layer smrt.theme {
  .smrt-tooltip__panel {
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-inverse-surface);
    color: var(--smrt-color-inverse-on-surface);
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    line-height: var(--smrt-typography-body-small-line-height, 1.4);
    box-shadow: var(--smrt-elevation-3);
  }
}

</style>
