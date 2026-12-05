<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { messageCatalog } from '../../../i18n/catalog.js';
import Board from '../../board/Board.svelte';
import FileUpload from '../../forms/FileUpload.svelte';
import ActivityBadge from '../admin-shell/ActivityBadge.svelte';
import ActivityItem from '../admin-shell/ActivityItem.svelte';
import ActivityToasts from '../admin-shell/ActivityToasts.svelte';
import { setAdminShell } from '../admin-shell/context.js';
import type { ShellLayout } from '../admin-shell/layout.js';
import { ShellLayoutController } from '../admin-shell/layout-controller.svelte.js';
import PhoneBottomBar from '../admin-shell/PhoneBottomBar.svelte';
import ShellLayoutEditor from '../admin-shell/ShellLayoutEditor.svelte';
import ShellNavEditor from '../admin-shell/ShellNavEditor.svelte';
import SystemScopePanel from '../admin-shell/SystemScopePanel.svelte';
import { createShellState } from '../admin-shell/state.svelte.js';
import type { ShellActivity } from '../admin-shell/types.js';
import WorkspaceAccountMenu from '../admin-shell/WorkspaceAccountMenu.svelte';
import Breadcrumbs from '../Breadcrumbs.svelte';
import WorkspaceShell from '../WorkspaceShell.svelte';

const {
  onchange,
  children,
}: {
  onchange?: (files: File[]) => void;
  children?: Snippet;
} = $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  };
}
const i18n = setI18nContext(createI18nContext(snapshot('en')));
export function setLocale(locale: string) {
  i18n.snapshot = snapshot(locale);
}
const shell = setAdminShell(createShellState());
const job: ShellActivity = {
  id: 'job',
  label: 'running',
  kind: 'fixture',
  scope: 'tenant',
  status: 'running',
  progress: 75,
};
export function startJobs() {
  shell.upsertActivity({
    ...job,
    id: 'queued',
    edge: 'left',
    status: 'queued',
    progress: null,
  });
  shell.upsertActivity({ ...job, edge: 'right' });
}
let currentLayout = $state<ShellLayout>();
const controller = new ShellLayoutController({
  nav: () => [],
  groups: () => [],
  panels: () => ({ right: { label: 'Focus' }, bottom: false }),
  layout: () => currentLayout,
  editable: () => true,
  commit: (next) => {
    currentLayout = next;
  },
});
export function readLayout() {
  return currentLayout;
}
</script>

<Board label="Board" columns={[{id:'lane', label:'Lane'}]} defaultCards={[{id:'card', columnId:'lane', title:'Host card'}]} getCardColumnId={(item) => item.columnId} setCardColumnId={(item, columnId) => ({...item, columnId})} getCardLabel={(item) => item.title}>
  {#snippet card({ card: item })}{item.title}{/snippet}
</Board>

<form data-case="upload"><FileUpload name="upload" maxSize={1} multiple {onchange} /></form>

<div data-case="mode-default"><WorkspaceShell modeStatus="local-only">Main</WorkspaceShell></div>
<div data-case="mode-empty"><WorkspaceShell modeStatus="local-only" modeLabel="">Main</WorkspaceShell></div>
<div data-case="mode-literal"><WorkspaceShell modeStatus="local-only" modeLabel="local-only">Main</WorkspaceShell></div>
<div data-case="mode-unknown"><WorkspaceShell modeStatus="future-mode">Main</WorkspaceShell></div>

<ActivityItem activity={job} />
<ActivityToasts />
<ActivityBadge edge="left" label="Host badge" />
<PhoneBottomBar items={[{id:'phone',label:'Host phone',href:'/phone',badge:11}]} />
<WorkspaceAccountMenu userName="Host account" items={[{id:'account',label:'Host menu',href:'/account',badge:101}]} />
<SystemScopePanel showActivities={false} panels={[{id:'scope',label:'Host scope',items:[{id:'row',label:'Host row',status:'running'}]}]} />

<div data-case="layout"><ShellLayoutEditor {controller} preview={false} /></div>
<div data-case="nav"><ShellNavEditor {controller} /></div>
<Breadcrumbs pathname="/base/empty/current" nav={[{href:'/base',label:'Base',children:[{href:'/base/empty',label:''}]}]} />
{@render children?.()}
