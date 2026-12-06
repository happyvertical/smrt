/**
 * @happyvertical/smrt-svelte/app
 *
 * Packaged application shell and first-run owner setup UI. Browser-only: no
 * server or `$app/*` imports. Pair with the server `load`/`actions` from
 * `@happyvertical/smrt-app-runtime/sveltekit`.
 */

export {
  isShellSettingsSection,
  SHELL_SETTINGS_SECTIONS,
  type ShellLayout,
  ShellLayoutController,
  ShellLayoutEditor,
  type ShellSectionActionsContext,
  type ShellSettingsSection,
  type ShellSidebarPresentation,
  tryUseShellLayout,
  useShellLayout,
} from '../workspace/index.js';
export { default as AppShell } from './AppShell.svelte';
export type { DockToggle } from './dock-toggle.js';
export { default as OwnerSetupForm } from './OwnerSetupForm.svelte';
export type {
  OwnerSetupData,
  OwnerSetupFormResult,
} from './owner-setup-types.js';
export { default as RuntimeDiagnosticsWebMcp } from './RuntimeDiagnosticsWebMcp.svelte';
export {
  createRuntimeDiagnosticsWebMcpTool,
  type RegisterRuntimeDiagnosticsWebMcpOptions,
  RUNTIME_DIAGNOSTICS_ENDPOINT,
  RUNTIME_DIAGNOSTICS_WEBMCP_TOOL_NAME,
  type RuntimeDiagnosticsWebMcpOwner,
  registerRuntimeDiagnosticsWebMcp,
} from './runtime-diagnostics-webmcp.js';
export { default as SectionBar } from './SectionBar.svelte';
export { default as SectionPage } from './SectionPage.svelte';
export { default as ShellSettingsPage } from './ShellSettingsPage.svelte';
export {
  isSectionBarItemCurrent,
  resolveSectionBarActiveHref,
  type SectionBarBreadcrumb,
  type SectionBarItem,
  type SectionBarStatus,
  type SectionBarTone,
  type SectionPageMaxWidth,
} from './section-bar.js';
export type { ShellSettingsMenuItem } from './settings-menu-item.js';
export type { ShellUser } from './shell-user.js';
export type {
  AppShellAccountMenu,
  AppShellCommandPalette,
  AppShellPanelToggle,
  AppShellVoiceToggle,
  ShellSlotItem,
} from './slot-item.js';
export {
  createOnNavigateViewTransition,
  type RunViewTransitionOptions,
  runViewTransition,
  VIEW_TRANSITION_ATTRIBUTE,
  type ViewTransitionNavigation,
} from './view-transition.js';
