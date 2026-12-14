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
import { createLocalizedFormula } from '../ui/formula.ts';
import { createLocalizedImport, type ImportState } from '../ui/import.ts';

let { current, children }: { current: ImportState; children?: Snippet } =
  $props();
// Loaded draft rows and link labels from the workbook-ordered preview read.
let rows = $state<Record<string, Record<string, unknown>[]>>({});
let expanded = $state<Record<string, boolean>>({});
let labels = $state<Record<string, Record<string, Record<string, string>>>>({});
async function read(key: string, limit: number) {
  try {
    const response = await fetch(
      `/api/shell/import/preview?table=${encodeURIComponent(key)}&limit=${limit}`,
    );
    if (!response.ok) return;
    const body = await response.json();
    if (Array.isArray(body.records)) {
      rows[key] = body.records;
      labels[key] = body.labels ?? {};
    }
  } catch {
    // The preview is optional; the proof above stands without it.
  }
}
const previewable = $derived(
  current.status === 'review' && current.proof?.ok === true,
);
$effect(() => {
  if (!previewable) return;
  for (const table of current.plan?.tables ?? [])
    if (!rows[table.key]) void read(table.key, IMPORT_PREVIEW_ROWS);
});
/** Everything the column list used to say, now once under the column name. */
function columnHint(
  table: NonNullable<ImportState['plan']>['tables'][number],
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
<div data-smrt-component="AppShellImportReview" class="smrt-app-shell__page">
  {#if current.design && (current.status === 'review' || current.status === 'failed')}
    {@const { design, experience, history, sourceCaptions } = current.design}
    <section class="smrt-app-shell__card" data-smrt-part="panel">
      <h2>{shellT(ShellM['app_shell.workbook_design.title'])}</h2>
      {#if current.status === 'failed'}<p>{shellT(ShellM['app_shell.workbook_design.previous'])}</p>{/if}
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
      {#if current.plan && design.models.length}
        <h3>{shellT(ShellM['app_shell.workbook_design.data'])}</h3>
        <ul>{#each design.models as model (model.table)}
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
      {#if history.kind === 'receipts'}<p>{shellT(ShellM['app_shell.workbook_design.receipt_history'], { headers: history.headers, lines: history.lines })}</p>{/if}
    </section>
  {/if}
  {@render children?.()}
  {#if current.proposal}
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
  {#each current.plan?.tables ?? [] as table (table.key)}
    {@const facts = current.proof?.facts.tables[table.key]}
    <section class="smrt-app-shell__card" data-smrt-part="panel" aria-label={table.label}>
      <h2>{table.label}</h2>
      <p>{table.source.sheet} · {table.source.range}</p>
      {#if facts}<p>{facts.read} {shellT(ShellM["app_shell.import_review.rows_read"])} {facts.skipped} {shellT(ShellM["app_shell.import_review.skipped"])} {current.proof?.loaded[table.key] ?? 0} {shellT(ShellM["app_shell.import_review.loaded"])}</p>{/if}
      <p data-smrt-part="hint">{#if current.proof?.ok}<span>{shellT(ShellM["app_shell.import_review.totals_match"])}</span> · {/if}<span>{shellT(ShellM[table.fields.length===1?'app_shell.import.columns_one':'app_shell.import.columns_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(table.fields.length)})}</span></p>
      {#if table.fields.length}
        {@const names = current.plan?.engineNames?.tables[table.key]?.fields ?? {}}
        {@const have = rows[table.key] ?? []}
        {@const loaded = current.proof?.loaded[table.key] ?? have.length}
        {@const shown = expanded[table.key] ? have : have.slice(0, IMPORT_PREVIEW_ROWS)}
        <div class="smrt-app-shell__tablewrap" data-smrt-part="body">
          <table class="smrt-app-shell__table" data-smrt-part="table" aria-label={shellT(ShellM["app_shell.importreview.row_preview_107a1a"], { value1: table.label })}>
            <thead><tr>{#each table.fields as field (field.key)}<th scope="col">{field.label}<br /><small data-smrt-part="hint">{columnHint(table, field)}</small></th>{/each}</tr></thead>
            <tbody>{#each shown as row, index (row.id ?? index)}<tr>{#each table.fields as field (field.key)}<td>{previewCell(row[names[field.key]], field, labels[table.key]?.[String(row.id)]?.[names[field.key]])}</td>{/each}</tr>{/each}</tbody>
          </table>
        </div>
        {#if have.length}<p data-smrt-part="hint">{shellT(ShellM["app_shell.import_review.showing"])} {shown.length} {shellT(ShellM["app_shell.import_review.of"])} {loaded} {shellT(ShellM["app_shell.import_review.rows"])}
          {#if !expanded[table.key] && loaded > shown.length} · <button type="button" onclick={() => showAll(table.key)}>{shellT(ShellM["app_shell.import_review.show_all"])} {loaded} {shellT(ShellM["app_shell.import_review.rows"])}</button>{/if}
          {#if expanded[table.key] && loaded > IMPORT_PREVIEW_MAX} {shellT(ShellM["app_shell.import_review.the_first"])} {IMPORT_PREVIEW_MAX} {shellT(ShellM["app_shell.import_review.are_shown"])}{/if}</p>{/if}
      {/if}
      {#if current.proof}
        {@const totals = Object.entries(current.proof.facts.sums[table.key] ?? {}).flatMap(([field, total]) => {
          const definition = table.fields.find((f) => f.key === field);
          return definition && (definition.type !== 'integer' || /^(qty|quantity|units|count)$/.test(definition.key))
            ? [`${fieldLabel(current.plan, table.key, field)}: ${importTotal(total, definition.money)}`]
            : [];
        })}
        <p data-smrt-part="hint"><strong>{shellT(ShellM["app_shell.import_review.totals_proof"])}</strong> · {current.proof.ok ? shellT(ShellM["app_shell.import_review.row_counts_and_source_column_checks_match_the_workbook"]) : shellT(ShellM["app_shell.import_review.the_loaded_data_did_not_pass_every_check"])}</p>
        {#if totals.length}<p data-smrt-part="hint">{totals.join(' · ')}</p>{/if}
      {/if}
    </section>
  {/each}
  {#if current.plan?.reports?.length}
    <section class="smrt-app-shell__card" data-smrt-part="panel"><h2>{shellT(ShellM["app_shell.import_review.reports"])}</h2><ul>{#each current.plan.reports as report (report.key)}<li>{report.label}</li>{/each}</ul></section>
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
