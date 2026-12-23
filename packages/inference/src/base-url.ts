/** Endpoint address handling shared by the places that accept one. */

/** Longest `baseUrl` accepted from a setting. */
export const MAX_BASE_URL_LENGTH = 2048;

/** Drop trailing slashes in linear time (a `/\/+$/` scan is quadratic). */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
}
