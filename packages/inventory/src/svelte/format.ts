export function createQuantityFormatter(locale: string): Intl.NumberFormat {
  const options = { maximumSignificantDigits: 21 };
  try {
    return new Intl.NumberFormat(locale, options);
  } catch {
    return new Intl.NumberFormat('en', options);
  }
}
