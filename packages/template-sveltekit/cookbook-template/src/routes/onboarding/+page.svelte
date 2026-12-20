<script lang="ts">
import { goto } from '$app/navigation';
import { AssistantApprovalCard, createAssistantHttpTransport } from '@happyvertical/smrt-chat/svelte';
import { createConnectAiClient } from '@happyvertical/smrt-svelte/connect-ai';
import { createOnboardingClient, FirstRunOnboarding, type OnboardingAction, type OnboardingProposal, type OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import { Checkbox, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount, tick, untrack } from 'svelte';
import { M } from '../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
const client = createOnboardingClient({ endpoint: '/api/onboarding' });
const connectAi = createConnectAiClient({ endpoint: '/api/connect-ai' });
const appName = $derived(data.productName ?? t(M['template_sveltekit.onboarding.app_name']));
const approvalTransport = createAssistantHttpTransport({ endpoint: '/api/assistant' });
let progress = $state<OnboardingState | null>(untrack(() => data.onboarding));
let requestedUploadId = $state<string | null>(untrack(() => data.uploadId));
let recipeIds = $state<string[]>(untrack(() => data.onboarding?.proposal?.recipes.filter((recipe) => recipe.selected).map(({id}) => id) ?? []));
let hints = $state<OnboardingProposal['mappingHints']>(untrack(() => structuredClone(data.onboarding?.proposal?.mappingHints ?? [])));
let dirty = $state(false);
let busy = $state(false);
let failed = $state(false);
let heading = $state<HTMLHeadingElement>();
let notice = $state<HTMLElement>();
let reviewHeading = $state<HTMLHeadingElement>();
const pending = $derived(!!progress?.approvalId && (!progress.approval || ['pending', 'approved', 'executing'].includes(progress.approval.status)));
const proposal = $derived(progress?.proposal);
const unavailable = $derived(!!proposal?.uploadId && !proposal.sourceAvailable);
const hasUnreviewedUpload = $derived(!!requestedUploadId && requestedUploadId !== proposal?.uploadId);
const needsRestart = $derived(progress?.completed && !progress.rerunning);
const active = new AbortController();

async function accept(next: OnboardingState) {
  progress = next;
  requestedUploadId = next.proposal?.uploadId ?? null;
  recipeIds = next.proposal?.recipes.filter(({selected}) => selected).map(({id}) => id) ?? [];
  hints = structuredClone(next.proposal?.mappingHints ?? []);
  dirty = false;
  if (next.completed && !next.rerunning) {
    const typed = recipeIds.includes('commerce.market-stock') && next.proposal?.mappingHints.some((hint) => hint.role !== 'advisory' && recipeIds.includes(hint.recipeId));
    const href = next.proposal?.uploadId && typed ? '/workbook?' + new URLSearchParams({ upload: next.proposal.uploadId }) : '/';
    await goto(data.returnToWorkbook?.includes('proposal=') ? data.returnToWorkbook : href, { invalidateAll: true });
    return;
  }
  await tick();
  (next.preview ? reviewHeading : heading)?.focus();
}

async function run(action?: OnboardingAction, preview = false) {
  if (busy || !progress) return;
  busy = true;
  failed = false;
  try {
    let next = progress;
    if (preview && dirty) {
      const mappingHints = $state.snapshot(hints).map(({sheet, headerRow, role, recipeId, fields}) => ({sheet, headerRow, role, recipeId, fields}));
      next = await client.change({ action: 'edit', recipeIds: [...recipeIds], mappingHints }, next.revision, active.signal);
    }
    if (preview && next.proposal) action = { action: 'preview', id: next.proposal.id };
    await accept(action ? await client.change(action, next.revision, active.signal) : await client.state(active.signal));
  } catch {
    if (!active.signal.aborted) {
      failed = true;
      await tick();
      notice?.focus();
    }
  } finally {
    busy = false;
  }
}

function toggle(id: string, checked: boolean) {
  recipeIds = checked ? [...recipeIds.filter((value) => value !== id), id] : recipeIds.filter((value) => value !== id);
  dirty = true;
}
function mapField(index: number, field: string, value: string) {
  const hint = hints[index];
  if (value) hint.fields[field] = Number(value);
  else delete hint.fields[field];
  hint.missing = value ? hint.missing.filter((entry) => entry !== field) : [...new Set([...hint.missing, field])];
  dirty = true;
}
function fieldLabel(field: string) {
  const key = `cookbook.workbook.${field}` as keyof typeof M;
  return M[key] ? t(M[key]) : field;
}
onMount(() => { heading?.focus(); return () => active.abort(); });
</script>

<svelte:head><title>{t(M['cookbook.onboarding.title'])} {data.productName ?? t(M['template_sveltekit.onboarding.app_name'])}</title></svelte:head>

{#if !data.workbookAvailable}
  {#if data.onboarding}
    <FirstRunOnboarding {client} {connectAi} {approvalTransport} initialState={data.onboarding} {appName} description={t(M['cookbook.onboarding.description'])} apiKeyHref="/settings/inference?returnTo=onboarding" oncomplete={() => goto('/', { invalidateAll: true })} />
  {/if}
{:else}
<main class="setup" aria-busy={busy}>
  <Card padding="lg">
    {#if needsRestart}
      <h1 bind:this={heading} tabindex="-1">{t(M['cookbook.onboarding.restart_title'])}</h1>
      <p>{t(M['cookbook.onboarding.restart_help'])}</p>
      <Button disabled={busy} onclick={() => run({action: 'restart'})}>{t(M['cookbook.onboarding.restart_title'])}</Button>
      <Button href="/settings" variant="ghost">{t(M['cookbook.onboarding.back_settings'])}</Button>
    {:else if !proposal || hasUnreviewedUpload || (unavailable && !pending)}
      <h1 bind:this={heading} tabindex="-1">{t(M['cookbook.onboarding.workbook_title'])}</h1>
      <p>{t(M['cookbook.onboarding.workbook_intro'])}</p>
      {#if data.expired || unavailable}<p role="alert">{t(M['cookbook.workbook.expired'])}</p>{/if}
      {#if hasUnreviewedUpload && requestedUploadId}
        <p>{t(M['cookbook.workbook.sample_file'], {name: data.filename ?? ''})}</p>
        <Button disabled={busy || pending} onclick={() => run({action: 'propose', uploadId: requestedUploadId!})}>{t(M['cookbook.onboarding.review_proposal'])}</Button>
      {/if}
      {#if data.workbookAvailable && !pending}
        <form method="POST" enctype="multipart/form-data" action="/workbook?/inspect" class="upload" onsubmit={(event) => { if (busy) event.preventDefault(); else busy = true; }}>
          <FormGroup label={t(M['cookbook.workbook.file'])} hint={t(M['cookbook.workbook.file_limit'])} required>
            <Input type="file" name="workbook" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" interaction={false} required />
          </FormGroup>
          <Button type="submit" disabled={busy}>{t(M['cookbook.onboarding.inspect'])}</Button>
        </form>
      {/if}
      {#if !pending}<Button variant="ghost" disabled={busy} onclick={() => run({action: 'blank'})}>{t(M['cookbook.onboarding.start_blank'])}</Button>{/if}
    {:else}
      <h1 bind:this={heading} tabindex="-1">{t(M['cookbook.onboarding.proposal_title'])}</h1>
      <h2>{proposal.title}</h2>
      {#if proposal.uploadId && data.filename}<p>{t(M['cookbook.workbook.sample_file'], {name: data.filename})}</p>{/if}
      {#if proposal.recipes.length}
        <fieldset>
          <legend>{t(M['cookbook.onboarding.app_contents'])}</legend>
          {#each proposal.recipes as recipe (recipe.id)}
            <Checkbox label={recipe.label} checked={recipeIds.includes(recipe.id)} disabled={busy || pending} onchange={(event) => toggle(recipe.id, event.currentTarget.checked)} interaction={false} />
            <p class="reason">{recipe.reason}</p>
          {/each}
        </fieldset>
      {:else}<p>{t(M['cookbook.onboarding.empty_proposal'])}</p>{/if}
      {#if proposal.evidence.length}
        <section>
          <h2>{t(M['cookbook.onboarding.workbook_evidence'])}</h2>
          <ul>
            {#each proposal.evidence as item (JSON.stringify([item.recipeId,item.sheet,item.headerRow]))}
              <li><strong>{t(M['cookbook.workbook.region'], {sheet: item.sheet, row: item.headerRow})}</strong> · {item.headers.join(' · ')}<p>{item.reason}</p></li>
            {/each}
          </ul>
        </section>
      {/if}
      {#if proposal.uncertainties.length}
        <section>
          <h2>{t(M['cookbook.onboarding.uncertain'])}</h2>
          <ul>{#each proposal.uncertainties as uncertainty}<li>{uncertainty}</li>{/each}</ul>
        </section>
      {/if}
      {#if hints.length}
        <section>
          <h2>{t(M['cookbook.onboarding.mapping_title'])}</h2>
          <p>{t(M['cookbook.onboarding.mapping_help'])}</p>
          {#each hints as hint, index}
            <fieldset>
              <legend>{t(M['cookbook.workbook.region'], {sheet: hint.sheet, row: hint.headerRow})}</legend>
              <p>{hint.role === 'stock' ? t(M['cookbook.workbook.opening']) : hint.role === 'sales' ? t(M['cookbook.workbook.sales']) : t(M['cookbook.onboarding.advisory_only'])}</p>
              {#each hint.missing.filter((field) => field.includes(' ')) as unresolved}<p>{unresolved}</p>{/each}
              <div class="mapping">
                {#each [...new Set([...Object.keys(hint.fields), ...hint.missing])].filter((field) => !field.includes(' ')).sort() as field (field)}
                  <FormGroup label={fieldLabel(field)}>
                    <Select value={String(hint.fields[field] ?? '')} interaction={false} disabled={pending || busy} onchange={(event) => mapField(index, field, event.currentTarget.value)}>
                      <option value="">{t(M['cookbook.onboarding.skip_field'])}</option>
                      {#each hint.availableColumns as column (column.column)}
                        <option value={String(column.column)}>{t(M['cookbook.workbook.column'], {column: column.column})} · {column.header}</option>
                      {/each}
                    </Select>
                  </FormGroup>
                {/each}
              </div>
            </fieldset>
          {/each}
        </section>
      {/if}
      <p>{t(M['cookbook.onboarding.approval_help'])}</p>
      {#if progress?.preview && !dirty}
        <section>
          <h2 bind:this={reviewHeading} tabindex="-1">{t(M['cookbook.onboarding.review_title'])}</h2>
          <h3>{t(M['cookbook.onboarding.app_after'])}</h3>
          <p>{progress.preview.after.join(' · ') || t(M['cookbook.onboarding.empty_proposal'])}</p>
          {#if progress.rerunning}<h3>{t(M['cookbook.onboarding.app_before'])}</h3><p>{progress.preview.before.join(' · ')}</p>{/if}
          {#if !progress.approvalId}<Button disabled={busy || unavailable} onclick={() => run({action: 'apply'})}>{t(M['cookbook.onboarding.approve_app'])}</Button>{/if}
        </section>
      {:else if !pending}
        <Button disabled={busy || unavailable} onclick={() => run(undefined, true)}>{t(M['cookbook.onboarding.review_proposal'])}</Button>
      {/if}
      {#if progress?.approval}
        {#key progress.approval.id}<AssistantApprovalCard approval={progress.approval} transport={approvalTransport} ondecided={() => run()} />{/key}
        {#if ['denied','failed','expired'].includes(progress.approval.status)}<Button variant="secondary" disabled={busy || unavailable} onclick={() => run(undefined, true)}>{t(M['cookbook.workbook.retry'])}</Button>{/if}
      {/if}
      {#if !pending && data.workbookAvailable}
        <form method="POST" enctype="multipart/form-data" action="/workbook?/inspect" class="upload" onsubmit={(event) => { if (busy) event.preventDefault(); else busy = true; }}>
          <FormGroup label={t(M['cookbook.workbook.upload_another'])}>
            <Input type="file" name="workbook" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required interaction={false} />
          </FormGroup>
          <Button type="submit" variant="secondary" disabled={busy}>{t(M['cookbook.onboarding.inspect'])}</Button>
        </form>
      {/if}
    {/if}
    {#if progress?.rerunning && !pending}<Button variant="ghost" disabled={busy} onclick={() => run({action: 'cancel'})}>{t(M['cookbook.onboarding.cancel'])}</Button>{/if}
    {#if failed}
      <p role="alert" tabindex="-1" bind:this={notice}>{t(M['cookbook.onboarding.error'])}</p>
      <Button variant="secondary" disabled={busy} onclick={() => run()}>{t(M['cookbook.onboarding.reload'])}</Button>
    {/if}
  </Card>
</main>
{/if}

<style>
  .setup { width: min(100%, 58rem); margin-inline: auto; padding: var(--smrt-spacing-4); box-sizing: border-box; }
  .upload, fieldset { display: grid; gap: var(--smrt-spacing-3); align-items: start; justify-items: start; margin-block: var(--smrt-spacing-4); }
  fieldset { min-inline-size: 0; border: var(--smrt-border-width, 1px) solid var(--smrt-color-outline); padding: var(--smrt-spacing-3); }
  legend { font-weight: 600; }
  section { margin-block: var(--smrt-spacing-5); }
  .reason { margin-block: 0 var(--smrt-spacing-2); }
  .mapping { inline-size: 100%; display: grid; gap: var(--smrt-spacing-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); }
  [role='alert'] { color: var(--smrt-color-error); }
</style>
