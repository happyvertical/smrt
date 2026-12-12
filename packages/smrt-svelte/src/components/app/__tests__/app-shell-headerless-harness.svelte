<script lang="ts">
import type { User } from '../../../state/app-state.js';
import type { ShellLayout } from '../../workspace/admin-shell/layout.js';
import ShellDockTool from '../../workspace/admin-shell/ShellDockTool.svelte';
import type {
  ShellNavItem,
  ShellPanelDefaults,
} from '../../workspace/admin-shell/types.js';
import AppShell from '../AppShell.svelte';
import type { DockToggle } from '../dock-toggle.js';
import type { AppShellAccountMenu } from '../slot-item.js';

let {
  user = {
    id: 'u1',
    email: 'ada@example.com',
    name: 'Ada Lovelace',
  } as unknown as User,
  header = true,
  brand = true,
  accountMenu = true,
  dockToggles = [],
  layoutEditing = false,
  edgeToggles = false,
  phoneTabBar = false,
  config = { left: { initial: 'expanded' } },
  layout,
  homeHref = '/app',
  title = 'Work',
}: {
  user?: User | null;
  header?: boolean;
  brand?: boolean;
  accountMenu?: AppShellAccountMenu;
  dockToggles?: DockToggle[];
  layoutEditing?:
    | boolean
    | {
        slot?: 'leftSidebar.footer' | 'header.end';
        floating?: boolean;
        trigger?: 'button' | 'none';
      };
  edgeToggles?: boolean | Record<string, boolean>;
  phoneTabBar?: boolean;
  config?: ShellPanelDefaults;
  layout?: ShellLayout | null;
  homeHref?: string;
  title?: string;
} = $props();

const nav: ShellNavItem[] = [
  { href: '/app/projects', label: 'Projects' },
  { href: '/app/inbox', label: 'Inbox' },
];
</script>

<AppShell
  {brand}
  {title}
  {homeHref}
  {nav}
  {user}
  {header}
  {accountMenu}
  {dockToggles}
  {layoutEditing}
  {edgeToggles}
  {phoneTabBar}
  {config}
  {layout}
  settingsHref="/app/settings"
  onSignOut={() => {}}
>
  {#snippet dock()}
    <ShellDockTool id="assistant" label="Assistant" render={assistantBody} />
  {/snippet}
  <main-probe data-testid="page-body">Body</main-probe>
</AppShell>

{#snippet assistantBody()}
  <p>Assistant body</p>
{/snippet}
