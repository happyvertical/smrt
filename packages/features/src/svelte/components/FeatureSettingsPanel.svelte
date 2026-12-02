<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

/**
 * FeatureSettingsPanel — the shared feature-flag management surface.
 *
 * Purely presentational: it takes rows and callbacks. It does no fetching, and
 * it makes no authorization decision — the host decides who may see the panel
 * and who may write, and enforces that on the server (see
 * `FeatureSettingsService` and `FeatureOverrideService`). Rendering the global
 * column is a host decision too: apps with no platform-admin tier omit it.
 *
 * Each row renders as its own `<form>`, so a SvelteKit host can point
 * `formAction` at a form action and get a working screen with no client JS;
 * supplying `onSave` instead (or as well) intercepts the submit and hands the
 * change to the host.
 */
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { L, standardFeatureCopy } from '../strings.js';
import {
  defaultOptionLabel as defaultLabel,
  effectiveStateLabel as effectiveLabel,
  type FeatureSettingsChange,
  type FeatureSettingsView,
  inheritedOptionLabel as inheritedLabel,
  toFeatureSettingsEffect,
} from '../types.js';

export interface Props {
  /** The features to manage, in the order they should be rendered. */
  features?: FeatureSettingsView[];
  /** Column heading for the tenant-scope control. */
  tenantLabel?: string;
  /**
   * Render the global-scope column. Off by default: an app with no
   * platform-admin tier has nothing to put there.
   */
  showGlobal?: boolean;
  /**
   * Let the operator change the global column. Ignored unless `showGlobal`.
   * When false the column is rendered read-only, which is how a tenant admin
   * sees the platform default that their own override is layered on.
   */
  globalEditable?: boolean;
  /** Column heading for the global-scope control. */
  globalLabel?: string;
  /** Disable every control while a save is in flight. */
  busy?: boolean;
  /** Success text to show above the list. */
  message?: string | null;
  /** Error text to show above the list. */
  error?: string | null;
  /** Text for the empty state. */
  emptyMessage?: string;
  /**
   * Show each feature's raw key and package name. Default true; set false for
   * end-user surfaces (the hidden `featureKey` form input is always kept).
   */
  showKeys?: boolean;
  /**
   * Identity of what is being edited (typically the tenant id). Unsaved edits
   * are discarded whenever this changes — or, when it is omitted, whenever
   * `features` is replaced with a new array, which is what a reloaded server
   * load produces. Without that, a row edited for one tenant would carry its
   * unsaved choice into the next tenant's rows under the same feature key.
   */
  contextKey?: unknown;
  /** Label for each row's submit control. */
  saveLabel?: string;
  /**
   * SvelteKit form action for each row's `<form>` (e.g. `?/saveFeature`).
   * Omit when driving the panel entirely through {@link Props.onSave}.
   */
  formAction?: string;
  /**
   * Called with the requested change instead of submitting the form. The host
   * performs its own permission check and the write.
   */
  onSave?: (change: FeatureSettingsChange) => void;
}

const {
  features = [],
  tenantLabel = undefined,
  showGlobal = false,
  globalEditable = false,
  globalLabel = undefined,
  busy = false,
  contextKey,
  message = null,
  error = null,
  showKeys = true,
  emptyMessage = undefined,
  saveLabel = undefined,
  formAction,
  onSave,
}: Props = $props();

const globalIsEditable = $derived(showGlobal && globalEditable);
const canSubmit = $derived(!busy && (onSave != null || formAction != null));

/**
 * Remount the rows when the editing context changes, discarding unsaved edits.
 * The selects are uncontrolled — their `selected` attributes seed them from
 * `features` and the browser owns the value afterwards — so without this an
 * operator's unsaved choice would survive a reload or a tenant switch and then
 * be submitted against the new rows.
 */
const resetKey = $derived(contextKey ?? features);

function submit(event: SubmitEvent, feature: FeatureSettingsView): void {
  if (!onSave) return;
  event.preventDefault();
  const fields = new FormData(event.currentTarget as HTMLFormElement);
  onSave({
    featureKey: feature.featureKey,
    tenantEffect: toFeatureSettingsEffect(fields.get('tenantEffect')),
    ...(globalIsEditable
      ? { globalEffect: toFeatureSettingsEffect(fields.get('globalEffect')) }
      : {}),
  });
}

