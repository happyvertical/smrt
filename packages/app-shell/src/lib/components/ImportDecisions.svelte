<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import type {
  WorkbookImportDecisionOptions,
  WorkbookSaleHistoryDecision,
} from '../../engine/workbook-import-decisions.js';
import { M } from '../../i18n/messages.js';

interface Props {
  options: NonNullable<WorkbookImportDecisionOptions['saleHistory']>;
  applied?: WorkbookSaleHistoryDecision;
  busy: boolean;
  dirty?: boolean;
  onsubmit: (decision: WorkbookSaleHistoryDecision) => void | Promise<void>;
}

let {
  options,
  applied,
  busy,
  dirty = $bindable(false),
  onsubmit,
}: Props = $props();
const i18n = useI18n();
const t = i18n.t;
const number = $derived(new Intl.NumberFormat(i18n.locale));
const list = $derived(new Intl.ListFormat(i18n.locale));
const id = $props.id();
// The review keys this form by revision. Polls for the same revision must
// retain in-progress selections.
const saved = $derived(
  applied?.strategy === 'customer-date' ? applied : undefined,
);
let strategy = $state<WorkbookSaleHistoryDecision['strategy']>(
  untrack(() => applied?.strategy ?? 'rows'),
);
let buyerColumn = $state(
  untrack(
    () => saved?.buyerColumn ?? options.combinations[0]?.buyerColumn ?? '',
  ),
);
let dateColumn = $state(
  untrack(() => saved?.dateColumn ?? options.combinations[0]?.dateColumn ?? ''),
);
let groupedBuyerKeys = $state(
  untrack(() => {
    if (!saved) return [];
    const column = options.buyerColumns.find(
      ({ id }) => id === saved?.buyerColumn,
    );
    return (
      column?.separateBuyers
        .filter(({ key }) => !saved?.separateBuyerKeys.includes(key))
        .map(({ key }) => key) ?? []
    );
  }),
);
const buyer = $derived(
  options.buyerColumns.find(({ id }) => buyerColumn === id),
);
const dates = $derived(
  options.dateColumns.filter(({ id }) =>
    options.combinations.some(
      (combination) =>
        combination.buyerColumn === buyerColumn &&
        combination.dateColumn === id,
    ),
  ),
);
const combination = $derived(
  options.combinations.find(
    (item) =>
      item.buyerColumn === buyerColumn && item.dateColumn === dateColumn,
  ),
);
const sourceRows = $derived(options.combinations[0]?.preview.sourceRows ?? 0);
const eligible = $derived(
  new Set(combination?.buyerEffects.map(({ key }) => key)),
);
const buyerChoices = $derived(
  buyer?.separateBuyers.filter(({ key }) => eligible.has(key)) ?? [],
);
const separateBuyerKeys = $derived(
  buyer?.separateBuyers
    .filter(({ key }) => !groupedBuyerKeys.includes(key))
    .map(({ key }) => key) ?? [],
);
const preview = $derived.by(() => {
  if (!combination) return undefined;
  const { preview: source, buyerEffects } = combination;
  const selected = buyerEffects.filter(({ key }) =>
    groupedBuyerKeys.includes(key),
  );
  const groupedRows = selected.reduce(
    (rows, effect) => rows + effect.groupedRows,
    0,
  );
  const groupedSales = selected.reduce(
    (groups, effect) => groups + effect.groups,
    0,
  );
  const separateRows = source.sourceRows - groupedRows;
  return {
    sales: separateRows + groupedSales,
    groupedSales,
    separateRows,
    samples: source.samples.filter(({ buyerKey }) =>
      groupedBuyerKeys.includes(buyerKey),
    ),
  };
});
const changed = $derived(
  strategy === 'rows'
    ? saved !== undefined
    : !saved ||
        buyerColumn !== saved.buyerColumn ||
        dateColumn !== saved.dateColumn ||
        separateBuyerKeys.length !== saved.separateBuyerKeys.length ||
        separateBuyerKeys.some((key) => !saved.separateBuyerKeys.includes(key)),
);
$effect(() => {
  dirty = changed;
});

function chooseBuyer(value: string) {
  buyerColumn = value;
  groupedBuyerKeys = [];
  if (!dates.some(({ id }) => id === dateColumn))
    dateColumn = dates[0]?.id ?? '';
}

