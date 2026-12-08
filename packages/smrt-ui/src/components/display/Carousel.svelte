<script lang="ts" generics="T">
/**
 * Carousel - Accessible multi-item media and content gallery primitive.
 *
 * Steps through an ordered collection of items with prev/next controls,
 * keyboard shortcuts (`ArrowLeft`, `ArrowRight`, `Home`, `End`), pointer/touch
 * swipe gestures, optional live slide counter, and optional thumbnail strip.
 */
import type { Snippet } from 'svelte';
import { M, useI18n } from '../../i18n/index.js';
import { renderTemplate } from '../../i18n/render.js';
import {
  clampCarouselIndex,
  resolveCarouselKeyIndex,
  resolveSwipeDelta,
  stepCarouselIndex,
} from './carousel-logic.js';
import type { CarouselLabels } from './types.js';

export interface Props<T> {
  /** Ordered items to display as carousel slides. */
  items: readonly T[];
  /** Zero-based index of the active slide (bindable; clamped safely to valid bounds). */
  index?: number;
  /** Wrap around from the last slide to the first and vice versa. */
  loop?: boolean;
  /** Accessible name for the carousel region. Defaults to the localized catalog string. */
  label?: string;
  /** Show the live slide counter (`1 / N`). Default: `true`. */
  showCounter?: boolean;
  /** Show the thumbnail or indicator strip below the viewport. Defaults to `true` when `thumbnail` snippet is provided. */
  showThumbnails?: boolean;
  /** Snippet rendering the active slide, receiving `(item, index)`. */
  slide?: Snippet<[T, number]>;
  /** Default children snippet rendering the active slide when `slide` is omitted, receiving `(item, index)`. */
  children?: Snippet<[T, number]>;
  /** Optional snippet rendering each thumbnail button's content, receiving `(item, index, active)`. */
  thumbnail?: Snippet<[T, number, boolean]>;
  /** Optional snippet rendered when `items` is empty. */
  empty?: Snippet;
  /** Callback invoked when the active slide changes via user interaction. */
  onchange?: (index: number, item: T) => void;
  /** Text overrides for controls and screen-reader announcements; defaults come from the `ui` i18n catalog. */
  labels?: Partial<CarouselLabels>;
  /** Optional DOM id applied to the carousel root element. */
  id?: string;
  /** Additional CSS classes applied to the carousel root element. */
  class?: string;
}

let {
  items,
  index = $bindable(0),
  loop = false,
  label,
  showCounter = true,
  showThumbnails,
  slide,
  children,
  thumbnail,
  empty,
  onchange,
  labels,
  id,
  class: className = '',
}: Props<T> = $props();

const { t } = useI18n();

const text = $derived<CarouselLabels>({
  region: t(M['ui.carousel.region']),
  previousSlide: t(M['ui.carousel.previous_slide']),
  nextSlide: t(M['ui.carousel.next_slide']),
  counter: t(M['ui.carousel.counter']),
  slideOf: t(M['ui.carousel.slide_of']),
  slides: t(M['ui.carousel.slides']),
  goToSlide: t(M['ui.carousel.go_to_slide']),
  empty: t(M['ui.carousel.empty']),
  ...labels,
});

const regionLabel = $derived(label ?? text.region);
const count = $derived(items.length);
const safeIndex = $derived(clampCarouselIndex(index, count));
const renderSlide = $derived(slide ?? children);
const hasMultiple = $derived(count > 1);
const canPrev = $derived(hasMultiple && (loop || safeIndex > 0));
const canNext = $derived(hasMultiple && (loop || safeIndex < count - 1));
const counterVisible = $derived(showCounter && count > 0);
const thumbnailsVisible = $derived(
  (showThumbnails ?? Boolean(thumbnail)) && hasMultiple,
);
const counterText = $derived(
  renderTemplate(text.counter, { current: safeIndex + 1, total: count }),
);
const activeSlideLabel = $derived(
  renderTemplate(text.slideOf, { current: safeIndex + 1, total: count }),
);

// Keep bound `index` clamped if `items` shrinks or caller passes an out-of-range value.
$effect(() => {
  if (count === 0) {
    if (index !== 0) index = 0;
  } else if (index !== safeIndex) {
    index = safeIndex;
  }
});

function goTo(targetIndex: number): void {
  if (count === 0) return;
  const next = clampCarouselIndex(targetIndex, count);
  if (next === safeIndex && index === next) return;
  index = next;
  onchange?.(next, items[next]);
}

