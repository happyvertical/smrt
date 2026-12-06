<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import Board from '../../components/board/Board.svelte';
import FileUpload from '../../components/forms/FileUpload.svelte';
import Sortable from '../../components/sortable/Sortable.svelte';
import { messageCatalog } from '../catalog.js';

let {
  locale,
  count,
  onfiles,
}: { locale: string; count: number; onfiles?: (files: File[]) => void } =
  $props();
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === 'en')
      .map((m) => [m.key, m.template]),
  ),
});
const store = setI18nContext(
  createI18nContext(untrack(() => snapshot(locale))),
);
$effect(() => {
  store.snapshot = snapshot(locale);
});
const cards = $derived(
  Array.from({ length: count }, (_, i) => ({
    id: `card-${i}`,
    column: 'lane',
    label: `Caller card ${i}`,
  })),
);
const items = $derived(
  Array.from({ length: count }, (_, i) => ({
    id: `item-${i}`,
    containerId: 'group',
    label: `Caller item ${i}`,
  })),
);
</script>
{#snippet card({card}:{card:{label:string}})}<span>{card.label}</span>{/snippet}
{#snippet item({item}:{item:{label:string}})}<span>{item.label}</span>{/snippet}
<Board columns={[{id:'lane',label:'Caller lane'}]} {cards} getCardColumnId={card=>card.column} setCardColumnId={(card,column)=>({...card,column})} getCardLabel={card=>card.label} {card} label="Caller board" />
<Sortable containers={[{id:'group',label:'Caller group'}]} {items} {item} label="Caller sortable" />
<form><FileUpload name="files" label="Caller files" multiple accept="image/png" maxSize={5} onchange={onfiles} /></form>
