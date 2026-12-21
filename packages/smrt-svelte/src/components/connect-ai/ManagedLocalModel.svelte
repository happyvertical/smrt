<!--
  ManagedLocalModel: the "Download a local model" choice card. Always visible
  (never behind a disclosure); its state is read on mount. Opening the card
  shows the model chooser in place: hardware suitability per model, the
  licence, download, progress, resume, cancel and an explicit Use action.
  Opening or downloading never switches the engine: only Use does.
-->
<script lang="ts">
import { Checkbox, Radio, RadioGroup } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount, tick } from 'svelte';
import { M } from '../../i18n/strings.connect-ai.js';
import ChoiceCard from './ChoiceCard.svelte';
import type {
  ConnectAiManagedModelAction,
  ConnectAiManagedModelClient,
  ConnectAiManagedModelState,
  ConnectAiManagedPack,
} from './types.js';

let {
  client,
  onUsed,
  pollMs,
  headingLevel = 3,
}: {
  client: ConnectAiManagedModelClient;
  onUsed: () => Promise<void>;
  pollMs: number;
  /** Heading level of the card title; the open panel's model heading is one deeper. */
  headingLevel?: 2 | 3 | 4 | 5;
} = $props();
const id = $props.id();
const i18n = useI18n();
const { t } = i18n;
let expanded = $state(false);
let busy = $state(false);
let view = $state<ConnectAiManagedModelState>();
let error = $state<'read' | 'action' | 'busy'>();
// Per model: the offer whose licence the owner accepted. A new offer clears it.
let accepted = $state<Record<string, string>>({});
let chosen = $state<string>();
let heading = $state<HTMLElement>();
let autoOpened = false;
let refreshing: Promise<void> | undefined;
const active = new AbortController();

/** Every pack, or the single top-level pack for a host without `availabilities`. */
function packsOf(state: ConnectAiManagedModelState | undefined) {
  if (!state) return [];
  if (state.availabilities?.length) return state.availabilities;
  if (!state.availability) return [];
  const top = state.blockedReason;
  return [
    {
      availability: state.availability,
      selected: state.selected,
      ...(state.offer ? { offer: state.offer } : {}),
      ...(top === 'qualification-required' || top === 'unavailable'
        ? { blockedReason: top }
        : {}),
    },
  ] satisfies ConnectAiManagedPack[];
}
const packs = $derived(packsOf(view));
const stateOf = (pack: ConnectAiManagedPack) =>
  pack.availability.readiness.state;
const targetOf = (pack: ConnectAiManagedPack) => pack.availability.target.id;
const downloading = $derived(
  packs.some((pack) => stateOf(pack) === 'installing'),
);
const facePack = $derived(
  packs.find((pack) => pack.selected) ??
    packs.find((pack) => !pack.blockedReason) ??
    packs[0],
);
const viewedId = $derived(
  packs.find((pack) => targetOf(pack) === chosen) && chosen !== undefined
    ? chosen
    : targetOf(
        packs.find((pack) => pack.selected) ??
          packs.find((pack) => stateOf(pack) === 'installing') ??
          packs.find((pack) => !pack.blockedReason) ??
          packs[0] ??
          ({ availability: { target: { id: '' } } } as ConnectAiManagedPack),
      ),
);
const viewed = $derived(packs.find((pack) => targetOf(pack) === viewedId));
const connected = $derived(
  packs.some((pack) => pack.selected && stateOf(pack) === 'ready'),
);
const qualificationOnly = $derived(
  packs.length > 0 &&
    packs.every((pack) => pack.blockedReason === 'qualification-required'),
);
// Why the whole card cannot be opened. Hardware limits stay openable so the
// per-model reasons can be read.
const closedReason = $derived.by(() => {
  if (!view) return undefined;
  if (view.blockedReason === 'desktop-required')
    return 'ui.connect_ai.managed_desktop_required' as const;
  if (packs.length === 0)
    return view.blockedReason === 'qualification-required'
      ? ('ui.connect_ai.managed_qualification_required' as const)
      : ('ui.connect_ai.managed_unavailable' as const);
  if (qualificationOnly)
    return 'ui.connect_ai.managed_qualification_required' as const;
  return undefined;
});
const noneFit = $derived(
  !closedReason &&
    packs.length > 0 &&
    packs.every((pack) => pack.blockedReason && !pack.selected),
);
/** Low free memory right now, as opposed to too little memory in total. */
const memoryBusy = (pack: ConnectAiManagedPack) =>
  pack.blockedReason === 'insufficient-memory' &&
  pack.availability.readiness.state === 'unavailable';
