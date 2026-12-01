/**
 * `@happyvertical/smrt-product-kit` root: the pieces every subpath shares.
 * Features live on subpaths so a product imports only what it enables:
 *
 * - `@happyvertical/smrt-product-kit/support`: server half of in-app support
 */
export { type ProductEnv, processEnv, readEnvValue } from './env.js';
