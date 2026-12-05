import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedGreeting(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  function greeting(user: { name?: string | null } | null | undefined): string {
    const name = user?.name?.trim();
    return name
      ? shellTranslate('app_shell.greeting.hello_c1e302', { name: name })
      : shellTranslate('app_shell.greeting.hello_2d8bd7');
  }
  return { greeting };
}
export const { greeting } = createLocalizedGreeting();
