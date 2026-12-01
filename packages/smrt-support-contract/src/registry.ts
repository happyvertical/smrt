/**
 * Hosted support registry API (#703, decision 0009 in happyvertical-operator).
 *
 * Work owns who may authenticate to the signed product support API. The
 * operator's `support` binding calls the operator routes below with a bearer
 * token (a dedicated Work service credential, valid on these routes only) to
 * obtain a hosted product's key and secret; Work administrators rotate and
 * adopt products through the admin routes from a signed-in session.
 *
 * Nothing here carries a tenant id: Work takes the tenant from the app's
 * deployment target, never from the caller.
 */

export const SUPPORT_REGISTRY_BASE_PATH = '/api/support-registry';

/** `PUT`: ensure a product for one app binding (idempotent), answers the key and current secret. */
export const SUPPORT_REGISTRY_ENSURE_PATH = `${SUPPORT_REGISTRY_BASE_PATH}/products`;
/** `POST`: stop accepting the product's signatures; cases stay. Idempotent. */
export const SUPPORT_REGISTRY_DISABLE_PATH = `${SUPPORT_REGISTRY_BASE_PATH}/products/disable`;
/** `POST`: disable for a deleted app; the key is never issued again. Idempotent. */
export const SUPPORT_REGISTRY_RETIRE_PATH = `${SUPPORT_REGISTRY_BASE_PATH}/products/retire`;
/** `POST`, Work administrator session: rotate a product's secret with an overlap. */
export const SUPPORT_REGISTRY_ROTATE_PATH = `${SUPPORT_REGISTRY_BASE_PATH}/admin/rotate`;
/** `POST`, Work administrator session: move an environment-registry product into the store. */
export const SUPPORT_REGISTRY_ADOPT_PATH = `${SUPPORT_REGISTRY_BASE_PATH}/admin/adopt`;

/** The product key shape the registry accepts (at most 32 characters). */
export const SUPPORT_PRODUCT_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function isSupportProductKey(value: unknown): value is string {
  return typeof value === 'string' && SUPPORT_PRODUCT_KEY_PATTERN.test(value);
}

/** Overlap during which the previous secret is still accepted after a rotation. */
export const SUPPORT_REGISTRY_ROTATION_OVERLAP_SECONDS = 60 * 60;

export interface SupportRegistryEnsureRequest {
  /** The hosted app's platform name. */
  platformName: string;
  /** The app's `support` binding name. */
  bindingName: string;
  /** The app's `happyvertical.com/work-project-id`; must match the deployment target's project. */
  projectId: string;
  /**
   * The operator's proposed key. Work uses it when it is free and answers with
   * a different key when it is not; the caller injects whatever key comes back.
   */
  productKey?: string;
}

export interface SupportRegistryEnsureResponse {
  productKey: string;
  /** The current secret, returned on every call; treat as a credential. */
  secret: string;
}

export interface SupportRegistryLifecycleRequest {
  platformName: string;
  bindingName: string;
}

export interface SupportRegistryLifecycleResponse {
  /** `absent` when Work holds no live product for the binding; the call is still a success. */
  state: 'disabled' | 'retired' | 'absent';
  productKey?: string;
}

export interface SupportRegistryRotateRequest {
  productKey: string;
}

export interface SupportRegistryRotateResponse {
  productKey: string;
  /** ISO time at which the previous secret stops being accepted. */
  previousExpiresAt: string;
}

export interface SupportRegistryAdoptRequest {
  /** The environment-registry key to move; its key, tenant and project are kept. */
  productKey: string;
  platformName: string;
  bindingName: string;
}

export interface SupportRegistryAdoptResponse {
  productKey: string;
  state: 'active';
}

/** Machine codes in `SupportRegistryErrorBody.error`. Never a secret or a tenant id. */
export const SUPPORT_REGISTRY_ERROR_CODES = [
  'invalid_request',
  'unauthorized',
  'forbidden',
  'unavailable',
  'unknown_deployment_target',
  'project_mismatch',
  'binding_not_approved',
  'target_deleted',
  'key_in_environment_registry',
  'key_in_store',
  'binding_in_use',
  'not_found',
  'not_active',
  'retry',
  'failed',
] as const;
export type SupportRegistryErrorCode =
  (typeof SUPPORT_REGISTRY_ERROR_CODES)[number];

export interface SupportRegistryErrorBody {
  error: SupportRegistryErrorCode;
}