/** Read-only rendering of an override level that this operator cannot change. */
function defaultOptionLabel(enabled: boolean): string {
  return defaultLabel(enabled, t);
}
function effectiveStateLabel(enabled: boolean): string {
  return effectiveLabel(enabled, t);
}
function inheritedOptionLabel(feature: FeatureSettingsView): string {
  return inheritedLabel(feature, t);
}
function readOnlyEffectLabel(feature: FeatureSettingsView): string {
  if (feature.globalEffect === 'enable') return t(L['features.ui.enabled']);
  if (feature.globalEffect === 'disable') return t(L['features.ui.disabled']);
  return defaultOptionLabel(feature.defaultEnabled);
}

const saveLabelText = $derived(saveLabel ?? t(L['features.ui.save']));

const emptyMessageText = $derived(
  emptyMessage ??
    t(
      L[
        'features.ui.no_features_are_registered_yet_definitions_appear_here_once_they_are_synced_from_code'
      ],
    ),
);

const globalLabelText = $derived(globalLabel ?? t(L['features.ui.global']));

const tenantLabelText = $derived(tenantLabel ?? t(L['features.ui.tenant']));
function featureCopy(
  feature: FeatureSettingsView,
  field: 'label' | 'description',
): string {
  const stock = Object.hasOwn(standardFeatureCopy, feature.featureKey)
    ? standardFeatureCopy[feature.featureKey]
    : undefined;
  if (stock && feature[field] === stock[field])
    return t(stock[field === 'label' ? 'labelKey' : 'descriptionKey']);
  return feature[field] || feature.featureKey;
}
</script>

