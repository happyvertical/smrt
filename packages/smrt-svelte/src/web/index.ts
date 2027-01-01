/**
 * `@happyvertical/smrt-svelte/web` — Svelte 5 live-query bindings for the
 * `@happyvertical/smrt-web` browser client data runtime (#1761, slice A).
 *
 * Consumers turn a `SmrtWebCollection<T>` into runes-reactive live-query state
 * plus mutation helpers WITHOUT importing TanStack. The client-data engine
 * stays an implementation detail of the runtime + this binding; nothing here
 * re-exports an `@tanstack/*` type.
 *
 * The {@link activityFeed} adapter (#1779) is layered on {@link liveCollection}
 * to bridge a live collection into the AdminShell activity registry. It lives
 * behind this opt-in `/web` entry — NOT under `components/workspace/` — so the
 * AdminShell core stays transport-agnostic and TanStack-free (epic #1766).
 *
 * @packageDocumentation
 */

/** Also here, so a package need not import every rich field of `./forms`. */
export { default as FormScope } from '../components/forms/FormScope.svelte';
export { default as ApplicationDataInspection } from './ApplicationDataInspection.svelte';
export {
  type ActivityFeedHandle,
  type ActivityFeedMap,
  type ActivityFeedOptions,
  activityFeed,
  type ShellActivityInput,
} from './activity-feed.svelte.js';
export {
  preloadApplicationViews,
  provideApplicationData,
  useApplicationData,
  useApplicationView,
} from './application-data.svelte.js';
export {
  type UseLinkSurfaceOptions,
  useLinkSurface,
} from './link-surface.svelte.js';
export {
  type ListDataSurfaceContext,
  type ListDataSurfaceContextPatch,
  type ListDataSurfaceControlResult,
  type ListDataSurfaceHandle,
  type MountListDataSurfaceOptions,
  mountListDataSurface,
} from './list-data-surface.svelte.js';
export {
  findListRows,
  type ListSurfaceColumn,
  type ListSurfaceOptions,
  listSurfaceDescriptor,
  projectListRows,
  useListSurface,
} from './list-surface.svelte.js';
export {
  type LiveCollection,
  type LiveCollectionMutation,
  type LiveCollectionOptions,
  type LiveCollectionStatus,
  liveCollection,
} from './live-collection.svelte.js';
export { default as PageActionTools } from './PageActionTools.svelte';
export {
  type PageActionArgs,
  PageActionError,
  type PageActionHost,
  type PageActionKit,
  type PageActionPlan,
  type PageActionResult,
  type PageActionScope,
  type PageActionScopeOptions,
  type PageActionTool,
  type PageActionToolArg,
  type PageActionValue,
  pageActionToolSchema,
  runPageAction,
} from './page-action-tool.js';
export {
  type RemoteQueryBinding,
  remoteQuery,
} from './remote-query.svelte.js';
export { default as ShellControls } from './ShellControls.svelte';
export {
  type UseStepSurfaceOptions,
  useStepSurface,
} from './step-surface.svelte.js';
export {
  type UpdateAvailableView,
  type UseUpdateAvailableOptions,
  useUpdateAvailable,
} from './update-available.svelte.js';
export { useWebMcpTool, type WebMcpToolSpec } from './webmcp.svelte.js';
export type {
  WebMcpProviderConfig,
  WebMcpUiProviderConfig,
} from './webmcp-provider.js';
export {
  type RegisterWebMcpUiToolsOptions,
  registerWebMcpUiTools,
} from './webmcp-ui.js';
export {
  tryUseWebMcpUi,
  useWebMcpUi,
  type WebMcpUiContext,
} from './webmcp-ui-context.js';
