<script lang="ts">
import { Input, Select, Switch } from '@happyvertical/smrt-ui/forms';
import {
  formatLocalizedDate,
  formatLocalizedNumber,
  useI18n,
} from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { tick } from 'svelte';
import type {
  HelperClient,
  HelperOffering,
  HelperPreferences,
  HelperSnapshot,
} from '../../../helper-preferences.js';
import { feedbackText } from '../../feedback.js';
import { M } from '../../i18n.messages.js';
import type { HelperRendererHandle, HelperStyleRegistry } from './registry.js';

export interface Props {
  /** Locale override for formatting offering counts and dates; defaults to the active interface locale. */
  formatLocale?: string;
  /** Time zone for offering dates; defaults to the runtime’s local time zone when omitted. */
  timeZone?: string;
  /** Authenticated browser transport; only server snapshots become applied state. */
  client: HelperClient;
  /** Trusted style implementations available to this host. */
  registry: HelperStyleRegistry;
  /** Optional host-owned current snapshot. Absent snapshots load on mount. */
  snapshot?: HelperSnapshot;
  /**
   * Authenticated bridge for a selected offering's runtime payload. The
   * payload is deliberately never persisted by this panel or preferences.
   */
  loadPayload?: (offering: HelperOffering) => Promise<unknown>;
  /** Receives each successful server-returned snapshot. */
  onchanged?: (snapshot: HelperSnapshot) => void;
  /** Notifies the host after an authenticated custom setup creates an offering. */
  oncustomsaved?: (offering: HelperOffering) => void;
}
const i18n = useI18n();
const { t } = i18n;
const panelInstanceId = $props.id();
let {
  formatLocale,
  timeZone,
  client,
  registry,
  snapshot = $bindable(),
  loadPayload,
  onchanged,
  oncustomsaved,
}: Props = $props();
let loading = $state(!snapshot);
let saving = $state(false);
function offeringLabel(offering: HelperOffering): string {
  if (!offering.labelKey) return offering.label;
  const variables = { ...offering.labelVariables };
  if (typeof variables.count === 'number')
    variables.count = formatLocalizedNumber(variables.count, {
      locale: i18n.locale,
      formatLocale,
    });
  if (offering.labelDate)
    variables.date = formatLocalizedDate(offering.labelDate, {
      locale: i18n.locale,
      formatLocale,
      timeZone,
    });
  const translated = t(offering.labelKey, variables);
  return translated === offering.labelKey ? offering.label : translated;
}
let message = $state<string | null>(null);
let messageIsError = $state(false);
let draft = $state<HelperPreferences | null>(
  snapshot?.preferences
    ? { ...snapshot.preferences }
    : snapshot?.recoveryDraft
      ? { ...snapshot.recoveryDraft }
      : null,
);
// A server refresh after custom setup is reported through `onchanged`. Keep
// the intentionally staged local choice until a materially different server
// snapshot arrives, so a host echo cannot turn it into applied preferences.
let pendingDraft: HelperPreferences | null = null;
let pendingSnapshotFingerprint: string | null = null;
let setupStyleId = $state<string | null>(null);
let setupTarget = $state<HTMLElement>();
let previewTarget = $state<HTMLElement>();
let previewError = $state<string | null>(null);

$effect(() => {
  if (!snapshot) return;
  // `recoveryDraft` is a server-issued candidate only. Keeping it separate
  // from `preferences` prevents an unavailable helper from being rendered as
  // applied while still allowing permitted replacement fields to be saved.
  const staged =
    pendingSnapshotFingerprint === snapshotFingerprint(snapshot)
      ? pendingDraft
      : null;
  if (!staged) {
    pendingDraft = null;
    pendingSnapshotFingerprint = null;
  }
  draft =
    staged ??
    (snapshot.preferences
      ? { ...snapshot.preferences }
      : snapshot.recoveryDraft
        ? { ...snapshot.recoveryDraft }
        : null);
});
$effect(() => {
  if (snapshot) {
    loading = false;
    return;
  }
  let active = true;
  void client
    .load()
    .then((next) => {
      if (!active) return;
      snapshot = next;
      draft = next.preferences
        ? { ...next.preferences }
        : next.recoveryDraft
          ? { ...next.recoveryDraft }
          : null;
    })
    .catch((error: unknown) => {
      if (active)
        message =
          error instanceof Error ? error.message : M['chat.helper.load_failed'];
    })
    .finally(() => {
      if (active) loading = false;
    });
  return () => {
    active = false;
  };
});

