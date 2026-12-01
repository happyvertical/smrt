/**
 * Environment access shared by every kit subpath. Each subpath reads a fixed,
 * documented set of variables and never a product-specific one, so a product
 * is configured entirely by the variables its bindings provide.
 */
export type ProductEnv = Readonly<Record<string, string | undefined>>;

/** The process environment, or an empty one where there is no `process`. */
export function processEnv(): ProductEnv {
  return typeof process !== 'undefined' && process.env ? process.env : {};
}

/** A trimmed value, or undefined when unset or blank. */
export function readEnvValue(
  env: ProductEnv,
  name: string,
): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}
