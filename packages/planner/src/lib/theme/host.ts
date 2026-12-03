import { getContext, setContext } from 'svelte';
import { english, type PlannerTranslate } from '../i18n/translate.js';

const HOSTED_THEME = Symbol('smrt-planner.hosted-theme');

/**
 * Called from the planner's root, above the shell's own `ThemeProvider`:
 * records whether a host's provider already surrounds the planner. A nested
 * provider on `system` follows that host's resolved scheme, not the device.
 */
export function provideHostedTheme(hosted: boolean): void {
  setContext(HOSTED_THEME, hosted);
}

/** True when the planner is mounted inside a host's theme provider. */
export function useHostedTheme(): boolean {
  return getContext<boolean | undefined>(HOSTED_THEME) ?? false;
}

/** The Theme tab's Auto helper text, truthful for where the planner runs. */
export function autoSchemeHint(
  hosted: boolean,
  t: PlannerTranslate = english,
): string {
  return hosted
    ? t('planner.copy.match_the_surrounding_app_864f63')
    : t('planner.copy.follow_this_device_78fc57');
}
