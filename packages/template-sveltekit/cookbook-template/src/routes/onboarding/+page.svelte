<script lang="ts">
import {
  AssistantApprovalCard,
  createAssistantHttpTransport,
} from '@happyvertical/smrt-chat/svelte';
import {
  ConnectAi,
  type ConnectAiState,
  connectAiNavigation,
  createConnectAiClient,
  engineReady,
} from '@happyvertical/smrt-svelte/connect-ai';
import {
  AppearancePicker,
  createOnboardingClient,
  FirstRunOnboarding,
  type OnboardingAction,
  type OnboardingAiDisclosure,
  type OnboardingAiOperation,
  type OnboardingProposal,
  type OnboardingState,
} from '@happyvertical/smrt-svelte/onboarding';
import { Stepper } from '@happyvertical/smrt-ui';
import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount, tick, untrack } from 'svelte';
import { deserialize } from '$app/forms';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import ApiKeyForm from '../../lib/components/ApiKeyForm.svelte';
import WorkbookDesigner from '../../lib/components/WorkbookDesigner.svelte';
import { M } from '../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
const client = createOnboardingClient({ endpoint: '/api/onboarding' });
const connectAi = createConnectAiClient({
  endpoint: '/api/connect-ai',
  localServers: untrack(() => data.workbookAvailable),
  managedLocalModel: true,
  builtInModel: true,
});
const appName = $derived(
  data.productName ?? t(M['template_sveltekit.onboarding.app_name']),
);
const approvalTransport = createAssistantHttpTransport({
  endpoint: '/api/assistant',
});
let progress = $state<OnboardingState | null>(untrack(() => data.onboarding));
let requestedUploadId = $state<string | null>(untrack(() => data.uploadId));
let recipeIds = $state<string[]>(
  untrack(
    () =>
      data.onboarding?.proposal?.recipes
        .filter((recipe) => recipe.selected)
        .map(({ id }) => id) ?? [],
  ),
);
let hints = $state<OnboardingProposal['mappingHints']>(
  untrack(() => structuredClone(data.onboarding?.proposal?.mappingHints ?? [])),
);
let dirty = $state(false);
let busy = $state(false);
let failed = $state(false);
let heading = $state<HTMLHeadingElement>();
let notice = $state<HTMLElement>();
let reviewHeading = $state<HTMLHeadingElement>();
let consentHeading = $state<HTMLHeadingElement>();
let aiReview = $state<{
  disclosure: OnboardingAiDisclosure;
  note?: string;
} | null>(null);
let aiFailed = $state(false);
let revisionNote = $state('');
const pending = $derived(
  !!progress?.approvalId &&
    (!progress.approval ||
      ['pending', 'approved', 'executing'].includes(progress.approval.status)),
);
const proposal = $derived(progress?.proposal);
/** Lists on the menu now that the reviewed app no longer has. */
const leaving = $derived.by(() => {
  if (!progress?.rerunning || !progress.preview) return [];
  const kept = [...progress.preview.after];
  return progress.preview.before.filter((name) => {
    const at = kept.indexOf(name);
    if (at >= 0) kept.splice(at, 1);
    return at < 0;
  });
});
const offWithRecords = $derived(
  progress?.rerunning
    ? (proposal?.recipes
        .filter(
          ({ id, holdsRecords }) => holdsRecords && !recipeIds.includes(id),
        )
        .map(({ label }) => label) ?? [])
    : [],
);
const unavailable = $derived(!!proposal?.uploadId && !proposal.sourceAvailable);
const hasUnreviewedUpload = $derived(
  !!requestedUploadId && requestedUploadId !== proposal?.uploadId,
);
const needsRestart = $derived(progress?.completed && !progress.rerunning);
const active = new AbortController();
const appearanceLabels = $derived({
  density: t(M['cookbook.wizard.density']),
  mode_label: t(M['cookbook.wizard.mode_label']),
  light: t(M['cookbook.wizard.light']),
  dark: t(M['cookbook.wizard.dark']),
  system: t(M['cookbook.wizard.system']),
  density_comfortable: t(M['cookbook.wizard.density_comfortable']),
  density_compact: t(M['cookbook.wizard.density_compact']),
  palette_blue: t(M['cookbook.wizard.palette_blue']),
  palette_violet: t(M['cookbook.wizard.palette_violet']),
  palette_teal: t(M['cookbook.wizard.palette_teal']),
  palette_green: t(M['cookbook.wizard.palette_green']),
  palette_orange: t(M['cookbook.wizard.palette_orange']),
  palette_rose: t(M['cookbook.wizard.palette_rose']),
  palette_charcoal_gold: t(M['cookbook.wizard.palette_charcoal_gold']),
  theme_label: t(M['cookbook.wizard.theme_label']),
  colour: t(M['cookbook.wizard.colour']),
  colour_default: t(M['cookbook.wizard.colour_default']),
  colour_fixed: t(M['cookbook.wizard.colour_fixed']),
  colour_default_help: t(M['cookbook.wizard.colour_default_help']),
});
const step = $derived(
  progress?.step === 'welcome' ? 1 : progress?.step === 'ai' ? 2 : 3,
);
// The open Connect AI screen is `?ai=` in the address; leaving step 2 clears it.
const ai = connectAiNavigation(() => page.url, goto);
let savingKey = $state(false);
let ready = $state(false);
/** The connected AI answers in the chat but has none of the app's tools. */
let answersOnly = $state(false);
let connectionSeen: string | null | undefined;
let startView = $state<'options' | 'import'>(
  untrack(() => (data.uploadId ? 'import' : 'options')),
);
let dragging = $state(false);
let reading = $state(false);
let readingSlowly = $state(false);
let resend = $state<() => void>();
$effect(() => {
  if (!reading) return;
  const timer = setTimeout(() => (readingSlowly = true), 20_000);
  return () => clearTimeout(timer);
});
let fileInput = $state<HTMLInputElement>();
let uploadForm = $state<HTMLFormElement>();
let fileError = $state<'invalid' | 'size' | null>(null);
const wizardTitle = $derived(
  step === 1
    ? t(M['cookbook.wizard.look'])
    : step === 2
      ? t(M['cookbook.wizard.connect'])
      : t(
          M[
            startView === 'import'
              ? 'cookbook.wizard.import'
              : 'cookbook.wizard.start_title'
          ],
        ),
);

