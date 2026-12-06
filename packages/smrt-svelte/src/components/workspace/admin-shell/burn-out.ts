import type { TransitionConfig } from 'svelte/transition';

export interface BurnOutParams {
  /** Duration of the burn-and-collapse animation in milliseconds. */
  duration?: number;
}

/**
 * Svelte exit transition (`out:burnOut`) that ignites a bottom-to-top ember
 * flare (`clip-path` sweep + warm orange/gold/crimson glow + slight upward
 * rise) before collapsing the element smoothly as it leaves a list or stage.
 * Respects `prefers-reduced-motion: reduce` by returning `{ duration: 0 }`.
 */
export function burnOut(
  node: Element,
  { duration = 520 }: BurnOutParams = {},
): TransitionConfig {
  if (
    typeof node.animate !== 'function' ||
    (typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
  ) {
    return { duration: 0 };
  }

  const style =
    typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
  const height = Number.parseFloat(style?.height ?? '') || 0;
  const paddingTop = Number.parseFloat(style?.paddingTop ?? '') || 0;
  const paddingBottom = Number.parseFloat(style?.paddingBottom ?? '') || 0;
  const marginTop = Number.parseFloat(style?.marginTop ?? '') || 0;
  const marginBottom = Number.parseFloat(style?.marginBottom ?? '') || 0;
  const hasBoxMetrics = height > 0;

  return {
    duration,
    css: (_t, u) => {
      const flare = Math.sin(Math.min(u * 2.2, 1) * Math.PI);
      const insetBottom = Math.round(u * 100);
      const opacity = u < 0.45 ? 1 : Math.max(0, 1 - (u - 0.45) / 0.55);

      const brightness = (1 + flare * 0.38 - u * 0.45).toFixed(2);
      const sepia = Math.min(1, u * 1.15).toFixed(2);
      const saturate = (1 + flare * 2.2).toFixed(2);
      const hueRotate = Math.round(-u * 24);
      const orangeAlpha = (0.85 * (1 - u * 0.55)).toFixed(2);
      const goldAlpha = (0.95 * (1 - u * 0.45)).toFixed(2);
      const crimsonAlpha = (0.55 * (1 - u * 0.45)).toFixed(2);
      const emberInsetDepth = Math.round(14 + flare * 14);
      const emberSpread = Math.round(20 + flare * 10);

      let collapseCss = '';
      if (hasBoxMetrics && u > 0.65) {
        const factor = Math.max(0, 1 - (u - 0.65) / 0.35);
        collapseCss =
          `overflow: hidden;` +
          `max-height: ${(height * factor).toFixed(1)}px;` +
          `padding-top: ${(paddingTop * factor).toFixed(1)}px;` +
          `padding-bottom: ${(paddingBottom * factor).toFixed(1)}px;` +
          `margin-top: ${(marginTop * factor).toFixed(1)}px;` +
          `margin-bottom: ${(marginBottom * factor).toFixed(1)}px;`;
      }

      return (
        `clip-path: inset(0 0 ${insetBottom}% 0);` +
        `transform: translateY(${(-u * 14).toFixed(1)}px) scale(${(1 - u * 0.04).toFixed(3)});` +
        `opacity: ${opacity.toFixed(3)};` +
        `filter: drop-shadow(0 -6px 14px rgba(249, 115, 22, ${orangeAlpha})) ` +
        `drop-shadow(0 -2px 6px rgba(250, 204, 21, ${goldAlpha})) ` +
        `brightness(${brightness}) sepia(${sepia}) saturate(${saturate}) hue-rotate(${hueRotate}deg);` +
        `box-shadow: inset 0 -${emberInsetDepth}px ${emberSpread}px -8px rgba(249, 115, 22, ${orangeAlpha}), ` +
        `0 -8px 18px rgba(239, 68, 68, ${crimsonAlpha});` +
        collapseCss
      );
    },
  };
}
