/** Whole-message CLDR plural selection; unknown/missing categories use other. */
export function pluralKey(base: string, count: number, locale: string): string {
  const category = new Intl.PluralRules(locale).select(count);
  return `${base}_${category === 'one' ? 'one' : 'other'}`;
}