function reportConnection(info: ConnectAiState, configured: boolean) {
  ready = configured;
  answersOnly = info.managedModelActive === true;
  const key = configured ? info.engine : null;
  if (
    connectionSeen !== undefined &&
    key &&
    key !== connectionSeen &&
    step === 2 &&
    !busy
  )
    void run({ action: 'continue' });
  connectionSeen = key;
}
async function keyReady() {
  ready = true;
  answersOnly = false;
  await run({ action: 'continue' });
}
let sending: AbortController | undefined;
/**
 * The page sends the workbook itself: a browser's own form submission can be
 * dropped without a word, and then the page waits for ever.
 */
async function onUpload(event: SubmitEvent) {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  if (busy) return;
  const input = form.querySelector<HTMLInputElement>('input[type=file]');
  const file = input?.files?.[0];
  const refuse = (reason: 'invalid' | 'size') => {
    fileError = reason;
    if (input) input.value = '';
  };
  if (!file?.name.toLowerCase().endsWith('.xlsx') || !file.size)
    return refuse('invalid');
  if (file.size > data.maxWorkbookBytes) return refuse('size');
  await sendWorkbook(form.action, file, refuse);
}
async function sendWorkbook(
  action: string,
  file: File,
  refuse: (reason: 'invalid' | 'size') => void,
) {
  fileError = null;
  failed = false;
  busy = true;
  reading = true;
  readingSlowly = false;
  resend = () => {
    sending?.abort();
    void sendWorkbook(action, file, refuse);
  };
  const attempt = new AbortController();
  sending = attempt;
  try {
    const body = new FormData();
    body.set('workbook', file);
    const response = await fetch(action, {
      method: 'POST',
      body,
      headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
      signal: attempt.signal,
    });
    const result = deserialize(await response.text());
    // A whole page load, so the review starts from what the app saved.
    if (result.type === 'redirect') {
      location.assign(result.location);
      return;
    }
    if (result.type === 'failure' && result.data?.invalidFile)
      refuse('invalid');
    else if (result.type === 'failure' && result.data?.tooLarge) refuse('size');
    else failed = true;
  } catch {
    if (attempt.signal.aborted) return;
    failed = true;
  }
  busy = false;
  reading = false;
}
function drop(event: DragEvent) {
  event.preventDefault();
  dragging = false;
  if (busy || !fileInput || !event.dataTransfer?.files.length) return;
  fileInput.files = event.dataTransfer.files;
  uploadForm?.requestSubmit();
}
async function navigateStep(id: string) {
  if (busy) return;
  if (Number(id) === step - 1) {
    startView = 'options';
    connectionSeen = undefined;
    await run({ action: 'back' });
  }
}