const FIT_REASONS: readonly (
  | ConnectAiManagedPack['blockedReason']
  | undefined
)[] = ['insufficient-memory', 'insufficient-disk', 'unsupported-platform'];
// The card face names the most actionable reason nothing can be used.
const noneReason = $derived.by(() => {
  if (!noneFit) return undefined;
  if (packs.some((pack) => pack.blockedReason === 'runtime-unavailable'))
    return 'ui.connect_ai.managed_reason_runtime' as const;
  if (packs.some(memoryBusy))
    return 'ui.connect_ai.managed_reason_memory_busy' as const;
  if (packs.some((pack) => pack.blockedReason === 'memory-unreadable'))
    return 'ui.connect_ai.managed_reason_memory_unreadable' as const;
  return packs.every((pack) => FIT_REASONS.includes(pack.blockedReason))
    ? ('ui.connect_ai.managed_none_fit' as const)
    : ('ui.connect_ai.managed_none_usable' as const);
});

function fixed(bytes: number, base: number) {
  const [scale, unit] =
    bytes >= base ** 3
      ? ([base ** 3, 'gigabyte'] as const)
      : bytes >= base ** 2
        ? ([base ** 2, 'megabyte'] as const)
        : ([1, 'byte'] as const);
  return new Intl.NumberFormat(i18n.locale, {
    style: 'unit',
    unit,
    maximumFractionDigits: 2,
  }).format(bytes / scale);
}
/** Download and disk sizes use decimal units; memory uses the binary ones computers report. */
const size = (bytes: number) => fixed(bytes, 1000);
const memorySize = (bytes: number) => fixed(bytes, 1024);
/** What the download fetches: the model plus a runtime it still needs. */
const totalBytes = (pack: ConnectAiManagedPack) =>
  pack.availability.model.expectedBytes +
  (pack.availability.runtime?.expectedBytes ?? 0);

/** The honest sentence for one model on this computer. */
function suitability(pack: ConnectAiManagedPack): string | undefined {
  switch (pack.blockedReason) {
    case 'insufficient-memory':
      if (memoryBusy(pack))
        return t(M['ui.connect_ai.managed_reason_memory_busy']);
      return pack.memory
        ? t(M['ui.connect_ai.managed_reason_memory'], {
            memory: memorySize(pack.memory.requiredBytes),
            total: memorySize(pack.memory.totalBytes),
          })
        : t(M['ui.connect_ai.managed_reason_unavailable']);
    case 'insufficient-disk':
      return pack.disk
        ? t(M['ui.connect_ai.managed_reason_disk'], {
            disk: size(pack.disk.requiredBytes),
            free: size(pack.disk.freeBytes),
          })
        : t(M['ui.connect_ai.managed_disk']);
    case 'unsupported-platform':
      return t(M['ui.connect_ai.managed_reason_platform']);
    case 'qualification-required':
      return t(M['ui.connect_ai.managed_qualification_required']);
    case 'runtime-unavailable':
      return t(M['ui.connect_ai.managed_reason_runtime']);
    case 'memory-unreadable':
      return t(M['ui.connect_ai.managed_reason_memory_unreadable']);
    case 'unavailable':
      return t(M['ui.connect_ai.managed_reason_unavailable']);
  }
  const fit = pack.fit;
  if (fit && fit.verdict !== 'too-large') {
    const line =
      fit.verdict === 'tight'
        ? t(M['ui.connect_ai.managed_fit_tight'], {
            memory: memorySize(fit.requiredBytes),
            total: memorySize(fit.totalMemoryBytes),
          })
        : t(M['ui.connect_ai.managed_fit_comfortable'], {
            memory: memorySize(fit.requiredBytes),
            total: memorySize(fit.totalMemoryBytes),
            disk: size(fit.requiredDiskBytes),
            free: size(fit.freeDiskBytes),
          });
    return fit.verified
      ? `${line} ${t(M['ui.connect_ai.managed_fit_verified'])}`
      : line;
  }
  return pack.memory && pack.disk
    ? t(M['ui.connect_ai.managed_fits'], {
        memory: memorySize(pack.memory.requiredBytes),
        total: memorySize(pack.memory.totalBytes),
        disk: size(pack.disk.requiredBytes),
        free: size(pack.disk.freeBytes),
      })
    : undefined;
}