function step(delta: -1 | 1): void {
  if (!hasMultiple) return;
  const next = stepCarouselIndex(safeIndex, delta, count, loop);
  if (next === safeIndex && index === next) return;
  index = next;
  onchange?.(next, items[next]);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function handleKeydown(event: KeyboardEvent): void {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    !hasMultiple ||
    isEditableTarget(event.target)
  ) {
    return;
  }
  const next = resolveCarouselKeyIndex(event.key, safeIndex, count, loop);
  if (next === null) return;
  event.preventDefault();
  goTo(next);
}

let activePointerId: number | null = null;
let pointerStartX = 0;
let pointerStartY = 0;
let removeWindowPointerListeners: (() => void) | null = null;

function clearPointerGesture(): void {
  activePointerId = null;
  removeWindowPointerListeners?.();
  removeWindowPointerListeners = null;
}

$effect(() => () => clearPointerGesture());

function handlePointerDown(event: PointerEvent): void {
  if (!hasMultiple) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (activePointerId !== null) return;
  activePointerId = event.pointerId;
  pointerStartX = event.clientX;
  pointerStartY = event.clientY;
  try {
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(
      event.pointerId,
    );
  } catch {
    // Synthetic or unsupported pointer events may reject pointer capture.
  }
  if (typeof window !== 'undefined') {
    const onWindowUp = (e: PointerEvent) => {
      if (activePointerId === e.pointerId) {
        clearPointerGesture();
      }
    };
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowUp);
    removeWindowPointerListeners = () => {
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowUp);
    };
  }
}

function handlePointerUp(event: PointerEvent): void {
  if (activePointerId !== event.pointerId) return;
  clearPointerGesture();
  const delta = resolveSwipeDelta(
    event.clientX - pointerStartX,
    event.clientY - pointerStartY,
  );
  if (delta !== 0) {
    step(delta);
  }
}

function handlePointerCancel(event: PointerEvent): void {
  if (activePointerId === event.pointerId) {
    clearPointerGesture();
  }
}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard shortcuts bubble from focusable carousel controls) -->
<section
  {id}
  class="smrt-carousel__root {className}"
  aria-roledescription="carousel"
  aria-label={regionLabel}
  onkeydown={handleKeydown}
  data-smrt-component="Carousel"
