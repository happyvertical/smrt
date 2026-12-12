/**
 * `@happyvertical/smrt-svelte/support`: the Help page of an application that
 * mounts `@happyvertical/smrt-product-kit/support/surface` (#6019).
 */
export {
  SUPPORT_OPERATIONS,
  type SupportCookbookLink,
  type SupportOperationName,
  supportCookbookLinks,
} from '@happyvertical/smrt-product-kit/support/operations';
export { supportOperationCall } from './call.js';
export { default as SupportCenter } from './SupportCenter.svelte';
export type { SupportCenterProps } from './types.js';