function reported(pack: ConnectAiManagedPack) {
  const progress = pack.availability.readiness.progress;
  // The total includes a runtime fetched first, so it can exceed the model.
  return progress &&
    progress.expectedBytes >= pack.availability.model.expectedBytes &&
    Number.isSafeInteger(progress.bytesWritten) &&
    progress.bytesWritten >= 0 &&
    progress.expectedBytes > 0 &&
    progress.bytesWritten <= progress.expectedBytes
    ? progress
    : undefined;
}
function licenseHref(
  pack: ConnectAiManagedPack,
  notice = pack.availability.model.license.notice,
) {
  try {
    const url = new URL(notice);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
const canAct = (pack: ConnectAiManagedPack) =>
  !!pack.offer && !pack.blockedReason && error !== 'read';

async function update(next: ConnectAiManagedModelState, moveFocus = false) {
  if (active.signal.aborted) return;
  const before = viewed && stateOf(viewed);
  for (const pack of packsOf(next))
    if (accepted[targetOf(pack)] !== pack.offer)
      delete accepted[targetOf(pack)];
  const hadFocus = heading?.closest('li')?.contains(document.activeElement);
  view = next;
  const after = packsOf(next).find((pack) => targetOf(pack) === viewedId);
  if (
    !autoOpened &&
    packsOf(next).some((pack) => stateOf(pack) === 'installing')
  ) {
    autoOpened = true;
    expanded = true;
  }
  if (moveFocus || (hadFocus && after && stateOf(after) !== before)) {
    await tick();
    heading?.focus();
  }
}

async function refresh() {
  if (active.signal.aborted || busy) return;
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      await update(await client.state(active.signal));
      if (error === 'read') error = undefined;
    } catch {
      if (!active.signal.aborted && error !== 'action') error = 'read';
    }
  })();
  try {
    await refreshing;
  } finally {
    refreshing = undefined;
  }
}

async function change(
  pack: ConnectAiManagedPack,
  action: ConnectAiManagedModelAction['action'],
) {
  const offer = pack.offer;
  const target = targetOf(pack);
  if (
    !canAct(pack) ||
    !offer ||
    busy ||
    (action === 'download' && accepted[target] !== offer)
  )
    return;
  const binding = {
    targetId: target,
    revision: pack.availability.model.revision,
    offer,
  };
  const request: ConnectAiManagedModelAction =
    action === 'download'
      ? {
          ...binding,
          action,
          licenseId: pack.availability.model.license.id,
          acceptLicense: true,
        }
      : { ...binding, action };
  busy = true;
  error = undefined;
  try {
    await refreshing;
    if (
      packsOf(view).find((item) => targetOf(item) === target)?.offer !== offer
    )
      throw new Error('Offer changed');
    const next = await client.change(request, active.signal);
    if (action === 'download') delete accepted[target];
    await update(next, true);
    if (action === 'use') {
      const now = packsOf(next).find((item) => targetOf(item) === target);
      if (!now?.selected || stateOf(now) !== 'ready')
        throw new Error('Selection was not confirmed');
      await onUsed();
    }
  } catch (caught) {
    if (!active.signal.aborted)
      error =
        (caught as { code?: unknown })?.code === 'download_in_progress'
          ? 'busy'
          : 'action';
  } finally {
    busy = false;
    if (error === 'action' || error === 'busy') {
      const kept = error;
      await refresh();
      error = kept;
    }
  }
}

function toggle() {
  if (closedReason) return;
  expanded = !expanded;
}

onMount(() => {
  void refresh();
  const timer = setInterval(
    () => {
      if (downloading) void refresh();
    },
    Math.max(250, pollMs),
  );
  return () => {
    clearInterval(timer);
    active.abort();
  };
});
</script>