function chooseDate(value: string) {
  dateColumn = value;
  groupedBuyerKeys = [];
}

function submit(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !changed) return;
  if (strategy === 'rows') {
    void onsubmit({ strategy: 'rows' });
  } else if (combination && preview?.groupedSales) {
    void onsubmit({
      strategy: 'customer-date',
      pairId: options.pairId,
      buyerColumn,
      dateColumn,
      separateBuyerKeys,
    });
  }
}
</script>

<form class="smrt-app-shell__card" aria-labelledby="{id}-title" onsubmit={submit} data-smrt-component="AppShellImportDecisions">
  <h2 id="{id}-title">{t(M['app_shell.workbook_decisions.history_title'])}</h2>
  <p>{t(M['app_shell.workbook_decisions.history_evidence'], { source: options.sourceLabel })}</p>
  <fieldset disabled={busy}>
    <legend>{t(M['app_shell.workbook_decisions.history_policy'])}</legend>
    <label>
      <input type="radio" name="{id}-policy" value="rows" bind:group={strategy} />
      {t(M['app_shell.workbook_decisions.rows_choice'])}
    </label>
    <label>
      <input type="radio" name="{id}-policy" value="customer-date" bind:group={strategy} />
      {t(M['app_shell.workbook_decisions.group_choice'])}
    </label>
  </fieldset>
  <p>{t(M['app_shell.workbook_decisions.rows_preview'], { rows: number.format(sourceRows) })}</p>

  {#if strategy === 'customer-date'}
    <div class="smrt-app-shell__decision-fields">
      <label for="{id}-buyer">{t(M['app_shell.workbook_decisions.buyer_column'])}</label>
      <select id="{id}-buyer" value={buyerColumn} onchange={(event) => chooseBuyer(event.currentTarget.value)} disabled={busy}>
        {#each options.buyerColumns as column (column.id)}
          <option value={column.id}>{column.label}</option>
        {/each}
      </select>
      <label for="{id}-date">{t(M['app_shell.workbook_decisions.date_column'])}</label>
      <select id="{id}-date" value={dateColumn} onchange={(event) => chooseDate(event.currentTarget.value)} disabled={busy}>
        {#each dates as column (column.id)}
          <option value={column.id}>{column.label}</option>
        {/each}
      </select>
    </div>
    {#if buyerChoices.length}
      <fieldset disabled={busy}>
        <legend>{t(M['app_shell.workbook_decisions.exceptions'])}</legend>
        <p>{t(M['app_shell.workbook_decisions.exceptions_help'])}</p>
        {#each buyerChoices as entry (entry.key)}
          <label>
            <input type="checkbox" value={entry.key} bind:group={groupedBuyerKeys} />
            {entry.label}
          </label>
        {/each}
      </fieldset>
    {/if}
    {#if buyer?.alwaysSeparateBuyers?.length}
      <p>{t(M['app_shell.workbook_decisions.channel_exceptions'], { channels: list.format(buyer.alwaysSeparateBuyers) })}</p>
    {/if}
    {#if preview}
      <p role="status">{t(M['app_shell.workbook_decisions.group_preview'], {
        sales: number.format(preview.sales),
        groups: number.format(preview.groupedSales),
        rows: number.format(preview.separateRows),
      })}</p>
      {#if preview.samples.length}
        <h3>{t(M['app_shell.workbook_decisions.group_examples'])}</h3>
        <ul>
          {#each preview.samples as sample (`${sample.buyerKey}:${sample.date}`)}
            <li>{t(M['app_shell.workbook_decisions.group_example'], { buyer: sample.buyer, date: sample.date, items: number.format(sample.items) })}</li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
  <Button type="submit" disabled={busy || !changed || (strategy === 'customer-date' && !preview?.groupedSales)}>
    {t(M['app_shell.workbook_decisions.update_proposal'])}
  </Button>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  fieldset,
  .smrt-app-shell__decision-fields {
    display: grid;
    justify-items: start;
    gap: var(--smrt-spacing-2, 0.5rem);
    margin-block: var(--smrt-spacing-3, 0.75rem);
  }
  fieldset p {
    margin: 0;
  }
  select {
    max-inline-size: 100%;
  }
}
</style>
