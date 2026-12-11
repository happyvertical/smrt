import { describe, expect, it } from 'vitest';
import { generateThemeVariables } from '../css-generator.js';
import { nativeTheme } from '../native/index.js';
import { availablePresets, getTheme } from '../registry.js';
import { roleColors } from '../role-colors.js';

describe('native desktop preset', () => {
  it('registers system typography and neutral geometry', () => {
    expect(availablePresets).toContain('native');
    expect(getTheme('native')).toBe(nativeTheme);
    expect(nativeTheme.fontFamily).toBe(
      'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    );
    expect(nativeTheme.fontFamilyMono).toMatch(/^ui-monospace/);
    expect(nativeTheme.borderRadius.md).toBe('0.375rem');
  });

  for (const isDark of [false, true]) {
    it(`keeps concrete shared roles and no blur (dark=${isDark})`, () => {
      const scheme = isDark ? 'dark' : 'light';
      expect(nativeTheme[scheme]).toMatchObject(roleColors[scheme]);
      const vars = generateThemeVariables(nativeTheme, isDark);
      expect(vars['--smrt-glass-blur']).toBe('0px');
      expect(vars['--smrt-control-radius']).toBe('var(--smrt-radius-md)');
    });
  }
});
