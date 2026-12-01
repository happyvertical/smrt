import { type ProductEnv, processEnv, readEnvValue } from '../env.js';

/** The three variables the `support` binding provides, and no others. */
export const SUPPORT_ENV = {
  url: 'WORK_SUPPORT_URL',
  productKey: 'WORK_SUPPORT_PRODUCT_KEY',
  secret: 'WORK_SUPPORT_SECRET',
} as const;

export interface SupportConfig {
  /** Origin of the Work deployment, without a trailing slash. */
  baseUrl: string;
  productKey: string;
  secret: string;
}

/**
 * Reads the support configuration from the environment. Support is disabled
 * (returns undefined) when none of the three variables is set. A partial
 * configuration throws, naming only the missing variables, so a half-wired
 * product fails at start instead of silently dropping reports.
 */
export function resolveSupportConfig(
  env: ProductEnv = processEnv(),
): SupportConfig | undefined {
  const baseUrl = readEnvValue(env, SUPPORT_ENV.url);
  const productKey = readEnvValue(env, SUPPORT_ENV.productKey);
  const secret = readEnvValue(env, SUPPORT_ENV.secret);

  if (!baseUrl && !productKey && !secret) return undefined;

  const missing = Object.values(SUPPORT_ENV).filter(
    (name) => !readEnvValue(env, name),
  );
  if (missing.length > 0) {
    throw new Error(
      `Incomplete support configuration: ${missing.join(', ')} must be set`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(baseUrl as string);
  } catch {
    throw new Error(`Invalid ${SUPPORT_ENV.url}: not a URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${SUPPORT_ENV.url} must use http or https`);
  }
  return {
    baseUrl: (baseUrl as string).replace(/\/+$/, ''),
    productKey: productKey as string,
    secret: secret as string,
  };
}