<ChoiceCard {headingLevel} title={t(M['ui.connect_ai.managed_title'])} titleId="{id}-title" {connected} unavailable={!!closedReason} wide panel={expanded && !closedReason && view ? panel : undefined}>
  {#snippet description()}
    {#if !view && !error}
      <p role="status">{t(M['ui.connect_ai.managed_checking'])}</p>
    {:else if closedReason}
      <p id="{id}-reason">{t(M[closedReason])}</p>
      {#if view?.planned}
        <p>{t(M['ui.connect_ai.managed_planned'], { model: view.planned.label, size: size(view.planned.expectedBytes) })}</p>
      {/if}
    {:else if facePack}
      <p><strong>{facePack.availability.target.label}</strong> · {size(totalBytes(facePack))}</p>
      {#if packs.length > 1}<p>{t(M['ui.connect_ai.managed_pack_count'], { count: packs.length })}</p>{/if}
      {#if noneReason}
        <p id="{id}-reason">{t(M[noneReason])}</p>
      {:else}
        <p>{t(M['ui.connect_ai.managed_stays_local'])}</p>
      {/if}
    {/if}
    {#if error === 'read' && !view}
      <p role="alert">{t(M['ui.connect_ai.managed_read_failed'])}</p>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if error === 'read' && !view}
      <Button variant="secondary" disabled={busy} onclick={refresh}>{t(M['ui.connect_ai.retry'])}</Button>
    {:else if view}
      <Button
        variant="secondary"
        aria-expanded={closedReason ? undefined : expanded}
        aria-controls={closedReason ? undefined : `${id}-panel`}
        aria-disabled={closedReason ? 'true' : undefined}
        aria-describedby={closedReason ? `${id}-reason` : undefined}
        onclick={toggle}
      >{t(M['ui.connect_ai.managed_open'])}</Button>
    {/if}
  {/snippet}
</ChoiceCard>

{#snippet panel()}
    {#if view}
      <div id="{id}-panel" class="smrt-managed-model__body">
        {#if error}
          <p role="alert">{t(M[error === 'read' ? 'ui.connect_ai.managed_read_failed' : error === 'busy' ? 'ui.connect_ai.managed_busy' : 'ui.connect_ai.managed_action_failed'])}</p>
          {#if error === 'read'}
            <Button variant="secondary" disabled={busy} onclick={refresh}>{t(M['ui.connect_ai.retry'])}</Button>
          {/if}
        {/if}
        <p>{t(M['ui.connect_ai.managed_privacy'])}</p>
        {#if packs.length > 1}
          <RadioGroup name="{id}-model" label={t(M['ui.connect_ai.managed_models'])} value={viewedId} onvaluechange={(value) => (chosen = value)} interaction={false}>
            {#each packs as pack (targetOf(pack))}
              <div class="smrt-managed-model__pack">
                <Radio value={targetOf(pack)} label="{pack.availability.target.label} · {size(totalBytes(pack))}" aria-describedby="{id}-fact-{targetOf(pack)}" />
                <p id="{id}-fact-{targetOf(pack)}" class="smrt-managed-model__fact">{suitability(pack) ?? ''}</p>
              </div>
            {/each}
          </RadioGroup>
        {:else if viewed}
          <p class="smrt-managed-model__fact">{suitability(viewed) ?? ''}</p>
        {/if}
        {#if viewed}
          {@const readiness = stateOf(viewed)}
          {@const target = targetOf(viewed)}
          {@const progress = reported(viewed)}
          {@const href = licenseHref(viewed)}
          {@const runtime = viewed.availability.runtime}
          {@const runtimeHref = runtime ? licenseHref(viewed, runtime.license.notice) : undefined}
          {@const interrupted = readiness === 'not-installed' && viewed.availability.readiness.reason === 'interrupted'}
          {@const elsewhere = packs.some((pack) => targetOf(pack) !== target && stateOf(pack) === 'installing')}
          <div class="smrt-managed-model__selected" data-target={target}>
            <svelte:element this={`h${headingLevel + 1}`} class="smrt-managed-model__heading" bind:this={heading} tabindex="-1">{viewed.availability.target.label}</svelte:element>
            {#if viewed.blockedReason && readiness !== 'installing' && readiness !== 'ready'}
              <p role="status">{suitability(viewed)}</p>
              {#if readiness === 'insufficient-disk' || memoryBusy(viewed) || viewed.blockedReason === 'memory-unreadable'}
                <Button variant="secondary" disabled={busy} onclick={refresh}>{t(M['ui.connect_ai.retry'])}</Button>
              {/if}
            {:else if readiness === 'installing'}
              {@const phase = viewed.availability.readiness.progress?.phase}
              {@const verifying = phase === 'verifying'}
              <p role="status">{t(M[phase === 'runtime' ? 'ui.connect_ai.managed_runtime_downloading' : verifying ? 'ui.connect_ai.managed_verifying' : 'ui.connect_ai.managed_downloading'])}</p>
              <progress aria-label={t(M[verifying ? 'ui.connect_ai.managed_verify_progress' : 'ui.connect_ai.managed_progress'])} max={progress?.expectedBytes ?? 1} value={progress?.bytesWritten}></progress>
              {#if progress}
                <p>{t(M['ui.connect_ai.managed_bytes'], { downloaded: size(progress.bytesWritten), total: size(progress.expectedBytes) })}</p>
              {/if}
              {#if canAct(viewed)}<Button variant="secondary" disabled={busy} onclick={() => change(viewed, 'cancel')}>{t(M['ui.connect_ai.managed_cancel'])}</Button>{/if}
            {:else if readiness === 'ready'}
              <p role="status">{t(M[viewed.selected ? 'ui.connect_ai.managed_connected' : 'ui.connect_ai.managed_ready'])}</p>
              {#if !viewed.selected && canAct(viewed)}<Button disabled={busy} onclick={() => change(viewed, 'use')}>{t(M['ui.connect_ai.managed_use'])}</Button>{/if}
            {:else if readiness === 'license-required' || readiness === 'not-installed' || readiness === 'cancelled' || readiness === 'failed'}
              {#if readiness === 'cancelled'}<p role="status">{t(M['ui.connect_ai.managed_cancelled'])}</p>{/if}
              {#if readiness === 'failed'}<p role="alert">{t(M['ui.connect_ai.managed_failed'])}</p>{/if}
              {#if interrupted}<p role="status">{t(M['ui.connect_ai.managed_interrupted'])}</p>{/if}
              {#if canAct(viewed)}
                <p id="{id}-terms-{target}">
                  {t(M['ui.connect_ai.managed_license'], { license: viewed.availability.model.license.id })}
                  {#if href}<a href={href} target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.managed_terms'])} {t(M['ui.connect_ai.new_tab'])}</a>
                  {:else}{viewed.availability.model.license.notice}{/if}
                </p>
                {#if runtime}
                  <p id="{id}-runtime-terms-{target}">
                    {t(M['ui.connect_ai.managed_runtime_license'], { runtime: runtime.label, size: size(runtime.expectedBytes), license: runtime.license.id })}
                    {#if runtimeHref}<a href={runtimeHref} target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.managed_runtime_terms'])} {t(M['ui.connect_ai.new_tab'])}</a>
                    {:else}{runtime.license.notice}{/if}
                  </p>
                {/if}
                <Checkbox label={t(M[runtime ? 'ui.connect_ai.managed_accept_both' : 'ui.connect_ai.managed_accept'])} aria-describedby={runtime ? `${id}-terms-${target} ${id}-runtime-terms-${target}` : `${id}-terms-${target}`} interaction={false} checked={accepted[target] === viewed.offer} disabled={busy} onchange={(event) => { if (event.currentTarget.checked && viewed.offer) accepted[target] = viewed.offer; else delete accepted[target]; }} />
                {#if elsewhere}<p role="status">{t(M['ui.connect_ai.managed_other_downloading'])}</p>{/if}
                <div>
                  <Button disabled={busy || elsewhere || accepted[target] !== viewed.offer} onclick={() => change(viewed, 'download')}>{t(M[interrupted ? 'ui.connect_ai.managed_resume' : readiness === 'cancelled' || readiness === 'failed' ? 'ui.connect_ai.managed_retry' : 'ui.connect_ai.managed_download'])}</Button>
                </div>
              {:else}<p>{t(M['ui.connect_ai.managed_unavailable'])}</p>{/if}
            {:else}
              <p role="status">{t(M[readiness === 'insufficient-disk' ? 'ui.connect_ai.managed_disk' : 'ui.connect_ai.managed_unavailable'])}</p>
              <Button variant="secondary" disabled={busy} onclick={refresh}>{t(M['ui.connect_ai.retry'])}</Button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
{/snippet}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-managed-model__body, .smrt-managed-model__selected {
    display: grid;
    justify-items: start;
    gap: var(--smrt-spacing-2);
  }
  .smrt-managed-model__body {
    gap: var(--smrt-spacing-3);
  }
  .smrt-managed-model__body p, .smrt-managed-model__selected p, .smrt-managed-model__heading {
    margin: 0;
  }
  .smrt-managed-model__pack {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-managed-model__fact {
    margin-inline-start: var(--smrt-spacing-6, 1.5rem);
  }
  progress {
    inline-size: min(100%, 18rem);
  }
}

@layer smrt.theme {
  .smrt-managed-model__fact {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  [role='alert'] {
    color: var(--smrt-color-error);
  }
}

</style>
