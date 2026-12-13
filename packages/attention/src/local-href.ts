export function isLocalHref(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    return false;
  }

  // Avoid leading encoded separators that a proxy or router could decode.
  return !/^\/(?:%2f|%5c)/i.test(value);
}
