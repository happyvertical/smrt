/**
 * `@happyvertical/smrt-product-kit` root: the pieces every subpath shares.
 * Features live on subpaths so a product imports only what it enables:
 *
 * - `/support`: server half of in-app support
 * - `/errors`: server and browser error reporting (`/errors/browser`)
 * - `/analytics`: page-view analytics
 * - `/svelte`: `ReportProblem` and `MyRequests` components, support client
 * - `/desktop`: desktop report-a-problem, error reporting, update awareness
 *
 * Import each as `@happyvertical/smrt-product-kit/<subpath>`.
 */
export { type ProductEnv, processEnv, readEnvValue } from './env.js';
