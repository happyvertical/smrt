<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ImportExport from '../../import-export/ImportExport.svelte';
import RecordTable from '../../overview/widgets/RecordTable.svelte';
import type { ShellLayout } from '../../workspace/admin-shell/layout.js';
import { ShellLayoutController } from '../../workspace/admin-shell/layout-controller.svelte.js';
import ShellNavEditor from '../../workspace/admin-shell/ShellNavEditor.svelte';
import { relatedColumns } from '../columns.js';
import DetailScreen from '../DetailScreen.svelte';
import EditForm from '../EditForm.svelte';
import ListScreen from '../ListScreen.svelte';
import RecordScreen from '../RecordScreen.svelte';
import type { ScreenCollectionDefinition, ScreenRecord } from '../types.js';

let {
  definition,
  row,
  snapshot,
  kind,
}: {
  definition: ScreenCollectionDefinition;
  row: ScreenRecord;
  snapshot: I18nSnapshot;
  kind: 'edit' | 'record' | 'table' | 'import' | 'icons' | 'list' | 'detail';
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
const columns = $derived(
  relatedColumns(
    definition,
    { status: ['status'] },
    { translate: store.t, hasMessage: store.hasMessage },
  ),
);
let layout = $state<ShellLayout | null>(null);
const controller = new ShellLayoutController({
  nav: () => [],
  groups: () => [
    {
      id: 'ops',
      heading: 'Operations',
      items: [{ id: 'events', label: 'Events', href: '/events' }],
    },
  ],
  panels: () => undefined,
  layout: () => layout,
  editable: () => true,
  commit: (next) => {
    layout = next;
  },
});
controller.setEditing(true);
</script>
{#if kind==='edit'}<EditForm {definition} record={row} onsubmit={()=>{}} fields={['status']} />
{:else if kind==='list'}<ListScreen {definition} rows={[row]} columns={['status']} />
{:else if kind==='detail'}<DetailScreen {definition} record={row} fields={['status']} />
{:else if kind==='record'}<RecordScreen {definition} record={row} mode="view" />
{:else if kind==='table'}<RecordTable {columns} rows={[{id:'one',title:'Caller',cells:{status:row.status}}]} locale={store.locale} />
{:else if kind==='import'}<ImportExport {definition} mode="export" loadRows={async()=>[row]} />
{:else}<ShellNavEditor {controller} navMode="sections" />{/if}
