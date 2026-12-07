/**
 * Pure, framework-free state and gesture helpers for `Carousel`.
 */

/** Minimum horizontal pointer travel (in CSS pixels) required to trigger a slide swipe. */
export const DEFAULT_SWIPE_THRESHOLD = 40;

/**
 * Clamp a zero-based slide index to the valid range for a collection of `length` items.
 * Returns `0` for empty collections or non-finite inputs.
 */
export function clampCarouselIndex(index: number, length: number): number {
  if (!Number.isFinite(length) || length <= 0) return 0;
  const max = Math.floor(length) - 1;
  if (!Number.isFinite(index)) return 0;
  const normalized = Math.trunc(index);
  if (normalized < 0) return 0;
  if (normalized > max) return max;
  return normalized;
}

/**
 * Compute the next zero-based slide index after stepping by `delta` (`-1` or `+1`),
 * respecting `loop` wrap-around when enabled.
 */
export function stepCarouselIndex(
  current: number,
  delta: number,
  length: number,
  loop = false,
): number {
  if (!Number.isFinite(length) || length <= 0) return 0;
  const count = Math.floor(length);
  const safeCurrent = clampCarouselIndex(current, count);
  if (count === 1 || !Number.isFinite(delta) || delta === 0) {
    return safeCurrent;
  }
  const next = safeCurrent + Math.trunc(delta);
  if (loop) {
    return ((next % count) + count) % count;
  }
  return clampCarouselIndex(next, count);
}

/**
 * Determine whether a horizontal pointer drag constitutes a previous (`-1`),
 * next (`1`), or no-op (`0`) carousel swipe. Vertical gestures are ignored so
 * normal page scrolling is preserved.
 */
export function resolveSwipeDelta(
  dx: number,
  dy: number,
  threshold = DEFAULT_SWIPE_THRESHOLD,
): -1 | 0 | 1 {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 0;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < threshold || absY > absX) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * Map a carousel keyboard event key to a target slide index, or `null` when the
 * key is not a carousel navigation shortcut.
 */
export function resolveCarouselKeyIndex(
  key: string,
  current: number,
  length: number,
  loop = false,
): number | null {
  if (!Number.isFinite(length) || length <= 0) return null;
  const count = Math.floor(length);
  switch (key) {
    case 'ArrowLeft':
      return stepCarouselIndex(current, -1, count, loop);
    case 'ArrowRight':
      return stepCarouselIndex(current, 1, count, loop);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
