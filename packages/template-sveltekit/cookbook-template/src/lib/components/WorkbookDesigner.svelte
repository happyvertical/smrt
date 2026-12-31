<script lang="ts">
import type { OnboardingProposal } from '@happyvertical/smrt-svelte/onboarding';
import { Checkbox, FormGroup, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { type Snippet, untrack } from 'svelte';
import { M } from '../i18n/cookbook.js';
import WorkbookDesignerProgress from './WorkbookDesignerProgress.svelte';

let {
  proposal,
  recipeIds,
  hints,
  filename,
  pending,
  busy,
  onToggle,
  onMapField,
  canRevise = false,
  onRevise,
  onInterpret,
  revisionNote = $bindable(''),
  children,
}: {
  proposal: OnboardingProposal;
  recipeIds: string[];
  hints: OnboardingProposal['mappingHints'];
  filename?: string | null;
  pending: boolean;
  busy: boolean;
  onToggle: (id: string, checked: boolean) => void;
  onMapField: (index: number, field: string, value: string) => void;
  canRevise?: boolean;
  onRevise?: (note: string) => void;
  onInterpret?: () => void;
  revisionNote?: string;
  children?: Snippet;
} = $props();
const { t } = useI18n();
const id = $props.id();
// An empty app starts from the list of tasks, so it is open at once.
let showTasks = $state(untrack(() => !proposal.uploadId && !recipeIds.length));
let taskQuery = $state('');
const relevant = $derived(
  new Set([
    ...proposal.evidence.map(({ recipeId }) => recipeId),
    ...hints.map(({ recipeId }) => recipeId),
  ]),
);
const primaryTasks = $derived(
  proposal.recipes.filter(
    (recipe) =>
      recipe.selected ||
      recipe.inUse ||
      recipeIds.includes(recipe.id) ||
      relevant.has(recipe.id),
  ),
);
const additionalTasks = $derived(
  proposal.recipes.filter(
    (recipe) =>
      !recipe.selected &&
      !recipe.inUse &&
      !recipeIds.includes(recipe.id) &&
      !relevant.has(recipe.id),
  ),
);
const filteredTasks = $derived(
  additionalTasks.filter((recipe) =>
    recipe.label
      .toLocaleLowerCase()
      .includes(taskQuery.trim().toLocaleLowerCase()),
  ),
);

function fieldLabel(field: string) {
  const key = `cookbook.workbook.${field}` as keyof typeof M;
  return M[key] ? t(M[key]) : field;
}
</script>

<div class="designer-review" data-smrt-component="WorkbookDesigner">
  {#if proposal.uploadId}
    <WorkbookDesignerProgress stage="designing" {filename}
      details={{
        reading: t(M['cookbook.designer.inspected']),
        designing: t(M['cookbook.designer.proposed_tasks'], { count: recipeIds.length }),
      }}
    />
  {/if}
  <Card padding="sm">
    <section aria-labelledby="{id}-contents">
      <h2 id="{id}-contents">{t(M['cookbook.designer.proposed_heading'])}</h2>
      {#if primaryTasks.length}
        <ul class="choices" data-smrt-part="proposed-tasks">
          {#each primaryTasks as recipe (recipe.id)}
            <li>
              <Checkbox label={recipe.label} checked={recipeIds.includes(recipe.id)} disabled={busy || pending} onchange={(event) => onToggle(recipe.id, event.currentTarget.checked)} interaction={false} />
              {#if relevant.has(recipe.id)}<p class="source">{recipe.reason}</p>{/if}
              {#if recipe.inUse && !recipeIds.includes(recipe.id)}
                <p class={recipe.holdsRecords ? 'warning' : 'source'}>{t(M[recipe.holdsRecords ? 'cookbook.onboarding.off_with_records' : 'cookbook.onboarding.off_in_use'])}</p>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if !recipeIds.length}<p>{t(M['cookbook.onboarding.empty_app'])}</p>{/if}
      {#if additionalTasks.length}
        <div class="add-task">
          <Button variant="secondary" aria-expanded={showTasks} aria-controls="{id}-additional" disabled={busy || pending} onclick={() => { showTasks = !showTasks; }}>
            {t(M[showTasks ? 'cookbook.designer.hide_tasks' : 'cookbook.designer.add_task'])}
          </Button>
          {#if showTasks}
            <div class="additional" id="{id}-additional">
              <label for="{id}-task-search">{t(M['cookbook.designer.search_tasks'])}</label>
              <input id="{id}-task-search" type="search" bind:value={taskQuery} disabled={busy || pending} />
              {#if filteredTasks.length}
                <ul class="choices" data-smrt-part="additional-tasks">
                  {#each filteredTasks as recipe (recipe.id)}
                    <li><Checkbox label={recipe.label} checked={false} disabled={busy || pending} onchange={(event) => onToggle(recipe.id, event.currentTarget.checked)} interaction={false} /></li>
                  {/each}
                </ul>
              {:else}<p role="status">{t(M['cookbook.designer.no_tasks'])}</p>{/if}
            </div>
          {/if}
        </div>
      {/if}
    </section>
  </Card>
  {#if proposal.uncertainties.length}
    <Card padding="sm">
      <section aria-labelledby="{id}-findings">
        <h2 id="{id}-findings">{t(M['cookbook.onboarding.uncertain'])}</h2>
        <ul>{#each proposal.uncertainties as uncertainty}<li>{uncertainty}</li>{/each}</ul>
      </section>
    </Card>
  {/if}
  {#if children}{@render children()}{/if}
  {#if proposal.evidence.length}
    <Card padding="sm">
      <details class="more">
        <summary id="{id}-evidence">{t(M['cookbook.onboarding.workbook_evidence'])}</summary>
        <div class="tablewrap">
          <table aria-labelledby="{id}-evidence">
            <thead>
              <tr><th scope="col">{t(M['cookbook.designer.source'])}</th><th scope="col">{t(M['cookbook.designer.columns'])}</th><th scope="col">{t(M['cookbook.designer.reason'])}</th></tr>
            </thead>
            <tbody>
              {#each proposal.evidence as item (JSON.stringify([item.recipeId,item.sheet,item.headerRow]))}
                <tr>
                  <td>{t(M['cookbook.workbook.region'], {sheet: item.sheet, row: item.headerRow})}</td>
                  <td>{item.headers.join(' · ')}</td><td>{item.reason}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  {/if}
  {#if hints.length}
    <Card padding="sm"><details class="more">
    <summary>{t(M['cookbook.onboarding.mapping_title'])}</summary>
    <p>{t(M['cookbook.onboarding.mapping_help'])}</p>
    {#each hints as hint, index}
      <div class="hint">
        <section aria-labelledby="{id}-mapping-{index}">
          <h3 id="{id}-mapping-{index}">{hint.role === 'stock' ? t(M['cookbook.workbook.opening']) : hint.role === 'sales' ? t(M['cookbook.workbook.sales']) : t(M['cookbook.onboarding.advisory_only'])}</h3>
          <p class="source">{t(M['cookbook.workbook.region'], {sheet: hint.sheet, row: hint.headerRow})}</p>
          {#each hint.missing.filter((field) => field.includes(' ')) as unresolved}<p>{unresolved}</p>{/each}
          <div class="mapping">
            {#each [...new Set([...Object.keys(hint.fields), ...hint.missing])].filter((field) => !field.includes(' ')).sort() as field (field)}
              <FormGroup label={fieldLabel(field)}>
                <Select value={String(hint.fields[field] ?? '')} interaction={false} disabled={pending || busy || !recipeIds.includes(hint.recipeId)} onchange={(event) => onMapField(index, field, event.currentTarget.value)}>
                  <option value="">{t(M['cookbook.onboarding.skip_field'])}</option>
                  {#each hint.availableColumns as column (column.column)}
                    <option value={String(column.column)}>{t(M['cookbook.workbook.column'], {column: column.column})} · {column.header}</option>
                  {/each}
                </Select>
              </FormGroup>
            {/each}
          </div>
        </section>
      </div>
    {/each}
    </details></Card>
  {/if}
  {#if canRevise && onRevise}
    <Card padding="sm">
      <details class="more">
      <summary id="{id}-revision">{t(M['cookbook.designer.revise'])}</summary>
      {#if onInterpret}
        <Button variant="secondary" disabled={pending || busy} onclick={onInterpret}>{t(M['cookbook.designer.ai_interpret'])}</Button>
      {/if}
      <form class="revision" aria-labelledby="{id}-revision" onsubmit={(event) => {
        event.preventDefault();
        if (!onRevise || !revisionNote.trim() || pending || busy) return;
        onRevise(revisionNote.trim());
      }}>
        <p id="{id}-revision-help">{t(M['cookbook.designer.revise_help'])}</p>
        <label for="{id}-note">{t(M['cookbook.designer.revise_note'])}</label>
        <textarea id="{id}-note" bind:value={revisionNote} aria-describedby="{id}-revision-help" required maxlength={2000} disabled={pending || busy} rows={3}></textarea>
        <Button type="submit" disabled={pending || busy || !revisionNote.trim()}>{t(M['cookbook.designer.revise_submit'])}</Button>
      </form>
      </details>
    </Card>
  {/if}
</div>

<style>
  .designer-review, section, .revision { display: grid; gap: var(--smrt-spacing-3); min-inline-size: 0; }
  .designer-review { margin-block: var(--smrt-spacing-4); }
  h2,h3,p,ul { margin: 0; }
  .warning { color: var(--smrt-color-error); }
  .source { color: var(--smrt-color-on-surface-variant); font-size: var(--smrt-typography-body-medium-size); }
  .more > summary { cursor: pointer; font: var(--smrt-typography-title-medium-font); }
  .more[open] > summary { margin-block-end: var(--smrt-spacing-3); }
  .hint { padding-block: var(--smrt-spacing-3); border-block-start: var(--smrt-hairline); }
  .choices { display: grid; gap: var(--smrt-spacing-3); list-style: none; padding: 0; }
  .add-task, .additional { display: grid; justify-items: start; gap: var(--smrt-spacing-2); min-inline-size: 0; }
  .additional { inline-size: 100%; }
  .additional input { inline-size: 100%; color: inherit; background: var(--smrt-color-surface); border: var(--smrt-hairline); border-radius: var(--smrt-radius-small); padding: var(--smrt-spacing-2); font: inherit; }
  .mapping { display: grid; gap: var(--smrt-spacing-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); }
  .revision { justify-items: start; margin-block-start: var(--smrt-spacing-3); }
  .revision textarea { inline-size: 100%; resize: vertical; font: inherit; padding: var(--smrt-spacing-2); color: inherit; background: var(--smrt-color-surface); border: var(--smrt-hairline); border-radius: var(--smrt-radius-small); }
  .tablewrap { max-inline-size: 100%; overflow-x: auto; border: var(--smrt-card-border, var(--smrt-hairline)); border-radius: var(--smrt-panel-radius, var(--smrt-radius-medium)); }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: var(--smrt-table-cell-padding-block) var(--smrt-spacing-3); text-align: start; vertical-align: top; border-block-end: var(--smrt-hairline); }
  th { white-space: nowrap; color: var(--smrt-color-on-surface-variant); font-size: var(--smrt-typography-body-small-size); }
  tbody tr:last-child td { border-block-end: 0; }
</style>
