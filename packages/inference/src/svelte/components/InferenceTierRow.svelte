<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { translateInferenceText } from '../../i18n/presentation.js';
import { M } from '../i18n.js';
import { tierLabel } from '../labels.js';

const { t } = useI18n();

/**
 * One rung of the tier ladder: "same as default", a model, an alias or a
 * fusion. In the tenant scope, targets the allow-list does not open are
 * disabled (display only; the server enforces the list on every write).
 */
import { untrack } from 'svelte';
import type {
  InferenceAliasView,
  InferenceFusionView,
  InferenceProviderView,
  InferenceSettingsScope,
  InferenceTargetView,
  InferenceTierChange,
  InferenceTierView,
} from '../types.js';
import { isRefAllowed, targetViewRef } from '../types.js';

interface InferenceTierRowProps {
  row: InferenceTierView;
  scope: InferenceSettingsScope;
  providers: InferenceProviderView[];
  aliases: InferenceAliasView[];
  fusions: InferenceFusionView[];
  busy: boolean;
  onSaveTier?: (change: InferenceTierChange) => void;
}

const {
  row,
  scope,
  providers,
  aliases,
  fusions,
  busy,
  onSaveTier,
}: InferenceTierRowProps = $props();

type Kind = 'default' | 'model' | 'alias' | 'fusion';

function kindOf(target: InferenceTargetView | null | undefined): Kind {
  if (!target || Object.keys(target).length === 0) return 'default';
  if (target.kind === 'fusion' || target.fusion) return 'fusion';
  if (target.alias) return 'alias';
  return 'model';
}

const own = untrack(
  () => (scope === 'app' ? row.appTarget : row.tenantTarget) ?? null,
);
let kind = $state<Kind>(kindOf(own));
let provider = $state(own?.provider ?? '');
let model = $state(own?.model ?? '');
let alias = $state(own?.alias ?? '');
let fusion = $state(own?.fusion ?? '');

const restricted = $derived(scope === 'tenant');
const allowed = (target: InferenceTargetView) =>
  !restricted || isRefAllowed(targetViewRef(target), row.tenantAllowList);
const modelAllowed = $derived(
  !restricted ||
    (row.tenantAllowList ?? []).some(
      (pattern) => pattern === '*' || pattern.startsWith('model:'),
    ),
);
const aliasAllowed = $derived(
  aliases.some((entry) => allowed({ alias: entry.name })),
);
const fusionAllowed = $derived(
  fusions.some((entry) => allowed({ kind: 'fusion', fusion: entry.name })),
);

function target(): InferenceTargetView | null {
  if (kind === 'model') {
    return provider
      ? { provider, model: model.trim() }
      : { model: model.trim() };
  }
  if (kind === 'alias') return { alias };
  if (kind === 'fusion') return { kind: 'fusion', fusion };
  return null;
}

function submit(event: SubmitEvent): void {
  event.preventDefault();
  onSaveTier?.({ tier: row.tier, scope, target: target() });
}
function localizedLevel(level: string | undefined): string {
  const levels: Record<string, string> = {
    tenant: M['inference.interface.level_tenant'],
    app: M['inference.interface.level_app'],
    config: M['inference.interface.level_config'],
    default: M['inference.interface.level_default'],
  };
  return t(levels[level ?? 'default'] ?? levels.default);
}

function revertLabel(): string {
  if (scope === 'tenant' && row.inheritedLabel != null) {
    return translateInferenceText(row.inheritedLabel, t, row, 'inheritedLabel');
  }
  if (row.appRevertLabel != null) {
    return translateInferenceText(row.appRevertLabel, t, row, 'appRevertLabel');
  }
  return translateInferenceText(row.effectiveLabel, t, row, 'effectiveLabel');
}
</script>

