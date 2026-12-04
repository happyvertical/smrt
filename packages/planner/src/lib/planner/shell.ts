import type { AppShell, DockToggle } from '@happyvertical/smrt-svelte/app';
import type {
  PanelEdge,
  ShellPanelDefaults,
} from '@happyvertical/smrt-svelte/workspace';
import type { ComponentProps } from 'svelte';
import { english, type PlannerTranslate } from '../i18n/translate.js';

/**
 * The Planner starts with its navigation open so footer controls stay in the
 * left sidebar. Hosts embedding Planner can use the same shell defaults.
 */
export const PLANNER_SHELL_EDGE_TOGGLES: Partial<Record<PanelEdge, boolean>> = {
  left: true,
};

/** Panel defaults shared by Planner's static shell and embedding hosts. */
export const PLANNER_SHELL_PANEL_DEFAULTS: ShellPanelDefaults = {
  left: { initial: 'expanded' },
  // The dock follows the shell default: beside the page from xl, a
  // slide-over below it (smrt-svelte's `overlayMedia`).
  right: { initial: 'collapsed', rail: false },
  bottom: { initial: 'hidden' },
};

/**
 * The shell's assistant control: the built-in `dock:assistant` item (a
 * chat-bubble `header.end` button, the dock tab on phones) toggling the
 * `assistant` `ShellDockTool`. Until the assistant can answer (`ready`, from
 * `aiState.assistantReady`) the shell renders it as a link to `href`, the AI
 * setup page, instead of opening an empty dock.
 */
export function plannerAssistantToggle(
  href: string,
  ready: boolean,
  t: PlannerTranslate = english,
): DockToggle {
  return {
    tool: 'assistant',
    label: t('planner.copy.assistant_391e40'),
    labelNotReady: t('planner.copy.set_up_the_assistant_472a04'),
    href,
    ready,
  };
}

type ShellUser = NonNullable<ComponentProps<typeof AppShell>['user']>;

/**
 * The visitor, as the shell's account item (`item:account`: full identity in
 * the expanded sidebar footer, the compact avatar in the collapsed rail and on
 * phones). A static demo has no sign-in, so this stands in for one.
 */
export const PLANNER_SHELL_USER: ShellUser = {
  id: 'visitor',
  slug: null,
  created_at: null,
  updated_at: null,
  profileId: 'visitor',
  email: '',
  status: 'active',
  lastLoginAt: null,
  name: 'You',
} as ShellUser;

/** Props for an AppShell that hosts Planner. */
export function plannerShellProps(t: PlannerTranslate = english) {
  return {
    edgeToggles: PLANNER_SHELL_EDGE_TOGGLES,
    config: PLANNER_SHELL_PANEL_DEFAULTS,
    hotkeys: false,
    user: { ...PLANNER_SHELL_USER, name: t('planner.copy.you_08b041') },
    colorSchemeToggle: { slot: 'leftSidebar.footer' as const },
    accountMenu: { slot: 'leftSidebar.footer' as const },
    phoneTabBar: true,
    phoneDock: 'sheet' as const,
  };
}
