/**
 * The one rule for which fields a request may not write, shared by the server
 * (`request-input.ts`, which refuses them) and the generated web definitions
 * (`vite-plugin/web-collections.ts`, which mark them read-only). A form built
 * from a definition therefore never offers a field its save would refuse.
 */

/** Whether a field is declared `@field({ readonly: true })`. */
export function isReadonlyDefinition(def: {
  readonly?: boolean;
  _meta?: unknown;
}): boolean {
  return (
    def.readonly === true ||
    (def._meta as { readonly?: unknown } | undefined)?.readonly === true
  );
}

/** A model's `api.writable` allowlist, or `undefined` when it has none. */
export function apiWritableAllowlist(api: unknown): string[] | undefined {
  const writable =
    api && typeof api === 'object'
      ? (api as { writable?: unknown }).writable
      : undefined;
  return Array.isArray(writable) ? (writable as string[]) : undefined;
}

/**
 * Whether a request may not write `key`: a `_`-prefixed key, a key missing
 * from any allowlist the model has, or a read-only field.
 */
export function isProtectedField(
  key: string,
  allowlists: readonly (readonly string[])[],
  def: { readonly?: boolean; _meta?: unknown } | undefined,
): boolean {
  return (
    key.startsWith('_') ||
    allowlists.some((list) => !list.includes(key)) ||
    (!!def && isReadonlyDefinition(def))
  );
}