/** Whether creating this app leads on to importing the workbook's rows. */
function importsRows(from: OnboardingProposal | null | undefined): boolean {
  return (
    !!from?.uploadId &&
    recipeIds.includes('commerce.market-stock') &&
    from.mappingHints.some(
      (hint) => hint.role !== 'advisory' && recipeIds.includes(hint.recipeId),
    )
  );
}
async function accept(next: OnboardingState, cancelled = false) {
  requestedUploadId = next.proposal
    ? next.proposal.uploadId
    : progress?.proposal
      ? null
      : requestedUploadId;
  progress = next;
  if (next.step !== 'ai') ai.screen = 'choices';
  recipeIds =
    next.proposal?.recipes
      .filter(({ selected }) => selected)
      .map(({ id }) => id) ?? [];
  hints = structuredClone(next.proposal?.mappingHints ?? []);
  dirty = false;
  if (next.completed && !next.rerunning) {
    // Cancelling puts the earlier setup back; it does not start its next step.
    const href = cancelled
      ? '/'
      : next.proposal?.uploadId && importsRows(next.proposal)
        ? '/workbook?' + new URLSearchParams({ upload: next.proposal.uploadId })
        : next.proposal?.uploadId === null && ready && !answersOnly
          ? '/?assistant=1'
          : '/';
    await goto(
      data.returnToWorkbook?.includes('proposal=')
        ? data.returnToWorkbook
        : href,
      { invalidateAll: true },
    );
    return;
  }
  await tick();
  (next.preview ? reviewHeading : heading)?.focus();
}