<form class="smrt-inference-tier-row__root" onsubmit={submit} data-testid={`inference-tier-${row.tier}`} data-smrt-component="InferenceTierRow">
  <div class="smrt-inference-tier-row__header" data-smrt-part="header">
    <strong class="smrt-inference-tier-row__tier" data-smrt-part="title">{tierLabel(row.tier, t)}</strong>
    <span class="smrt-inference-tier-row__effective" data-smrt-part="value">{translateInferenceText(row.effectiveLabel, t, row, 'effectiveLabel')}</span>
    <span class="smrt-inference-tier-row__level" data-smrt-part="progress">{localizedLevel(row.supplyingLevel)}</span>
  </div>
  {#if restricted && row.tenantBlocked}
    <p class="smrt-inference-tier-row__note" data-smrt-part="description" role="note">
      {t(M["inference.interface.this_tenant_binding_is_no_longer_on_the_allow_list_and_is_not_in_effect"])}
    </p>
  {/if}
  <div class="smrt-inference-tier-row__controls" data-smrt-part="actions">
    <label>
      <span class="smrt-inference-tier-row__label" data-smrt-part="label">{t(M["inference.interface.target_for"])} {tierLabel(row.tier, t)}</span>
      <select name="kind" bind:value={kind} disabled={busy}>
        <option value="default">{t(M["inference.interface.same_as_default"])}</option>
        <option value="model" disabled={!modelAllowed}>{t(M["inference.interface.model"])}</option>
        <option value="alias" disabled={!aliasAllowed}>{t(M["inference.interface.alias"])}</option>
        <option value="fusion" disabled={!fusionAllowed}>{t(M["inference.interface.fusion"])}</option>
      </select>
    </label>
    {#if kind === 'model'}
      <label>
        <span class="smrt-inference-tier-row__label" data-smrt-part="label">{t(M["inference.interface.provider"])}</span>
        <select name="provider" bind:value={provider} disabled={busy}>
          <option value="">{t(M["inference.interface.configured_provider"])}</option>
          {#each providers.filter((option) => option.kind === 'provider') as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </select>
      </label>
      <label>
        <span class="smrt-inference-tier-row__label" data-smrt-part="label">{t(M["inference.interface.model"])}</span>
        <input name="model" bind:value={model} required disabled={busy} />
      </label>
    {:else if kind === 'alias'}
      <label>
        <span class="smrt-inference-tier-row__label" data-smrt-part="label">{t(M["inference.interface.alias"])}</span>
        <select name="alias" bind:value={alias} required disabled={busy}>
          <option value="" disabled>{t(M["inference.interface.choose_an_alias"])}</option>
          {#each aliases as entry (entry.name)}
            <option value={entry.name} disabled={!allowed({ alias: entry.name })}>{entry.name}</option>
          {/each}
        </select>
      </label>
    {:else if kind === 'fusion'}
      <label>
        <span class="smrt-inference-tier-row__label" data-smrt-part="label">{t(M["inference.interface.fusion"])}</span>
        <select name="fusion" bind:value={fusion} required disabled={busy}>
          <option value="" disabled>{t(M["inference.interface.choose_a_fusion"])}</option>
          {#each fusions as entry (entry.name)}
            <option value={entry.name} disabled={!allowed({ kind: 'fusion', fusion: entry.name })}>
              {entry.name}
            </option>
          {/each}
        </select>
      </label>
    {/if}
    <button type="submit" disabled={busy || !onSaveTier}>{t(M["inference.interface.save"])}</button>
  </div>
  <p class="smrt-inference-tier-row__hint" data-smrt-part="description">{t(M["inference.interface.same_as_default_reverts_to"])} {revertLabel()}</p>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-tier-row__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-inference-tier-row__root :global(input), .smrt-inference-tier-row__root :global(select), .smrt-inference-tier-row__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-inference-tier-row__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-inference-tier-row__root {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding: 0.5rem 0;
  }
  .smrt-inference-tier-row__header {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .smrt-inference-tier-row__tier {
    min-width: 4rem;
  }
  .smrt-inference-tier-row__hint,
  .smrt-inference-tier-row__note {
    margin: 0;
  }
  .smrt-inference-tier-row__label {
    display: block;
  }
  .smrt-inference-tier-row__controls > label { min-inline-size: 0; max-inline-size: 100%; flex: 1 1 12rem; }
  .smrt-inference-tier-row__controls select { inline-size: 100%; }
  .smrt-inference-tier-row__controls {
    display: flex;
    gap: 0.5rem;
    align-items: flex-end;
    flex-wrap: wrap;
  }
}

@layer smrt.theme {
  .smrt-inference-tier-row__root {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-inference-tier-row__tier {
    text-transform: capitalize;
  }
  .smrt-inference-tier-row__level,
  .smrt-inference-tier-row__hint,
  .smrt-inference-tier-row__note,
  .smrt-inference-tier-row__label {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
