<script lang="ts">
import { Checkbox } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount, tick } from 'svelte';
import { M } from '../../i18n/strings.connect-ai.js';
import type {
  ConnectAiManagedModelAction,
  ConnectAiManagedModelClient,
  ConnectAiManagedModelState,
} from './types.js';

let {
  client,
  onUsed,
  pollMs,
}: {
  client: ConnectAiManagedModelClient;
  onUsed: () => Promise<void>;
  pollMs: number;
} = $props();
const id = $props.id();
const i18n = useI18n();
const { t } = i18n;
let open = $state(false);
let busy = $state(false);
let view = $state<ConnectAiManagedModelState>();
let error = $state<'read' | 'action'>();
let acceptedOffer = $state<string>();
let heading = $state<HTMLHeadingElement>();
let refreshing: Promise<void> | undefined;
const active = new AbortController();

const candidate = $derived(view?.availability);
const readiness = $derived(candidate?.readiness.state);
const progress = $derived(candidate?.readiness.progress);
const reportedProgress = $derived(
  progress &&
    progress.expectedBytes === candidate?.model.expectedBytes &&
    Number.isSafeInteger(progress.bytesWritten) &&
    progress.bytesWritten >= 0 &&
    progress.expectedBytes > 0 &&
    progress.bytesWritten <= progress.expectedBytes
    ? progress
    : undefined,
);
const canAct = $derived(
  !!candidate && !!view?.offer && !view.blockedReason && error !== 'read',
);
const licenseHref = $derived.by(() => {
  try {
    const url = new URL(candidate?.model.license.notice ?? '');
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
});

function size(bytes: number) {
  const [scale, unit] =
    bytes >= 1e9
      ? ([1e9, 'gigabyte'] as const)
      : bytes >= 1e6
        ? ([1e6, 'megabyte'] as const)
        : ([1, 'byte'] as const);
  return new Intl.NumberFormat(i18n.locale, {
    style: 'unit',
    unit,
    maximumFractionDigits: 2,
  }).format(bytes / scale);
}

async function update(next: ConnectAiManagedModelState, moveFocus = false) {
  if (active.signal.aborted) return;
  if (next.offer !== view?.offer) acceptedOffer = undefined;
  const hadFocus =
    next.availability?.readiness.state !== readiness &&
    heading?.parentElement?.contains(document.activeElement);
  view = next;
  if (moveFocus || hadFocus) {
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

async function change(action: ConnectAiManagedModelAction['action']) {
  const offer = view?.offer;
  if (
    !candidate ||
    !canAct ||
    !offer ||
    busy ||
    (action === 'download' && acceptedOffer !== offer)
  )
    return;
  const binding = {
    targetId: candidate.target.id,
    revision: candidate.model.revision,
    offer,
  };
  const request: ConnectAiManagedModelAction =
    action === 'download'
      ? {
          ...binding,
          action,
          licenseId: candidate.model.license.id,
          acceptLicense: true,
        }
      : { ...binding, action };
  busy = true;
  error = undefined;
  try {
    await refreshing;
    if (view?.offer !== offer) throw new Error('Offer changed');
    const next = await client.change(request, active.signal);
    if (action === 'download') acceptedOffer = undefined;
    await update(next, true);
    if (action === 'use') {
      if (!next.selected || next.availability?.readiness.state !== 'ready')
        throw new Error('Selection was not confirmed');
      await onUsed();
    }
  } catch {
    if (!active.signal.aborted) error = 'action';
  } finally {
    busy = false;
    if (error === 'action') await refresh();
  }
}

onMount(() => {
  const timer = setInterval(
    () => {
      if (open && readiness === 'installing') void refresh();
    },
    Math.max(250, pollMs),
  );
  return () => {
    clearInterval(timer);
    active.abort();
  };
});
</script>

<details bind:open ontoggle={(event) => { if (event.currentTarget.open) void refresh(); }} class="managed-model">
  <summary>{t(M['ui.connect_ai.managed_title'])}</summary>
  <div class="managed-model__body">
    <h3 bind:this={heading} tabindex="-1">{t(M['ui.connect_ai.managed_heading'])}</h3>
    {#if error}
      <p role="alert">{t(M[error === 'read' ? 'ui.connect_ai.managed_read_failed' : 'ui.connect_ai.managed_action_failed'])}</p>
      {#if error === 'read'}
        <Button variant="secondary" disabled={busy} onclick={refresh}>{t(M['ui.connect_ai.retry'])}</Button>
      {/if}
    {/if}
    {#if !view && !error}
      <p role="status">{t(M['ui.connect_ai.managed_checking'])}</p>
    {:else if view?.blockedReason || (view && !candidate)}
      <p>{t(M[view.blockedReason === 'desktop-required' ? 'ui.connect_ai.managed_desktop_required' : view.blockedReason === 'qualification-required' ? 'ui.connect_ai.managed_qualification_required' : 'ui.connect_ai.managed_unavailable'])}</p>
      {#if view.planned}
        <p>{t(M['ui.connect_ai.managed_planned'], { model: view.planned.label, size: size(view.planned.expectedBytes) })}</p>
      {/if}
    {:else if candidate}
      <p><strong>{candidate.target.label}</strong> · {size(candidate.model.expectedBytes)}</p>
      <p>{t(M['ui.connect_ai.managed_privacy'])}</p>
      <p id="{id}-terms">
        {t(M['ui.connect_ai.managed_license'], { license: candidate.model.license.id })}
        {#if licenseHref}<a href={licenseHref} target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.managed_terms'])} {t(M['ui.connect_ai.new_tab'])}</a>
        {:else}{candidate.model.license.notice}{/if}
      </p>
      {#if readiness === 'installing'}
        <p role="status">{t(M['ui.connect_ai.managed_downloading'])}</p>
        <progress aria-label={t(M['ui.connect_ai.managed_progress'])} max={reportedProgress?.expectedBytes ?? 1} value={reportedProgress?.bytesWritten}></progress>
        {#if reportedProgress}
          <p>{t(M['ui.connect_ai.managed_bytes'], { downloaded: size(reportedProgress.bytesWritten), total: size(reportedProgress.expectedBytes) })}</p>
        {/if}
        {#if canAct}<Button variant="secondary" disabled={busy} onclick={() => change('cancel')}>{t(M['ui.connect_ai.managed_cancel'])}</Button>{/if}
      {:else if readiness === 'ready'}
        <p role="status">{t(M[view?.selected ? 'ui.connect_ai.managed_connected' : 'ui.connect_ai.managed_ready'])}</p>
        {#if !view?.selected && canAct}<Button disabled={busy} onclick={() => change('use')}>{t(M['ui.connect_ai.managed_use'])}</Button>{/if}
      {:else if readiness === 'license-required' || readiness === 'not-installed' || readiness === 'cancelled' || readiness === 'failed'}
        {#if readiness === 'cancelled'}<p role="status">{t(M['ui.connect_ai.managed_cancelled'])}</p>{/if}
        {#if readiness === 'failed'}<p role="alert">{t(M['ui.connect_ai.managed_failed'])}</p>{/if}
        {#if canAct}
          <Checkbox label={t(M['ui.connect_ai.managed_accept'])} aria-describedby="{id}-terms" interaction={false} checked={acceptedOffer === view?.offer} disabled={busy} onchange={(event) => { acceptedOffer = event.currentTarget.checked ? view?.offer : undefined; }} />
          <Button disabled={busy || acceptedOffer !== view?.offer} onclick={() => change('download')}>{t(M[readiness === 'cancelled' || readiness === 'failed' ? 'ui.connect_ai.managed_retry' : 'ui.connect_ai.managed_download'])}</Button>
        {:else}<p>{t(M['ui.connect_ai.managed_unavailable'])}</p>{/if}
      {:else}
        <p role="status">{t(M[readiness === 'insufficient-disk' ? 'ui.connect_ai.managed_disk' : 'ui.connect_ai.managed_unavailable'])}</p>
        <Button variant="secondary" disabled={busy} onclick={refresh}>{t(M['ui.connect_ai.retry'])}</Button>
      {/if}
    {/if}
  </div>
</details>

<style>
  .managed-model { margin-block-start: var(--smrt-spacing-3); }
  summary { cursor: pointer; color: var(--smrt-color-primary); }
  .managed-model__body { display: grid; justify-items: start; gap: var(--smrt-spacing-2); padding-block-start: var(--smrt-spacing-2); }
  h3, p { margin: 0; }
  progress { inline-size: min(100%, 18rem); }
  [role='alert'] { color: var(--smrt-color-error); }
</style>
