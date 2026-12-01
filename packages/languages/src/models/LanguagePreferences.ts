import { field, SmrtObject, smrt } from '@happyvertical/smrt-core';
import type { LanguagePreferencesValue } from '../settings-types.js';

/** One atomic preferences document per application or tenant context. */
@smrt({
  tableName: '_smrt_language_preferences',
  conflictColumns: ['context'],
  api: false,
  cli: false,
  mcp: false,
})
export class LanguagePreferences extends SmrtObject {
  @field({ type: 'text' })
  value: string = '';

  getValue(): LanguagePreferencesValue {
    const parsed: unknown = JSON.parse(this.value);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !('defaultLocale' in parsed) ||
      typeof parsed.defaultLocale !== 'string' ||
      !('enabledLocales' in parsed) ||
      !Array.isArray(parsed.enabledLocales) ||
      !parsed.enabledLocales.every(
        (locale: unknown) => typeof locale === 'string',
      )
    ) {
      throw new Error('Invalid stored language preferences');
    }
    return {
      defaultLocale: parsed.defaultLocale,
      enabledLocales: [...parsed.enabledLocales],
    };
  }

  setValue(value: LanguagePreferencesValue): void {
    this.value = JSON.stringify(value);
  }
}