<section class="smrt-feature-settings-panel__root" data-testid="feature-settings-panel" data-smrt-component="FeatureSettingsPanel">
  {#if message}
    <p class="smrt-feature-settings-panel__flash" data-smrt-part="message" role="status">{message}</p>
  {/if}
  {#if error}
    <p class="smrt-feature-settings-panel__flash smrt-feature-settings-panel__flash-error" data-smrt-part="message" role="alert">{error}</p>
  {/if}

  {#key resetKey}
    {#each features as feature (feature.featureKey)}
      <Card variant="outlined">
        <div class="smrt-feature-settings-panel__row" data-smrt-part="row">
          <div class="smrt-feature-settings-panel__copy" data-smrt-part="body">
            <div class="smrt-feature-settings-panel__title-row" data-smrt-part="header">
              <h3 class="smrt-feature-settings-panel__title" data-smrt-part="title">{featureCopy(feature, 'label')}</h3>
              <Badge
                variant={feature.effectiveEnabled ? 'success' : 'default'}
                size="sm"
              >
                {effectiveStateLabel(feature.effectiveEnabled)}
              </Badge>
            </div>
            <p class="smrt-feature-settings-panel__description" data-smrt-part="description">{featureCopy(feature, 'description')}</p>
            {#if showKeys}
              <code class="smrt-feature-settings-panel__key" data-smrt-part="key">{feature.featureKey}</code>
              {#if feature.packageName}
                <span class="smrt-feature-settings-panel__package" data-smrt-part="meta">{feature.packageName}</span>
              {/if}
            {/if}
          </div>

          <form
            class="smrt-feature-settings-panel__controls" data-smrt-part="actions"
            method="POST"
            action={formAction}
            onsubmit={(event) => submit(event, feature)}
          >
            <input type="hidden" name="featureKey" value={feature.featureKey} />

            {#if showGlobal}
              {#if globalIsEditable}
                <label class="smrt-feature-settings-panel__field" data-smrt-part="field">
                  <span class="smrt-feature-settings-panel__field-label" data-smrt-part="label">{globalLabelText}</span>
                  <select name="globalEffect" disabled={busy}>
                    <option
                      value="inherit"
                      selected={feature.globalEffect !== 'enable' &&
                        feature.globalEffect !== 'disable'}
                    >
                      {defaultOptionLabel(feature.defaultEnabled)}
                    </option>
                    <option
                      value="enable"
                      selected={feature.globalEffect === 'enable'}
                    >
                      {t(L["features.ui.enable"])}
                    </option>
                    <option
                      value="disable"
                      selected={feature.globalEffect === 'disable'}
                    >
                      {t(L["features.ui.disable"])}
                    </option>
                  </select>
                </label>
              {:else}
                <div class="smrt-feature-settings-panel__field" data-smrt-part="field">
                  <span class="smrt-feature-settings-panel__field-label" data-smrt-part="label">{globalLabelText}</span>
                  <p class="smrt-feature-settings-panel__readonly" data-smrt-part="value">{readOnlyEffectLabel(feature)}</p>
                </div>
              {/if}
            {/if}

            <label class="smrt-feature-settings-panel__field" data-smrt-part="field">
              <span class="smrt-feature-settings-panel__field-label" data-smrt-part="label">{tenantLabelText}</span>
              <select name="tenantEffect" disabled={busy}>
                <option
                  value="inherit"
                  selected={feature.tenantEffect !== 'enable' &&
                    feature.tenantEffect !== 'disable'}
                >
                  <!-- The tenant scope inherits from the levels above it, so
                       this never names the bare code default. -->
                  {inheritedOptionLabel(feature)}
                </option>
                <option value="enable" selected={feature.tenantEffect === 'enable'}>
                  {t(L["features.ui.enable"])}
                </option>
                <option
                  value="disable"
                  selected={feature.tenantEffect === 'disable'}
                >
                  {t(L["features.ui.disable"])}
                </option>
              </select>
            </label>

            <Button type="submit" variant="primary" size="sm" disabled={!canSubmit}>
              {saveLabelText}
            </Button>
          </form>
        </div>
      </Card>
    {:else}
      <p class="smrt-feature-settings-panel__empty" data-smrt-part="empty">{emptyMessageText}</p>
    {/each}
  {/key}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-feature-settings-panel__root {
    min-inline-size: 0;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .smrt-feature-settings-panel__flash {
    margin: 0;
    padding: 0.625rem 0.75rem;
  }
  .smrt-feature-settings-panel__empty {
    margin: 0;
  }
  .smrt-feature-settings-panel__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
    gap: 1rem;
    align-items: start;
  }
  .smrt-feature-settings-panel__copy {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-feature-settings-panel__title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .smrt-feature-settings-panel__title {
    margin: 0;
  }
  .smrt-feature-settings-panel__description {
    margin: 0;
  }
  .smrt-feature-settings-panel__key,
  .smrt-feature-settings-panel__package {
    overflow-wrap: anywhere;
  }
  .smrt-feature-settings-panel__controls {
    display: flex;
    flex-wrap: wrap;
    min-width: 0;
    align-items: flex-end;
    gap: 0.5rem;
  }
  .smrt-feature-settings-panel__field {
    min-width: 0;
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-feature-settings-panel__field select {
    box-sizing: border-box;
    width: 100%;
    padding: 0.375rem 0.5rem;
  }
  .smrt-feature-settings-panel__controls :global(button) {
    max-inline-size: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .smrt-feature-settings-panel__readonly {
    margin: 0;
  }
  @media (max-width: 860px) {
    .smrt-feature-settings-panel__row {
      grid-template-columns: 1fr;
    }
    .smrt-feature-settings-panel__controls {
      flex-direction: column;
      align-items: stretch;
    }
  }
}

@layer smrt.theme {
  .smrt-feature-settings-panel__flash {
    border-radius: 0.375rem;
    background: var(--smrt-color-surface-variant);
  }
  .smrt-feature-settings-panel__flash-error {
    color: var(--smrt-color-error);
    background: var(--smrt-color-error-container);
  }
  .smrt-feature-settings-panel__empty {
    color: var(--smrt-color-on-surface-variant);
    font-style: italic;
  }
  .smrt-feature-settings-panel__title {
    font-size: 1rem;
    line-height: 1.25;
  }
  .smrt-feature-settings-panel__description {
    color: var(--smrt-color-on-surface-variant);
    line-height: 1.45;
  }
  .smrt-feature-settings-panel__key,
  .smrt-feature-settings-panel__package {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-feature-settings-panel__field-label {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-feature-settings-panel__field select {
    border: var(--smrt-hairline);
    border-radius: 0.375rem;
    background: var(--smrt-color-surface);
    color: inherit;
    font: inherit;
  }
  .smrt-feature-settings-panel__controls :global(button) {
    max-inline-size: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .smrt-feature-settings-panel__readonly {
    line-height: 1.45;
  }
}

</style>