>
  {#if count === 0}
    <div class="smrt-carousel__empty" data-smrt-part="empty">
      {#if empty}
        {@render empty()}
      {:else}
        <p class="smrt-carousel__empty-text">{text.empty}</p>
      {/if}
    </div>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions (pointer swipe is a progressive shortcut alongside prev/next buttons) -->
    <div
      class="smrt-carousel__viewport"
      data-smrt-part="body"
      onpointerdown={handlePointerDown}
      onpointerup={handlePointerUp}
      onpointercancel={handlePointerCancel}
      onlostpointercapture={handlePointerCancel}
    >
      {#if count > 0}
        <div
          class="smrt-carousel__slide"
          data-smrt-part="panel"
          role="group"
          aria-roledescription="slide"
          aria-label={activeSlideLabel}
        >
          {#if renderSlide}
            {@render renderSlide(items[safeIndex], safeIndex)}
          {/if}
        </div>
      {/if}
    </div>

    {#if hasMultiple || counterVisible}
      <div class="smrt-carousel__controls" data-smrt-part="nav">
        {#if hasMultiple}
          <button
            type="button"
            class="smrt-carousel__control"
            data-smrt-part="previous"
            aria-label={text.previousSlide}
            aria-disabled={!canPrev ? 'true' : undefined}
            onclick={() => {
              if (canPrev) step(-1);
            }}
          >
            <span aria-hidden="true">&#8249;</span>
          </button>
        {/if}

        {#if counterVisible}
          <span
            class="smrt-carousel__counter"
            data-smrt-part="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {counterText}
          </span>
        {/if}

        {#if hasMultiple}
          <button
            type="button"
            class="smrt-carousel__control"
            data-smrt-part="next"
            aria-label={text.nextSlide}
            aria-disabled={!canNext ? 'true' : undefined}
            onclick={() => {
              if (canNext) step(1);
            }}
          >
            <span aria-hidden="true">&#8250;</span>
          </button>
        {/if}
      </div>
    {/if}

    {#if thumbnailsVisible}
      <div
        class="smrt-carousel__thumbnails"
        data-smrt-part="list"
        role="group"
        aria-label={text.slides}
      >
        {#each items as item, i (i)}
          <button
            type="button"
            class="smrt-carousel__thumbnail"
            class:smrt-carousel__thumbnail--active={i === safeIndex}
            data-smrt-part="item"
            aria-label={renderTemplate(text.goToSlide, {
              slide: i + 1,
              total: count,
            })}
            aria-current={i === safeIndex ? 'true' : undefined}
            onclick={() => goTo(i)}
          >
            {#if thumbnail}
              {@render thumbnail(item, i, i === safeIndex)}
            {:else}
              <span
                class="smrt-carousel__dot"
                data-smrt-part="indicator"
                aria-hidden="true"
              ></span>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-carousel__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
  }

  .smrt-carousel__viewport {
    position: relative;
    overflow: hidden;
    touch-action: pan-y;
    min-width: 0;
  }

  .smrt-carousel__slide {
    display: block;
    width: 100%;
    min-width: 0;
  }

  .smrt-carousel__controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
  }

  .smrt-carousel__control {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--smrt-control-target-min);
    min-height: var(--smrt-control-target-min);
    padding: 0 var(--smrt-spacing-3);
    cursor: pointer;
    touch-action: manipulation;
  }

  .smrt-carousel__control[aria-disabled='true'] {
    cursor: not-allowed;
  }

  .smrt-carousel__counter {
    margin-inline: auto;
    white-space: nowrap;
  }

  .smrt-carousel__thumbnails {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    justify-content: safe center;
    gap: var(--smrt-spacing-2);
    overflow-x: auto;
    padding: var(--smrt-spacing-1);
  }

  .smrt-carousel__thumbnail {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    min-width: var(--smrt-control-target-min);
    min-height: var(--smrt-control-target-min);
    padding: var(--smrt-spacing-1);
    cursor: pointer;
    touch-action: manipulation;
  }

  .smrt-carousel__dot {
    display: block;
    width: var(--smrt-spacing-2);
    height: var(--smrt-spacing-2);
  }

  .smrt-carousel__empty {
    display: grid;
    place-items: center;
    padding: var(--smrt-spacing-6);
  }

  .smrt-carousel__empty-text {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-carousel__root {
    color: var(--smrt-color-on-surface);
  }

  .smrt-carousel__viewport {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface-container-low);
  }

  .smrt-carousel__control {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface-container-high);
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-medium-font);
    transition:
      background-color var(--smrt-duration-short2) var(--smrt-easing-standard),
      border-color var(--smrt-duration-short2) var(--smrt-easing-standard);
  }

  .smrt-carousel__control:hover:not([aria-disabled='true']) {
    background: var(--smrt-color-surface-container-highest);
  }

  .smrt-carousel__control:focus-visible,
  .smrt-carousel__thumbnail:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }

  .smrt-carousel__control[aria-disabled='true'] {
    opacity: 0.45;
  }

  .smrt-carousel__counter {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
    font-variant-numeric: tabular-nums;
  }

  .smrt-carousel__thumbnail {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface-variant);
    transition:
      border-color var(--smrt-duration-short2) var(--smrt-easing-standard),
      background-color var(--smrt-duration-short2) var(--smrt-easing-standard);
  }

  .smrt-carousel__thumbnail:hover {
    background: var(--smrt-color-surface-container-high);
  }

  .smrt-carousel__thumbnail--active {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-surface-container-high);
    color: var(--smrt-color-on-surface);
  }

  .smrt-carousel__dot {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-on-surface-variant);
    opacity: 0.45;
    transition:
      background-color var(--smrt-duration-short2) var(--smrt-easing-standard),
      opacity var(--smrt-duration-short2) var(--smrt-easing-standard);
  }

  .smrt-carousel__thumbnail--active .smrt-carousel__dot {
    background: var(--smrt-color-primary);
    opacity: 1;
  }

  .smrt-carousel__empty {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-medium-font);
  }

  @media (prefers-reduced-motion: reduce) {
    .smrt-carousel__control,
    .smrt-carousel__thumbnail,
    .smrt-carousel__dot {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .smrt-carousel__control[aria-disabled='true'] {
      opacity: 1;
      color: GrayText;
      border-color: GrayText;
    }

    .smrt-carousel__thumbnail--active:not(:focus-visible) {
      outline: var(--smrt-focus-ring-width) solid Highlight;
    }

    .smrt-carousel__thumbnail--active .smrt-carousel__dot {
      background: Highlight;
    }
  }
}
</style>