const editable = (field: keyof Omit<HelperPreferences, 'version'>) =>
  !!snapshot?.permissions.editableFields.includes(field);
const canSave = $derived(
  !!draft && (snapshot?.permissions.editableFields.length ?? 0) > 0,
);
const savedPreferences = $derived(snapshot?.preferences ?? null);
const dirty = $derived(
  !!draft &&
    (!savedPreferences ||
      draft.offeringId !== savedPreferences.offeringId ||
      draft.name !== savedPreferences.name ||
      draft.voiceId !== savedPreferences.voiceId ||
      draft.placement !== savedPreferences.placement ||
      draft.heardSubtitles !== savedPreferences.heardSubtitles ||
      draft.spokenSubtitles !== savedPreferences.spokenSubtitles),
);
const availableOfferings = $derived(
  (snapshot?.offerings ?? []).filter((offering) =>
    registry.get(offering.styleId),
  ),
);
// A recovery draft may name an offering that no longer appears in the
// gallery. In that case retain a single keyboard entry point on the first
// editable offering instead of leaving every radio outside the tab order.
const galleryTabStopIndex = $derived(
  !editable('offeringId')
    ? -1
    : Math.max(
        0,
        availableOfferings.findIndex(
          (offering) => offering.id === draft?.offeringId,
        ),
      ),
);
const availableSetups = $derived(
  registry
    .list()
    .filter(
      (style) =>
        style.Setup && snapshot?.permissions.customStyleIds.includes(style.id),
    ),
);
const previewOffering = $derived(
  draft
    ? (availableOfferings.find(
        (offering) => offering.id === draft?.offeringId,
      ) ?? null)
    : (snapshot?.offering ?? null),
);

$effect(() => {
  const offering = previewOffering;
  const style = offering ? registry.get(offering.styleId) : undefined;
  const target = previewTarget;
  let disposed = false;
  let handle: HelperRendererHandle | null = null;
  previewError = null;
  if (!offering || !style || !target) return;
  void (async () => {
    try {
      const payload = loadPayload ? await loadPayload(offering) : null;
      const mounted = await style.mount({ target, offering, payload });
      if (disposed) mounted.destroy();
      else handle = mounted;
    } catch (error) {
      if (!disposed)
        previewError =
          error instanceof Error
            ? error.message
            : M['chat.helper.preview_failed'];
    }
  })();
  return () => {
    disposed = true;
    handle?.destroy();
    handle = null;
  };
});