async function run(action?: OnboardingAction, preview = false) {
  if (busy || !progress) return;
  busy = true;
  failed = false;
  aiReview = null;
  aiFailed = false;
  if (
    action &&
    ['back', 'blank', 'propose', 'restart', 'cancel'].includes(action.action)
  )
    revisionNote = '';
  try {
    let next = progress;
    if (preview && dirty) {
      const mappingHints = $state
        .snapshot(hints)
        .map(({ sheet, headerRow, role, recipeId, fields }) => ({
          sheet,
          headerRow,
          role,
          recipeId,
          fields,
        }));
      next = await client.change(
        { action: 'edit', recipeIds: [...recipeIds], mappingHints },
        next.revision,
        active.signal,
      );
    }
    if (preview && next.proposal)
      action = { action: 'preview', id: next.proposal.id };
    await accept(
      action
        ? await client.change(action, next.revision, active.signal)
        : await client.state(active.signal),
      action?.action === 'cancel',
    );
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

async function prepareAi(operation: OnboardingAiOperation, note?: string) {
  if (busy || !progress || dirty || aiReview) return;
  busy = true;
  aiFailed = false;
  try {
    const next = await client.change(
      { action: 'prepare_ai', operation, note },
      progress.revision,
      active.signal,
    );
    if (!next.aiDisclosure) throw new Error('Missing request disclosure');
    aiReview = { disclosure: next.aiDisclosure, note };
    await tick();
    consentHeading?.focus();
  } catch {
    if (!active.signal.aborted) aiFailed = true;
  } finally {
    busy = false;
  }
}

async function decideAi(approve: boolean) {
  if (busy || !progress || !aiReview) return;
  const {
    disclosure: { consentId, operation },
    note,
  } = aiReview;
  busy = true;
  aiFailed = false;
  try {
    const next = await client.change(
      approve
        ? { action: 'confirm_ai', consentId, operation, note }
        : { action: 'cancel_ai', consentId },
      progress.revision,
      active.signal,
    );
    if (approve) {
      revisionNote = '';
      await accept(next);
    }
  } catch {
    if (!active.signal.aborted) aiFailed = true;
  } finally {
    busy = false;
    aiReview = null;
    await tick();
    heading?.focus();
  }
}

function toggle(id: string, checked: boolean) {
  recipeIds = checked
    ? [...recipeIds.filter((value) => value !== id), id]
    : recipeIds.filter((value) => value !== id);
  dirty = true;
}
function mapField(index: number, field: string, value: string) {
  const hint = hints[index];
  if (value) hint.fields[field] = Number(value);
  else delete hint.fields[field];
  hint.missing = value
    ? hint.missing.filter((entry) => entry !== field)
    : [...new Set([...hint.missing, field])];
  dirty = true;
}
onMount(() => {
  heading?.focus();
  if (data.workbookAvailable)
    void connectAi
      .state(active.signal)
      .then((state) => {
        ready = engineReady(state);
        answersOnly = state.managedModelActive === true;
      })
      .catch(() => {});
  return () => active.abort();
});
</script>

{#snippet uploadStatus()}
    {#if reading}<p role="status" class="reading">{t(M[readingSlowly ? 'cookbook.wizard.reading_slowly' : 'cookbook.wizard.reading'])}</p>{/if}
    {#if reading && readingSlowly}<Button variant="secondary" onclick={() => resend?.()}>{t(M['cookbook.wizard.reading_retry'])}</Button>{/if}
    {#if fileError}<p role="alert">{t(M[fileError === 'size' ? 'cookbook.workbook.file_limit' : 'cookbook.wizard.invalid_file'], { size: data.maxWorkbookBytes / (1024 * 1024) })}</p>{/if}
{/snippet}

<svelte:head><title>{t(M['cookbook.onboarding.title'])} {data.productName ?? t(M['template_sveltekit.onboarding.app_name'])}</title></svelte:head>

{#snippet keyForm()}
  {#if data.inference}<ApiKeyForm inference={data.inference} client={connectAi} bind:busy={savingKey} onready={keyReady} />{/if}
{/snippet}

{#if !data.workbookAvailable}
  {#if data.onboarding}
    <FirstRunOnboarding {client} {connectAi} {approvalTransport} initialState={data.onboarding} {appName} description={t(M['cookbook.onboarding.description'])} apiKeyHref="/settings/inference?returnTo=onboarding" oncomplete={() => goto('/', { invalidateAll: true })} />
  {/if}
{:else}
{#if !needsRestart && (!proposal || hasUnreviewedUpload || (unavailable && !pending))}
<main class="welcome" aria-busy={busy}>
  <header class="welcome-head">
    <Stepper label={t(M['cookbook.wizard.steps'])} current={String(step)} skippedLabel={t(M['cookbook.wizard.skipped'])} steps={[
      { id: '1', label: t(M['cookbook.wizard.look']), disabled: busy || step !== 2 },
      { id: '2', label: t(M['cookbook.wizard.connect']), disabled: busy || step !== 3, skipped: step > 2 && !ready },
      { id: '3', label: t(M['cookbook.wizard.start']), disabled: true },
    ]} onselect={navigateStep} />
    <h1 bind:this={heading} tabindex="-1">{wizardTitle}</h1>
  </header>
  {#if step === 1}
    <Card padding="md"><p>{t(M['cookbook.wizard.look_intro'])}</p><AppearancePicker labels={appearanceLabels} accent={data.accent} /></Card>
  {:else if step === 2}
    <Card padding="md">
      {#if ai.screen === 'choices'}<p>{t(M['cookbook.wizard.connect_intro'])}</p>{/if}
      <ConnectAi client={connectAi} variant="onboarding" presentation="compact" apiKeyHref="/settings/inference?returnTo=onboarding" apiKeyForm={data.inference ? keyForm : undefined} bind:screen={ai.screen} onchange={reportConnection} />
    </Card>
  {:else if startView === 'import' || hasUnreviewedUpload}
    {#if data.expired || unavailable}<p role="alert">{t(M['cookbook.workbook.expired'])}</p>{/if}
    {#if hasUnreviewedUpload && requestedUploadId}
      <p>{t(M['cookbook.workbook.sample_file'], {name: data.filename ?? ''})}</p>
      <Button disabled={busy || pending} onclick={() => run({action: 'propose', uploadId: requestedUploadId!})}>{t(M['cookbook.onboarding.review_proposal'])}</Button>
    {/if}
    {#if !pending}
      <form bind:this={uploadForm} method="POST" enctype="multipart/form-data" action="/workbook?/inspect" class="drop" class:dragging aria-label={t(M['cookbook.wizard.drop_label'])} ondragover={(event) => { event.preventDefault(); dragging = !busy; }} ondragleave={() => (dragging = false)} ondrop={drop} onsubmit={onUpload}>
        <p>{t(M[dragging ? 'cookbook.wizard.drop_over' : 'cookbook.wizard.drop'])}</p>
        <Button loading={busy} onclick={() => fileInput?.click()}>{t(M['cookbook.wizard.file'])}</Button>
        <input bind:this={fileInput} class="file-input" type="file" name="workbook" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" tabindex="-1" aria-hidden="true" onchange={() => uploadForm?.requestSubmit()} />
        {@render uploadStatus()}
      </form>
    {/if}
  {:else}
    <section class="options" aria-label={t(M['cookbook.wizard.start'])}>
      <button type="button" class="option" disabled={busy} onclick={() => (startView = 'import')}><strong>{t(M['cookbook.wizard.import'])}</strong><span>{t(M['cookbook.wizard.import_line'])}</span></button>
      <button type="button" class="option" disabled={busy} onclick={() => run({action: 'blank'})}><strong>{ready && !answersOnly ? t(M['cookbook.wizard.blank']) : t(M['cookbook.onboarding.start_blank'])}</strong><span>{t(M[!ready ? 'cookbook.onboarding.empty_proposal' : answersOnly ? 'cookbook.wizard.blank_answers_only_line' : 'cookbook.wizard.blank_line'])}</span></button>
    </section>
  {/if}
  <footer class="wizard-footer">
    {#if step > 1 && !(step === 2 && ai.screen !== 'choices')}<Button variant="secondary" class="wizard-back" disabled={busy} onclick={() => { if (step === 3 && (startView === 'import' || hasUnreviewedUpload)) { startView = 'options'; requestedUploadId = null; } else void navigateStep(String(step - 1)); }}>← {t('ui.onboarding.back')}</Button>{/if}
    {#if step === 1}<Button disabled={busy} onclick={() => run({action:'welcome'})}>{t('ui.onboarding.continue')} →</Button>
    {:else if step === 2 && ready}<Button disabled={busy || savingKey} onclick={() => run({action:'continue'})}>{t('ui.onboarding.continue')} →</Button>
    {:else if step === 2}<Button variant="secondary" disabled={busy || savingKey} onclick={() => run({action:'skip'})}>{t('ui.onboarding.skip')}</Button>{/if}
  </footer>
  {#if progress?.rerunning && !pending}<Button variant="ghost" disabled={busy} onclick={() => run({action: 'cancel'})}>{t(M['cookbook.onboarding.cancel'])}</Button>{/if}
  {#if failed}<p role="alert" tabindex="-1" bind:this={notice}>{t(M['cookbook.onboarding.error'])}</p><Button variant="secondary" disabled={busy} onclick={() => run()}>{t(M['cookbook.onboarding.reload'])}</Button>{/if}
</main>
{:else}
<main class="setup" aria-busy={busy}>
  <Card padding="lg">
    {#if needsRestart}
      <h1 bind:this={heading} tabindex="-1">{t(M['cookbook.onboarding.restart_title'])}</h1>
      <p>{t(M['cookbook.onboarding.restart_help'])}</p>
      <Button disabled={busy} onclick={() => run({action: 'restart'})}>{t(M['cookbook.onboarding.restart_title'])}</Button>
      <Button href="/settings" variant="ghost">{t(M['cookbook.onboarding.back_settings'])}</Button>
    {:else}
      <h1 bind:this={heading} tabindex="-1">{t(M['cookbook.onboarding.proposal_title'])}</h1>
      {#if aiReview}
        {@const { disclosure, note } = aiReview}
        <section class="ai-review" aria-labelledby="ai-review-heading">
          <h2 id="ai-review-heading" bind:this={consentHeading} tabindex="-1">{t(M['cookbook.designer.ai_review'])}</h2>
          <p>{t(M[disclosure.destination.offDevice ? 'cookbook.designer.ai_remote' : 'cookbook.designer.ai_local'], disclosure.destination)}</p>
          <p>{t(M['cookbook.designer.ai_included'])}</p>
          <p>{t(M['cookbook.designer.ai_excluded'])}</p>
          {#if note}<p><strong>{t(M['cookbook.designer.revise_note'])}</strong> {note}</p>{/if}
          <details>
            <summary>{t(M['cookbook.designer.ai_details'])}</summary>
            {#each disclosure.messages as message (message.role)}
              <pre>{message.role === 'user' ? JSON.stringify(JSON.parse(message.content), null, 2) : message.content}</pre>
            {/each}
          </details>
          <Button disabled={busy} onclick={() => decideAi(true)}>{t(M[disclosure.destination.offDevice ? 'cookbook.designer.ai_send' : 'cookbook.designer.ai_run_local'])}</Button>
          <Button variant="secondary" disabled={busy} onclick={() => decideAi(false)}>{t(M['cookbook.designer.ai_cancel'])}</Button>
        </section>
      {:else}
      {#snippet decision()}
      {#if dirty && progress?.revisionAvailable}<p>{t(M['cookbook.designer.ai_save_edits'])}</p>{/if}
      {#if aiFailed}<p role="alert">{t(M['cookbook.designer.ai_failed'])}</p><Button href="/settings/inference" variant="ghost">{t(M['cookbook.designer.ai_settings'])}</Button>{/if}
      {#if progress?.revisionUnavailableReason}
        <p>{t(M[progress.revisionUnavailableReason === 'cli_unsupported' ? 'cookbook.designer.ai_cli_unsupported' : 'cookbook.designer.ai_unavailable'])}</p>
        <Button href="/settings/inference" variant="ghost">{t(M['cookbook.designer.ai_settings'])}</Button>
      {/if}
      <p>{t(M[importsRows(proposal) ? 'cookbook.onboarding.approval_help' : 'cookbook.onboarding.approval_help_no_rows'])}</p>
      {#if progress?.preview && !dirty}
        <section>
          <h2 bind:this={reviewHeading} tabindex="-1">{t(M['cookbook.onboarding.review_title'])}</h2>
          <h3>{t(M['cookbook.onboarding.app_after'])}</h3>
          <p>{progress.preview.after.join(' · ') || t(M['cookbook.onboarding.empty_app'])}</p>
          {#if leaving.length}
            <div role="alert">
              <h3>{t(M['cookbook.onboarding.leaving'])}</h3>
              <p>{leaving.join(' · ')}</p>
              <p>{t(M['cookbook.onboarding.leaving_help'])}</p>
              {#if offWithRecords.length}<p>{t(M['cookbook.onboarding.leaving_records'], { features: offWithRecords.join(', ') })}</p>{/if}
            </div>
          {/if}
          {#if progress.rerunning && progress.preview.before.length}<h3>{t(M['cookbook.onboarding.app_before'])}</h3><p>{progress.preview.before.join(' · ')}</p>{/if}
          {#if !progress.approvalId}<Button loading={busy} disabled={unavailable} onclick={() => run({action: 'apply'})}>{t(M['cookbook.onboarding.approve_app'])}</Button>{/if}
        </section>
      {:else if !pending}
        <Button loading={busy} disabled={unavailable} onclick={() => run(undefined, true)}>{t(M['cookbook.onboarding.review_proposal'])}</Button>
      {/if}
      {#if progress?.approval}
        {#key progress.approval.id}<AssistantApprovalCard approval={progress.approval} transport={approvalTransport} ondecided={() => run()} />{/key}
        {#if ['denied','failed','expired'].includes(progress.approval.status)}<Button variant="secondary" disabled={busy || unavailable} onclick={() => run(undefined, true)}>{t(M['cookbook.workbook.retry'])}</Button>{/if}
      {/if}
      {#if !pending}<Button variant="ghost" disabled={busy} onclick={() => run({action: 'back'})}>← {t('ui.onboarding.back')}</Button>{/if}
      {/snippet}
      {#if proposal}<WorkbookDesigner {proposal} {recipeIds} {hints} filename={data.filename} {pending} {busy} onToggle={toggle} onMapField={mapField} canRevise={progress?.revisionAvailable && !dirty} onRevise={(note) => prepareAi('revise', note)} onInterpret={proposal.uploadId ? () => prepareAi('interpret') : undefined} bind:revisionNote>{@render decision()}</WorkbookDesigner>{:else}{@render decision()}{/if}
      {#if !pending && data.workbookAvailable}
        <details class="another">
        <summary>{t(M[proposal && !proposal.uploadId ? 'cookbook.onboarding.import_instead' : 'cookbook.workbook.upload_another'])}</summary>
        <form method="POST" enctype="multipart/form-data" action="/workbook?/inspect" class="upload" onsubmit={onUpload}>
          <FormGroup label={t(M['cookbook.workbook.file'])}>
            <Input type="file" name="workbook" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required interaction={false} />
          </FormGroup>
          <Button type="submit" variant="secondary" disabled={busy}>{t(M['cookbook.onboarding.inspect'])}</Button>
          {@render uploadStatus()}
        </form>
        </details>
      {/if}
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
{/if}

<style>
  .another > summary { cursor: pointer; padding-block: var(--smrt-spacing-2); }
  .welcome { width: min(100%, 40rem); box-sizing: border-box; margin-inline: auto; padding: var(--smrt-spacing-6); }
  .welcome-head { display: grid; gap: var(--smrt-spacing-6); margin-block-end: var(--smrt-spacing-6); }
  .welcome-head h1 { margin: 0; }
  .welcome-head h1:focus { outline: none; }
  /* A non-interactive future or current marker is still readable status. */
  .welcome-head :global(.smrt-stepper__step:disabled) { opacity: 1; }
  .wizard-footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--smrt-spacing-2); margin-block-start: var(--smrt-spacing-4); }
  .wizard-footer :global(button) { font: inherit; padding-inline: var(--smrt-spacing-6); }
  .wizard-footer :global(button.smrt-button__secondary) { border-color: var(--smrt-color-outline); color: var(--smrt-color-on-surface); background: var(--smrt-color-surface-container-low); }
  .wizard-footer :global(.wizard-back) { margin-inline-end: auto; }
  .options { display: grid; gap: var(--smrt-spacing-3); }
  .option { display: grid; gap: var(--smrt-spacing-1); padding: var(--smrt-spacing-4); cursor: pointer; border: 1px solid var(--smrt-color-outline-variant); border-radius: var(--smrt-radius-md); background: var(--smrt-color-surface); color: var(--smrt-color-on-surface); text-align: start; font: inherit; }
  .option span { color: var(--smrt-color-on-surface-variant); }
  .option:hover:not(:disabled) { border-color: var(--smrt-color-primary); }
  .option:focus-visible { outline: medium solid var(--smrt-color-primary); outline-offset: 2px; }
  .drop { display: grid; justify-items: center; gap: var(--smrt-spacing-3); padding: var(--smrt-spacing-8); text-align: center; border: 2px dashed var(--smrt-color-outline-variant); border-radius: var(--smrt-radius-md); background: var(--smrt-color-surface); }
  .drop.dragging { border-color: var(--smrt-color-primary); background: var(--smrt-color-primary-container); color: var(--smrt-color-on-primary-container); }
  .drop p { margin: 0; overflow-wrap: anywhere; }
  .file-input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
  .setup { width: min(100%, 58rem); margin-inline: auto; padding: var(--smrt-spacing-4); box-sizing: border-box; }
  .upload { display: grid; gap: var(--smrt-spacing-3); align-items: start; justify-items: start; margin-block: var(--smrt-spacing-4); }
  /* Focus moves here for screen readers; it is not a control. */
  .setup :is(h1, h2):focus { outline: none; }
  .setup section { margin-block: var(--smrt-spacing-5); }
  .ai-review pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  [role='alert'] { color: var(--smrt-color-error); }
</style>
