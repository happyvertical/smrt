<script lang="ts">
import ShellDockTool from '../../workspace/admin-shell/ShellDockTool.svelte';
import type {
  ShellNavGroup,
  ShellNavItem,
} from '../../workspace/admin-shell/types.js';
import AppShell from '../AppShell.svelte';
import type { DockToggle } from '../dock-toggle.js';
import type { PhoneTabBarOptions } from '../phone-tabs.js';

let {
  count = 6,
  toggles = [{ tool: 'assistant', label: 'Assistant' }],
  phoneTabBar = true,
  phoneDock,
  currentHref = '/n1',
  withTool = true,
  config,
  navItems,
  navGroups,
  navMode,
  header,
  phoneTopBar = false,
  formBar = false,
  slotText,
  user,
}: {
  count?: number;
  toggles?: DockToggle[];
  phoneTabBar?: boolean | PhoneTabBarOptions;
  phoneDock?: 'sheet' | 'drawer';
  currentHref?: string;
  withTool?: boolean;
  config?: Record<string, unknown>;
  navItems?: ShellNavItem[];
  navGroups?: ShellNavGroup[];
  navMode?: 'items' | 'sections' | 'sections-with-items';
  header?: boolean;
  phoneTopBar?: boolean;
  formBar?: boolean;
  slotText?: string;
  user?: { id: string; name: string; email: string };
} = $props();

const nav: ShellNavItem[] = $derived(
  navItems ??
    Array.from({ length: count }, (_, index) => ({
      href: `/n${index + 1}`,
      label: `Item ${index + 1}`,
      icon: index === 0 ? 'home' : undefined,
    })),
);
</script>

<AppShell {nav} {navGroups} {navMode} {currentHref} dockToggles={toggles} {phoneTabBar} {phoneDock} {config} {header} {user} phoneTopBar={phoneTopBar ? topBar : undefined} slots={slotText ? { 'header.end': slotContent } : undefined}>
  {#snippet dock()}
    {#if withTool}
      <ShellDockTool id="assistant" label="Assistant" render={body} />
    {/if}
  {/snippet}
  <p>Main</p>
  {#if formBar}<div data-form-action-bar><button type="button">Save</button></div>{/if}
</AppShell>

{#snippet topBar()}<a href="/search">Search</a>{/snippet}
{#snippet slotContent()}<span data-testid="slot-content">{slotText}</span>{/snippet}

{#snippet body()}<input aria-label="Ask" />{/snippet}