function update<K extends keyof HelperPreferences>(
  key: K,
  value: HelperPreferences[K],
) {
  if (!draft) return;
  draft = { ...draft, [key]: value };
  if (!messageIsError) message = null;
}
function snapshotFingerprint(next: HelperSnapshot) {
  return JSON.stringify({
    preferences: next.preferences,
    offering: next.offering,
    offerings: next.offerings,
    voices: next.voices,
    permissions: next.permissions,
    selection: next.selection,
    source: next.source,
    recovery: next.recovery,
    recoveryDraft: next.recoveryDraft,
  });
}
function focusOffering(offeringId: string) {
  const index = availableOfferings.findIndex(
    (offering) => offering.id === offeringId,
  );
  void tick().then(() =>
    document.getElementById(`${panelInstanceId}-offering-${index}`)?.focus(),
  );
}
function closeSetup() {
  const styleId = setupStyleId;
  setupStyleId = null;
  if (styleId)
    void tick().then(() =>
      document.getElementById(`${panelInstanceId}-setup-${styleId}`)?.focus(),
    );
}
function openSetup(styleId: string) {
  setupStyleId = styleId;
  void tick().then(() =>
    setupTarget?.querySelector<HTMLElement>('button')?.focus(),
  );
}
function moveGallerySelection(event: KeyboardEvent) {
  if (!draft || !editable('offeringId')) return;
  const offerings = availableOfferings;
  if (!offerings.length) return;
  const current = Math.max(
    0,
    offerings.findIndex((offering) => offering.id === draft?.offeringId),
  );
  let index: number | null = null;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
    index = (current + 1) % offerings.length;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
    index = (current - 1 + offerings.length) % offerings.length;
  if (event.key === 'Home') index = 0;
  if (event.key === 'End') index = offerings.length - 1;
  if (index === null) return;
  event.preventDefault();
  update('offeringId', offerings[index].id);
  focusOffering(offerings[index].id);
}
async function save() {
  if (!draft || saving) return;
  saving = true;
  message = null;
  messageIsError = false;
  try {
    apply(await client.save(draft));
    message = M['chat.helper.saved'];
  } catch (error) {
    message =
      error instanceof Error ? error.message : M['chat.helper.save_failed'];
    messageIsError = true;
  } finally {
    saving = false;
  }
}
async function reset() {
  if (saving || !snapshot?.permissions.canReset) return;
  saving = true;
  message = null;
  messageIsError = false;
  try {
    apply(await client.reset());
    message = M['chat.helper.reset'];
  } catch (error) {
    message =
      error instanceof Error ? error.message : M['chat.helper.reset_failed'];
    messageIsError = true;
  } finally {
    saving = false;
  }
}
function apply(next: HelperSnapshot) {
  pendingDraft = null;
  pendingSnapshotFingerprint = null;
  snapshot = next;
  draft = next.preferences
    ? { ...next.preferences }
    : next.recoveryDraft
      ? { ...next.recoveryDraft }
      : null;
  onchanged?.(next);
}
async function customSaved(offering: HelperOffering) {
  oncustomsaved?.(offering);
  try {
    const priorDraft = draft;
    const next = await client.load();
    snapshot = next;
    const baseline = next.preferences ?? next.recoveryDraft ?? null;
    const savedOffering = next.offerings.find(
      (candidate) =>
        candidate.id === offering.id && !!registry.get(candidate.styleId),
    );
    if (
      baseline &&
      savedOffering &&
      next.permissions.editableFields.includes('offeringId')
    ) {
      const retained = { ...baseline };
      for (const field of next.permissions.editableFields) {
        if (priorDraft) retained[field] = priorDraft[field] as never;
      }
      pendingDraft = { ...retained, offeringId: savedOffering.id };
      pendingSnapshotFingerprint = snapshotFingerprint(next);
    } else {
      pendingDraft = null;
      pendingSnapshotFingerprint = null;
    }
    draft = pendingDraft ?? (baseline ? { ...baseline } : null);
    onchanged?.(next);
    setupStyleId = null;
    message = M['chat.helper.photo_saved_apply'];
    messageIsError = false;
    if (savedOffering) focusOffering(savedOffering.id);
  } catch (error) {
    message =
      error instanceof Error ? error.message : M['chat.helper.load_failed'];
    messageIsError = true;
  }
}
</script>

