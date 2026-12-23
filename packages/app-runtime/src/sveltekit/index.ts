/**
 * SvelteKit server entry for `@happyvertical/smrt-app-runtime`.
 *
 * Server-only: this entry never imports Svelte components or browser code.
 * `@sveltejs/kit` is an optional peer dependency resolved from the consumer.
 *
 * @example
 * ```ts
 * // src/hooks.server.ts
 * import { createSmrtSvelteKitRuntime } from '@happyvertical/smrt-app-runtime/sveltekit';
 *
 * export const runtime = createSmrtSvelteKitRuntime();
 * export const { handle, init } = runtime;
 * ```
 */

export {
  type ApplicationRuntimeDiagnosticsOptions,
  authorizedTenantLocalsHandle,
  composeHandles,
  createSmrtSvelteKitRuntime,
  defaultWriterLease,
  type ProviderReadinessComponent,
  type ProviderReadinessFactory,
  type RuntimeHealthBody,
  type SmrtRuntimeBoundPrincipal,
  type SmrtRuntimeBoundPrincipalSnapshot,
  type SmrtRuntimeDeepReadonly,
  type SmrtRuntimeLocals,
  type SmrtRuntimeMcpAuthorizationServer,
  type SmrtRuntimeMcpIdentity,
  type SmrtRuntimeMcpOptions,
  type SmrtRuntimeMcpPrincipalMapping,
  type SmrtRuntimeMcpSelfIssuer,
  type SmrtRuntimeSessionCookie,
  type SmrtRuntimeSessionOptions,
  type SmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntimeOptions,
  type TenantBindingMode,
  type VaultWriterConnection,
  type WriterLease,
  type WriterLeaseContext,
} from '@happyvertical/smrt-app-runtime/sveltekit-runtime';
export {
  createRuntimeDiagnosticsHandler,
  createRuntimeHealthHandler,
  createSessionLayoutLoad,
  type DiagnosticsPrincipalLocals,
  RUNTIME_DIAGNOSTICS_READ_PERMISSION,
  type RuntimeDiagnosticsHandlerOptions,
  type SessionLayoutData,
  type SessionLayoutUser,
} from './handlers.js';
export { createLocalMcpCredentialHandler } from './local-mcp-credentials.js';
export {
  createOwnerLinkHandler,
  OWNER_LINK_ROUTE,
  OWNER_LINK_SECRET_ENV,
  type OwnerLinkHandlerOptions,
} from './owner-link.js';
export {
  createOwnerSetupPage,
  DEFAULT_OWNER_SETUP_MESSAGES,
  isLoopbackAddress,
  isLoopbackHostname,
  isLoopbackRequest,
  OWNER_SETUP_FIELDS,
  type OwnerSetupActionEvent,
  type OwnerSetupErrorCode,
  type OwnerSetupEvent,
  type OwnerSetupFailure,
  type OwnerSetupLinkState,
  type OwnerSetupPage,
  type OwnerSetupPageData,
  type OwnerSetupPageOptions,
} from './owner-setup.js';
export {
  type ApprovedRecipeSurface,
  createRecipeSurfaceMount,
  type RecipeSurfaceLocals,
  type RecipeSurfaceMount,
  type RecipeSurfaceMountOptions,
  type RecipeSurfacePrincipal,
  type RecipeSurfaceProvider,
  type RecipeSurfaceRequestEvent,
} from './recipe-surfaces.js';
export {
  type RecipeSurfaceComposition,
  type RecipeSurfaceCompositionFor,
  type RecipeSurfaceDelegation,
  recipeTransactionDelegations,
} from './recipe-transactions.js';
export { createSignOutHandler } from './sign-out.js';
export {
  createSubdomainTenantSelector,
  normalizeTenantSelection,
  type SubdomainTenantSelectorOptions,
  selectTenantSlug,
  type TenantSelection,
  type TenantSelectionEvent,
  type TenantSelector,
} from './tenancy.js';
