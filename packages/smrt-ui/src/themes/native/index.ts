/**
 * Native desktop preset. Reuse Studio's neutral surfaces and shared role
 * colours, with system typography, modest rounding and restrained depth.
 */
import { studioTheme } from '../studio/index.js';
import type { Theme } from '../types.js';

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
  controls: {
    ...studioTheme.controls,
    radius: 'var(--smrt-radius-md)',
    radiusSmall: 'var(--smrt-radius-sm)',
  },
};

export default nativeTheme;
