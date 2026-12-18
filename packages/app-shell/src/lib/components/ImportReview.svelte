<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { formulaWords } = $derived(
  createLocalizedFormula(shellT, shellI18n.locale),
);
const {
  fieldLabel,
  findingLabel,
  IMPORT_PREVIEW_MAX,
  IMPORT_PREVIEW_ROWS,
  importTotal,
  previewCell,
  previewType,
} = $derived(createLocalizedImport(shellT, shellI18n.locale));

import type { GeneratedExpression } from '@happyvertical/smrt-core';
import { columnName } from '@happyvertical/spreadsheets';
import type { Snippet } from 'svelte';
import {
  WORKBOOK_SALE_ITEMS_PREVIEW,
  WORKBOOK_SALES_PREVIEW,
} from '../../engine/import-bookkeeping.ts';
import { createLocalizedFormula } from '../ui/formula.ts';
import { createLocalizedImport, type ImportState } from '../ui/import.ts';

let { current, children }: { current: ImportState; children?: Snippet } =
  $props();
type PlanTable = NonNullable<ImportState['plan']>['tables'][number];
type PlanReport = NonNullable<
  NonNullable<ImportState['plan']>['reports']
>[number];
type PreviewField = Parameters<typeof previewCell>[1] & {
  key: string;
  label: string;
};
const unifiedSales = $derived(
  current.status === 'review' ? current.proposal?.unifiedSales : undefined,
);
const sourceKeys = $derived(new Set(unifiedSales?.sourceTables));
const tables = $derived(current.plan?.tables ?? []);
const reports = $derived(current.plan?.reports ?? []);
const sourceTables = $derived(
  tables.filter((table) => sourceKeys.has(table.key)),
);
const sourceReports = $derived(reports.filter(usesSource));
const number = $derived(new Intl.NumberFormat(shellI18n.locale));
let sourceEvidenceOpen = $state(false);
// Loaded draft rows and link labels from the workbook-ordered preview read.
let rows = $state<Record<string, Record<string, unknown>[]>>({});
let expanded = $state<Record<string, boolean>>({});
let labels = $state<Record<string, Record<string, Record<string, string>>>>({});
let previewFields = $state<Record<string, PreviewField[]>>({});
const reading = new Set<string>();
async function read(key: string, limit: number) {
  if (reading.has(key)) return;
  reading.add(key);
  try {
    const response = await fetch(
      `/api/shell/import/preview?table=${encodeURIComponent(key)}&limit=${limit}`,
    );
    if (!response.ok) return;
    const body = await response.json();
    if (Array.isArray(body.records)) {
      rows[key] = body.records;
      labels[key] = body.labels ?? {};
      if (Array.isArray(body.fields)) previewFields[key] = body.fields;
    }
  } catch {
    // The preview is optional; the proof above stands without it.
  } finally {
    reading.delete(key);
  }
}
const previewable = $derived(
  current.status === 'review' && current.proof?.ok === true,
);
$effect(() => {
  if (!previewable) return;
  for (const table of tables)
    if (!rows[table.key] && (sourceEvidenceOpen || !sourceKeys.has(table.key)))
      void read(table.key, IMPORT_PREVIEW_ROWS);
  if (unifiedSales)
    for (const key of [WORKBOOK_SALES_PREVIEW, WORKBOOK_SALE_ITEMS_PREVIEW])
      if (!rows[key]) void read(key, IMPORT_PREVIEW_ROWS);
});
function usesSource({ spec }: PlanReport): boolean {
  return (
    typeof spec === 'object' &&
    spec !== null &&
    'source' in spec &&
    typeof spec.source === 'string' &&
    sourceKeys.has(spec.source)
  );
}
/** Everything the column list used to say, now once under the column name. */
function columnHint(
  table: PlanTable,
  field: (typeof table.fields)[number],
): string {
  const parts = [previewType(field, current.plan)];
  if (field.column)
    parts.push(
      shellT(ShellM['app_shell.importreview.column_f20745'], {
        value1: columnName(field.column),
      }),
    );
  if (field.choices) parts.push(field.choices.join(', '));
  if (field.calculated) {
    parts.push(
      shellT(ShellM['app_shell.importreview.calculated_7b0aaa'], {
        value1: formulaWords(
          field.calculated as GeneratedExpression,
          Object.fromEntries(table.fields.map((f) => [f.key, f.label])),
        ),
      }),
    );
    if (field.cachedColumn)
      parts.push(
        shellT(
          ShellM['app_shell.importreview.workbook_result_in_column_db69c3'],
          {
            value1: columnName(field.cachedColumn),
            value2: current.proof?.ok
              ? shellT(ShellM['app_shell.import_review.matches_the_workbook'])
              : shellT(ShellM['app_shell.import_review.not_yet_proven']),
          },
        ),
      );
  }
  return parts.join(' · ');
}
async function showAll(key: string) {
  expanded[key] = true;
  await read(key, IMPORT_PREVIEW_MAX);
}
</script>
{#snippet rowPreview(title: string, key: string, shown: Record<string, unknown>[], fields: PreviewField[], table?: PlanTable)}
  {@const names = table && current.plan?.engineNames?.tables[table.key]?.fields}
  <div class="smrt-app-shell__tablewrap" data-smrt-part="body">
    <table class="smrt-app-shell__table" data-smrt-part="table" aria-label={shellT(ShellM['app_shell.importreview.row_preview_107a1a'], { value1: title })}>
      <thead><tr>
        {#each fields as field, index (field.key)}
          {@const sourceField = table?.fields[index]}
          <th scope="col">{field.label}{#if table && sourceField}<br /><small data-smrt-part="hint">{columnHint(table, sourceField)}</small>{/if}</th>
        {/each}
      </tr></thead>
      <tbody>{#each shown as row, index (row.id ?? index)}
        <tr>{#each fields as field (field.key)}
          {@const name = table ? names?.[field.key] ?? '' : field.key}
          <td>{previewCell(row[name], field, labels[key]?.[String(row.id)]?.[name])}</td>
        {/each}</tr>
      {/each}</tbody>
    </table>
  </div>
{/snippet}
{#snippet reportList(entries: PlanReport[])}
  {#if entries.length}
    <section class="smrt-app-shell__card" data-smrt-part="panel">
      <h2>{shellT(ShellM['app_shell.import_review.reports'])}</h2>
      <ul>{#each entries as report (report.key)}<li>{report.label}</li>{/each}</ul>
    </section>
  {/if}
{/snippet}
{#snippet workbookTable(table: PlanTable)}
  {@const facts = current.proof?.facts.tables[table.key]}
  {@const salesSource = sourceKeys.has(table.key)}
  {@const history = salesSource ? current.proposal?.history : undefined}
  {@const fields = table.key === history?.table
    ? table.fields.filter((field) => field.key !== history.total || field.column !== undefined || field.cachedColumn !== undefined)
    : table.fields}
  <section class="smrt-app-shell__card" data-smrt-part="panel" aria-label={table.label}>
    <h2>{table.label}</h2>
    <p>{table.source.sheet} · {table.source.range}</p>
    {#if facts}<p>{facts.read} {shellT(ShellM["app_shell.import_review.rows_read"])} {facts.skipped} {shellT(ShellM["app_shell.import_review.skipped"])} {current.proof?.loaded[table.key] ?? 0} {shellT(ShellM["app_shell.import_review.loaded"])}</p>{/if}
    <p data-smrt-part="hint">{#if current.proof?.ok}<span>{shellT(ShellM["app_shell.import_review.totals_match"])}</span> · {/if}<span>{shellT(ShellM[fields.length===1?'app_shell.import.columns_one':'app_shell.import.columns_other'],{count:number.format(fields.length)})}</span></p>
    {#if fields.length}
      {@const have = rows[table.key] ?? []}
      {@const loaded = current.proof?.loaded[table.key] ?? have.length}
      {@const shown = expanded[table.key] ? have : have.slice(0, IMPORT_PREVIEW_ROWS)}
      {@render rowPreview(table.label, table.key, shown, fields, { ...table, fields })}
      {#if have.length}<p data-smrt-part="hint">{shellT(ShellM["app_shell.import_review.showing"])} {shown.length} {shellT(ShellM["app_shell.import_review.of"])} {loaded} {shellT(ShellM["app_shell.import_review.rows"])}
        {#if !expanded[table.key] && loaded > shown.length} · <button type="button" onclick={() => showAll(table.key)}>{shellT(ShellM["app_shell.import_review.show_all"])} {loaded} {shellT(ShellM["app_shell.import_review.rows"])}</button>{/if}
        {#if expanded[table.key] && loaded > IMPORT_PREVIEW_MAX} {shellT(ShellM["app_shell.import_review.the_first"])} {IMPORT_PREVIEW_MAX} {shellT(ShellM["app_shell.import_review.are_shown"])}{/if}</p>{/if}
    {/if}
    {#if current.proof}
      {@const totals = Object.entries(current.proof.facts.sums[table.key] ?? {}).flatMap(([field, total]) => {
        const definition = table.fields.find((f) => f.key === field);
        if (salesSource && definition?.type === 'money') return [];
        return definition && (definition.type !== 'integer' || /^(qty|quantity|units|count)$/.test(definition.key))
          ? [`${fieldLabel(current.plan, table.key, field)}: ${importTotal(total, definition.money)}`]
          : [];
      })}
      <p data-smrt-part="hint"><strong>{shellT(ShellM["app_shell.import_review.totals_proof"])}</strong> · {current.proof.ok ? shellT(ShellM["app_shell.import_review.row_counts_and_source_column_checks_match_the_workbook"]) : shellT(ShellM["app_shell.import_review.the_loaded_data_did_not_pass_every_check"])}</p>
      {#if totals.length}<p data-smrt-part="hint">{totals.join(' · ')}</p>{/if}
    {/if}
  </section>
{/snippet}
<div data-smrt-component="AppShellImportReview" class="smrt-app-shell__page">
  {#if current.proposal && unifiedSales}
    {@const proposal = current.proposal}
    {@const salesTitle = shellT(ShellM['app_shell.workbook_sales.unified_title'])}
    {@const itemsTitle = shellT(ShellM['app_shell.workbook_sales.unified_items'])}
    <section class="smrt-app-shell__card" data-smrt-part="panel" aria-label={salesTitle}>
      <h2>{salesTitle}</h2>
      <p>{shellT(ShellM['app_shell.workbook_sales.unified_totals'], {
        sales: number.format(unifiedSales.sales),
        items: number.format(unifiedSales.items),
      })}</p>
      <p>{shellT(ShellM['app_shell.workbook_sales.unified_revenue'], {
        total: importTotal(proposal.history.revenue, proposal.money),
      })}</p>
      <p>{shellT(ShellM[unifiedSales.grouping === 'receipts'
        ? 'app_shell.workbook_sales.unified_receipts'
        : unifiedSales.grouping === 'customer-date'
          ? 'app_shell.workbook_sales.unified_customer_date'
          : 'app_shell.workbook_sales.unified_rows'])}</p>
      <p>{shellT(ShellM['app_shell.workbook_sales.posting'])}</p>
      {#if previewFields[WORKBOOK_SALES_PREVIEW]?.length}
        {@render rowPreview(salesTitle, WORKBOOK_SALES_PREVIEW, rows[WORKBOOK_SALES_PREVIEW] ?? [], previewFields[WORKBOOK_SALES_PREVIEW])}
      {/if}
      {#if previewFields[WORKBOOK_SALE_ITEMS_PREVIEW]?.length}
        <h3>{itemsTitle}</h3>
        {@render rowPreview(itemsTitle, WORKBOOK_SALE_ITEMS_PREVIEW, rows[WORKBOOK_SALE_ITEMS_PREVIEW] ?? [], previewFields[WORKBOOK_SALE_ITEMS_PREVIEW])}
      {/if}
    </section>
  {/if}
  {#if current.design && (['review', 'failed', 'clarification'].includes(current.status))}
    {@const { design, experience, history, sourceCaptions } = current.design}
    {@const proposedModels = design.models.filter(({ table }) => !sourceKeys.has(table))}
    <section class="smrt-app-shell__card" data-smrt-part="panel">
      <h2>{shellT(ShellM['app_shell.workbook_design.title'])}</h2>
      {#if current.status !== 'review'}<p>{shellT(ShellM['app_shell.workbook_design.previous'])}</p>{/if}
      <p><strong>{experience.title}</strong></p>
      <p>{design.goal}</p>
      {#if design.activities.length}
        <h3>{shellT(ShellM['app_shell.workbook_design.activities'])}</h3>
        <ul>{#each design.activities as activity}
          <li>{activity.label} · {shellT(ShellM[activity.status === 'observed' ? 'app_shell.workbook_design.observed' : 'app_shell.workbook_design.inferred'])}
            {#if activity.evidence.length} · {activity.evidence.map(({ table, field }) => fieldLabel(current.plan, table, field)).join(', ')}{/if}
          </li>
        {/each}</ul>
      {/if}
      {#if experience.tasks.length}
        <h3>{shellT(ShellM['app_shell.workbook_design.tasks'])}</h3>
        <ul>{#each experience.tasks as task (task.id)}<li>{task.label}</li>{/each}</ul>
      {/if}
      {#if current.plan && proposedModels.length}
        <h3>{shellT(ShellM['app_shell.workbook_design.data'])}</h3>
        <ul>{#each proposedModels as model (model.table)}
          <li>{fieldLabel(current.plan, model.table)} · {shellT(ShellM[model.visibility === 'visible' ? 'app_shell.workbook_design.visible' : 'app_shell.workbook_design.supporting'])}</li>
        {/each}</ul>
      {/if}
      {#if design.questions.length}
        <h3>{shellT(ShellM['app_shell.workbook_design.questions'])}</h3>
        <ul>{#each design.questions as question}<li>{question}</li>{/each}</ul>
      {/if}
      {#if sourceCaptions?.length}
        <h3>{shellT(ShellM['app_shell.workbook_design.source_captions'])}</h3>
        <p>{shellT(ShellM['app_shell.workbook_design.source_captions_help'])}</p>
        <ul>{#each sourceCaptions as caption}<li>{caption.sheet} · {caption.range}</li>{/each}</ul>
      {/if}
      {#if history.kind === 'receipts' && !unifiedSales}<p>{shellT(ShellM['app_shell.workbook_design.receipt_history'], { headers: history.headers, lines: history.lines })}</p>{/if}
    </section>
  {/if}
  {@render children?.()}
  {#if current.proposal && !unifiedSales}
    {@const proposal = current.proposal}
    <section class="smrt-app-shell__card" data-smrt-part="panel">
      <h2>{shellT(ShellM['app_shell.workbook_sales.title'])}</h2>
      <p>{shellT(ShellM['app_shell.workbook_sales.summary'], {
        stock: proposal.stock.rows,
        history: proposal.history.rows,
        total: importTotal(proposal.history.revenue, proposal.money),
      })}</p>
      <p>{shellT(ShellM['app_shell.workbook_sales.posting'])}</p>
    </section>
  {/if}
  {#each tables.filter((table) => !sourceKeys.has(table.key)) as table (table.key)}
    {@render workbookTable(table)}
  {/each}
  {@render reportList(reports.filter((report) => !usesSource(report)))}
  {#if sourceTables.length || sourceReports.length}
    <details class="smrt-app-shell__card" bind:open={sourceEvidenceOpen}>
      <summary>{shellT(ShellM['app_shell.workbook_sales.source_evidence'])}</summary>
      <p>{shellT(ShellM['app_shell.workbook_sales.source_evidence_help'])}</p>
      {#each sourceTables as table (table.key)}
        {@render workbookTable(table)}
      {/each}
      {@render reportList(sourceReports)}
    </details>
  {/if}
  {#if current.untranslatedFormulas?.length}
    <section class="smrt-app-shell__card" data-smrt-part="panel"><h2>{shellT(ShellM["app_shell.import_review.formulas_not_translated"])}</h2>
      <p>{shellT(ShellM["app_shell.import_review.these_fields_keep_the_workbooks_saved_results_they_will_not_recalculate_whe"])}</p>
      <ul>{#each current.untranslatedFormulas as entry (`${entry.table}:${entry.field}`)}<li>{entry.sheet} · {fieldLabel(current.plan, entry.table, entry.field)}{shellT(ShellM["app_shell.import_review.column"])} {columnName(entry.column)} · {shellT(ShellM[entry.count===1?'app_shell.import.formulas_one':'app_shell.import.formulas_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(entry.count)})}
        <ul>{#each entry.examples as example (example.cell)}<li>{example.cell}: {example.formula}</li>{/each}</ul>
      </li>{/each}</ul>
    </section>
  {/if}
  {#if current.findings?.length}
    <section class="smrt-app-shell__card" data-smrt-part="panel"><h2>{shellT(ShellM["app_shell.import_review.findings"])}</h2>
      <p>{shellT(ShellM["app_shell.import_review.up_to_20_examples_are_shown_for_each_check_table_and_field_each_example_inc"])}</p>
      <ul>{#each current.findings as finding, index (index)}
        <li>{findingLabel(finding)} · {fieldLabel(current.plan, finding.table)}{finding.field ? `, ${fieldLabel(current.plan, finding.table, finding.field)}` : ''}
          {#if finding.sheet} · {finding.sheet}{/if}{#if finding.cell} · {finding.cell}{/if} · {shellT(ShellM[finding.count===1?'app_shell.import.findings_one':'app_shell.import.findings_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(finding.count)})}
          {#if finding.expected !== undefined} {shellT(ShellM["app_shell.import_review.expected"])} {finding.expected ?? shellT(ShellM['app_shell.import.blank'])}{/if}{#if finding.actual !== undefined} {shellT(ShellM["app_shell.import_review.found"])} {finding.actual ?? shellT(ShellM['app_shell.import.blank'])}{/if}
        </li>
      {/each}</ul>
    </section>
  {/if}
</div>
