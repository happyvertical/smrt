/**
 * Native desktop preset. Reuse Studio's neutral surfaces and shared role
 * colours, with system typography, modest rounding and restrained depth.
 */
import { deriveHairlines } from '../derive.js';
import { studioTheme } from '../studio/index.js';
import type { Theme } from '../types.js';

/** System typography and neutral desktop surfaces over the shared role palette. */
export const nativeTheme: Theme = {
  ...studioTheme,
  id: 'native',
  fontStylesheet: null,
  name: 'Native',
  systemAccent: true,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontFamilyMono: 'ui-monospace, "SFMono-Regular", Consolas, monospace',
  borderRadius: {
    ...studioTheme.borderRadius,
    sm: '0.25rem',
    md: '0.375rem',
    lg: '0.5rem',
    xl: '0.75rem',
  },
  // Controls consume the strong hairline: use the measured boundary role,
  // while panel/divider hairlines keep Studio's quiet treatment.
  hairlines: {
    light: {
      ...(studioTheme.hairlines?.light ?? deriveHairlines(false)),
      strongColor: 'var(--smrt-color-outline)',
    },
    dark: {
      ...(studioTheme.hairlines?.dark ?? deriveHairlines(true)),
      strongColor: 'var(--smrt-color-outline)',
    },
  },
  controls: {
    ...studioTheme.controls,
    radius: 'var(--smrt-radius-md)',
    radiusSmall: 'var(--smrt-radius-sm)',
  },
};

export default nativeTheme;