<section class="smrt-helper-control-panel__root" aria-busy={loading || saving} aria-labelledby="helper-panel-title" data-smrt-component="HelperControlPanel">
  <h2 id="helper-panel-title">{t(M['chat.helper.title'])}</h2>
  {#if message}<p class="smrt-helper-control-panel__message" data-smrt-part="message" role={messageIsError ? 'alert' : 'status'} aria-live={messageIsError ? 'assertive' : 'polite'}>{feedbackText(t(message), t)}</p>{/if}
  {#if snapshot?.recovery}<p class="smrt-helper-control-panel__message" data-smrt-part="message" role="status">{snapshot.recovery.message}</p>{/if}
  {#if loading}<p>{t(M['chat.helper.loading'])}</p>
  {:else if !snapshot}<p>{t(M['chat.helper.unavailable'])}</p>
  {:else}
    <fieldset disabled={saving}>
      <legend>{t(M['chat.helper.gallery'])}</legend>
      <div class="smrt-helper-control-panel__gallery" data-smrt-part="list" role="radiogroup" tabindex="-1" aria-label={t(M['chat.helper.gallery'])} onkeydown={moveGallerySelection}>
        {#each availableOfferings as offering, index (offering.id)}
          <Button id={`${panelInstanceId}-offering-${index}`} tabindex={galleryTabStopIndex === index ? 0 : -1} type="button" variant="secondary"  role="radio" aria-checked={draft?.offeringId === offering.id}
            disabled={!draft || !editable('offeringId')} onclick={() => update('offeringId', offering.id)}>{offeringLabel(offering)}</Button>
        {/each}
      </div>
      {#if previewOffering}
        <div class="smrt-helper-control-panel__preview" data-smrt-part="panel" aria-label={t(M['chat.helper.preview'])} bind:this={previewTarget}></div>
      {/if}
      {#if previewError}<p class="smrt-helper-control-panel__message" data-smrt-part="message" role="status">{feedbackText(t(previewError), t)}</p>{/if}
      {#if availableSetups.length}
        <div class="smrt-helper-control-panel__setup-actions" data-smrt-part="actions">
          {#each availableSetups as style (style.id)}
            <Button id={`${panelInstanceId}-setup-${style.id}`} type="button" variant="secondary" disabled={!editable('offeringId')} onclick={() => openSetup(style.id)}>{t(M['chat.helper.add_style'], { style: style.labelKey ? t(style.labelKey) : style.label })}</Button>
          {/each}
        </div>
      {/if}
      {#if setupStyleId && registry.get(setupStyleId)?.Setup}
        {@const Setup = registry.get(setupStyleId)?.Setup}
        <section bind:this={setupTarget} class="smrt-helper-control-panel__custom-setup" data-smrt-part="actions" aria-label={t(M['chat.helper.custom_setup'])}>
          <Button type="button" variant="secondary" onclick={closeSetup}>{t(M['chat.helper.back_to_settings'])}</Button>
          {#if Setup}<Setup onsaved={customSaved} oncancel={closeSetup} />{/if}
        </section>
      {/if}
      {#if draft}
        <label>{t(M['chat.helper.name'])}<Input value={draft.name} disabled={!editable('name')} oninput={(event) => update('name', event.currentTarget.value)} /></label>
        <label>{t(M['chat.helper.voice'])}<Select value={draft.voiceId} disabled={!editable('voiceId')} onchange={(event) => update('voiceId', event.currentTarget.value)}>{#each snapshot.voices as voice (voice.id)}<option value={voice.id}>{voice.label}</option>{/each}</Select></label>
        <label>{t(M['chat.helper.placement'])}<Select value={draft.placement} disabled={!editable('placement')} onchange={(event) => update('placement', event.currentTarget.value as HelperPreferences['placement'])}><option value="bottom-left">{t(M['chat.helper.bottom_left'])}</option><option value="bottom-right">{t(M['chat.helper.bottom_right'])}</option></Select></label>
        <Switch label={t(M['chat.helper.heard_subtitles'])} checked={draft.heardSubtitles} disabled={!editable('heardSubtitles')} onchange={(event) => update('heardSubtitles', event.currentTarget.checked)} />
        <Switch label={t(M['chat.helper.spoken_subtitles'])} checked={draft.spokenSubtitles} disabled={!editable('spokenSubtitles')} onchange={(event) => update('spokenSubtitles', event.currentTarget.checked)} />
      {:else}
        <p class="smrt-helper-control-panel__message" data-smrt-part="message">{t(M['chat.helper.unavailable'])}</p>
      {/if}
    </fieldset>
    {#if dirty}<p class="smrt-helper-control-panel__message" data-smrt-part="message" role="status">{t(M['chat.helper.unsaved_changes'])}</p>{/if}
    <div class="smrt-helper-control-panel__actions" data-smrt-part="actions">{#if canSave}<Button type="button" onclick={save} disabled={saving || !dirty}>{saving ? t(M['chat.helper.saving']) : t(M['chat.helper.save_changes'])}</Button>{/if}{#if snapshot.permissions.canReset}<Button type="button" variant="secondary" onclick={reset} disabled={saving}>{t(M['chat.helper.reset_button'])}</Button>{/if}</div>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-helper-control-panel__root {
    display: grid;
    gap: var(--smrt-spacing-4);
    max-width: 42rem;
    padding: var(--smrt-spacing-4);
  }
  fieldset {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
  }
  label {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-helper-control-panel__gallery {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: var(--smrt-spacing-2);
  }
  .smrt-helper-control-panel__gallery :global([data-smrt-component="Button"]) {
    min-height: 3rem;
  }
  .smrt-helper-control-panel__preview {
    min-height: 5rem;
    display: grid;
    place-items: center;
    overflow: hidden;
  }
  .smrt-helper-control-panel__preview :global(svg), .smrt-helper-control-panel__preview :global(img) {
    max-width: 100%;
    max-height: 12rem;
  }
  .smrt-helper-control-panel__setup-actions, .smrt-helper-control-panel__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-helper-control-panel__custom-setup {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3);
  }
  .smrt-helper-control-panel__message {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-helper-control-panel__root {
    color: var(--smrt-color-on-surface);
  }
  fieldset {
    border: 0;
  }
  label {
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-helper-control-panel__gallery :global([data-smrt-component="Button"]) {
    border-color: var(--smrt-hairline-strong-color);
    background: var(--smrt-color-surface);
    color: inherit;
  }
  .smrt-helper-control-panel__gallery :global([data-smrt-component="Button"][aria-checked="true"]) {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container);
  }
  .smrt-helper-control-panel__preview {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-helper-control-panel__custom-setup {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
  }
  .smrt-helper-control-panel__message {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
