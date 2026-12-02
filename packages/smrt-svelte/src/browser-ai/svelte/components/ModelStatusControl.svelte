<script lang="ts">
import { L } from '../../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

/**
 * Model status control
 *
 * Presents ONE inference backend's model lifecycle to a user: whether it is
 * loaded, a way to load or release it, and live download progress. Driven
 * entirely by the backend's own `status`/`progress`/`subscribe` surface, so it
 * works anywhere — a shell dock, a settings panel, or a workbench that has no
 * `<Provider>` ancestor. When a `<Provider ai>` IS configured, pass the local
 * backend built from the app-state-managed adapter and this control reflects
 * the same warm-cached model the rest of the app uses.
 *
 * An `unavailable` backend is a first-class state, not an error: a device
 * without WebGPU is expected to fall through to the route backend, and the
 * message says so rather than offering a Load button that cannot succeed.
 */
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  InferenceBackend,
  InferenceBackendStatus,
  InferenceProgress,
} from '@happyvertical/smrt-web/ai';
import { M } from '../../../i18n/strings.browser-ai.js';
import DownloadProgress from './DownloadProgress.svelte';

export interface Props {
  /** The backend whose model lifecycle this control presents. */
  backend: InferenceBackend;
  /** Human label for the model, e.g. "On-device model". */
  label?: string;
  /** Offer a release action once the model is ready. */
  allowUnload?: boolean;
  /** Extra class(es) for layout in a host. */
  class?: string;
  /** Called when a load or unload rejects (also rendered inline). */
  onerror?: (error: Error) => void;
}

let {
  backend,
  label,
  allowUnload = true,
  class: className = '',
  onerror,
}: Props = $props();

const STATUS_LABEL: Record<InferenceBackendStatus, string> = $derived({
  unavailable: t(
    L['ui.localized.model_status_control.not_available_on_this_device'],
  ),
  idle: t(L['ui.localized.model_status_control.not_loaded']),
  loading: t(L['ui.localized.model_status_control.loading']),
  ready: t(L['ui.localized.model_status_control.ready']),
  error: t(L['ui.localized.model_status_control.load_failed']),
});

let busy = $state(false);
let failure = $state.raw<Error | null>(null);
const localizedFailure = $derived.by(() => {
  if (!failure) return '';
  const key =
    Object.hasOwn(failure, 'messageKey') &&
    'messageKey' in failure &&
    typeof failure.messageKey === 'string'
      ? failure.messageKey
      : undefined;
  if (!key) return failure.message;
  const text = t(key);
  return text === key ? failure.message : text;
});

// `backend.status`/`backend.progress` are plain properties, so nothing tells
// this component when they change. `revision` is the subscription's pulse: the
// derived re-reads the LIVE backend properties each time it ticks, which keeps
// the initial render correct (no effect needed for it) and follows a `backend`
// prop swap, since reading the prop inside the derived is itself reactive.
let revision = $state(0);
const snapshot = $derived.by(() => {
  void revision;
  return { status: backend.status, progress: backend.progress };
});

$effect(() => {
  const current = backend;
  // No bump here: the derived reads `backend` itself, so a prop swap already
  // re-derives. Bumping from the effect body would read AND write `revision`,
  // which Svelte treats as an update loop.
  return current.subscribe?.(() => {
    revision += 1;
  });
});

async function run(
  action: (() => void | Promise<void>) | undefined,
): Promise<void> {
  if (!action) return;
  busy = true;
  failure = null;
  try {
    await action();
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    failure = err;
    onerror?.(err);
  } finally {
    busy = false;
  }
}
const localizedLabel = $derived(
  label ?? t(L['ui.localized.model_status_control.local_model']),
);
</script>

<div class="smrt-model-status-control__root {className}" data-status={snapshot.status} data-smrt-component="ModelStatusControl">
  <div class="smrt-model-status-control__header" data-smrt-part="header">
    <span class="smrt-model-status-control__label" data-smrt-part="label">{localizedLabel}</span>
    <span class="smrt-model-status-control__state" data-smrt-part="status" role="status">{STATUS_LABEL[snapshot.status]}</span>
  </div>

  {#if snapshot.status === 'unavailable'}
    <p class="smrt-model-status-control__hint" data-smrt-part="description">
      {t(M['ui.model_status.webgpu_unavailable'])}
    </p>
  {:else if snapshot.status === 'loading'}
    <DownloadProgress
      progress={snapshot.progress ?? null}
      label={t(L["ui.localized.model_status_control.downloading_model"])}
      showPercent
      showBytes
    />
  {/if}

  {#if failure}
    <p class="smrt-model-status-control__error" data-smrt-part="error" role="alert">{localizedFailure}</p>
  {/if}

  <div class="smrt-model-status-control__actions" data-smrt-part="actions">
    {#if (snapshot.status === 'idle' || snapshot.status === 'error') && backend.load}
      <Button onclick={() => run(() => backend.load?.())} disabled={busy}>
        {snapshot.status === 'error' ? t(L["ui.localized.model_status_control.retry"]) : t(L["ui.localized.model_status_control.load_model"])}
      </Button>
    {:else if snapshot.status === 'ready' && allowUnload && backend.unload}
      <Button
        variant="secondary"
        onclick={() => run(() => backend.unload?.())}
        disabled={busy}
      >
        {t(L["ui.localized.model_status_control.unload"])}
      </Button>
    {/if}
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-model-status-control__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-sm);
    padding: var(--smrt-spacing-md);
  }
  .smrt-model-status-control__header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-sm);
  }
  .smrt-model-status-control__hint,
  .smrt-model-status-control__error {
    margin: 0;
  }
  .smrt-model-status-control__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-sm);
  }
}

@layer smrt.theme {
  .smrt-model-status-control__root {
    background: var(--smrt-color-surface-container-low);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-model-status-control__label {
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-surface);
  }
  .smrt-model-status-control__state {
    font: var(--smrt-typography-body-small-font, 0.8125rem / 1.2 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-model-status-control__root[data-status='ready'] .smrt-model-status-control__state {
    color: var(--smrt-color-primary);
  }
  .smrt-model-status-control__root[data-status='error'] .smrt-model-status-control__state {
    color: var(--smrt-color-error);
  }
  .smrt-model-status-control__hint,
  .smrt-model-status-control__error {
    font: var(--smrt-typography-body-small-font, 0.8125rem / 1.2 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-model-status-control__error {
    color: var(--smrt-color-error);
  }
}

</style>
