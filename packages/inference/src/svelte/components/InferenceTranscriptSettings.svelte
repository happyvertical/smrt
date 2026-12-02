<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * The app's transcript setting in Advanced (#4781). Read-only unless the
 * host passes `editable` (platform admin, `appEditable` on the panel):
 * tenants cannot override transcripts, and a save always writes the app
 * row. Retention is the sweep's policy and stays read-only. Renders no
 * transcript content.
 */
import type {
  InferenceTranscriptSettingsChange,
  InferenceTranscriptSettingsView,
} from '../types.js';

interface InferenceTranscriptSettingsProps {
  settings: InferenceTranscriptSettingsView;
  editable: boolean;
  busy: boolean;
  onSaveTranscripts?: (change: InferenceTranscriptSettingsChange) => void;
}

const {
  settings,
  editable,
  busy,
  onSaveTranscripts,
}: InferenceTranscriptSettingsProps = $props();

const LEVELS: Record<string, string> = {
  env: 'SMRT_INFERENCE_TRANSCRIPTS',
  app: M['inference.interface.app_setting'],
  config: M['inference.interface.config'],
  default: M['inference.interface.default'],
};

const retention = $derived(
  settings.retentionDays === null || settings.retentionDays === undefined
    ? t(M['inference.interface.not_pruned'])
    : t(
        M[
          `inference.interface.retention_${new Intl.PluralRules(i18n.locale).select(settings.retentionDays) === 'one' ? 'one' : 'other'}`
        ],
        {
          count: new Intl.NumberFormat(i18n.locale).format(
            settings.retentionDays,
          ),
        },
      ),
);

function percent(value: number): string {
  return new Intl.NumberFormat(i18n.locale, {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(value);
}

function save(event: SubmitEvent): void {
  event.preventDefault();
  if (!onSaveTranscripts) return;
  const data = new FormData(event.currentTarget as HTMLFormElement);
  onSaveTranscripts({
    settings: {
      enabled: data.get('enabled') === 'on',
      sample: Number(data.get('sample')),
      maxBytes: Number(data.get('maxBytes')),
    },
  });
}

function revert(): void {
  onSaveTranscripts?.({ settings: null });
}
</script>

<div class="smrt-inference-transcript-settings__root" data-testid="inference-transcripts" data-smrt-component="InferenceTranscriptSettings">
  {#if settings.envEnabled !== null && settings.envEnabled !== undefined}
    <p class="smrt-inference-transcript-settings__hint" data-smrt-part="description" data-testid="inference-transcripts-env">
      {t(M["inference.interface.env_transcripts"], { state: t(settings.envEnabled ? M["inference.interface.on"] : M["inference.interface.off"]) })}
    </p>
  {/if}
  {#if editable}
    <form class="smrt-inference-transcript-settings__form" data-smrt-part="field" onsubmit={save} data-testid="inference-transcripts-form">
      <label>
        <input type="checkbox" name="enabled" checked={settings.enabled} disabled={busy} />
        {t(M["inference.interface.store_transcripts"])}
      </label>
      <label>
        <span class="smrt-inference-transcript-settings__hint" data-smrt-part="description">{t(M["inference.interface.success_sample_rate_0_1"])}</span>
        <input
          type="number"
          name="sample"
          min="0"
          max="1"
          step="0.01"
          value={settings.sample}
          disabled={busy}
          required
        />
      </label>
      <label>
        <span class="smrt-inference-transcript-settings__hint" data-smrt-part="description">{t(M["inference.interface.max_bytes_per_call"])}</span>
        <input
          type="number"
          name="maxBytes"
          min="1024"
          step="1"
          value={settings.maxBytes}
          disabled={busy}
          required
        />
      </label>
      <button type="submit" disabled={busy}>{t(M["inference.interface.save"])}</button>
      {#if settings.appValue}
        <button type="button" disabled={busy} onclick={revert}>
          {t(M["inference.interface.revert_to_config"])}{settings.appRevert
            ? ` (${settings.appRevert.enabled ? t(M["inference.interface.on"]) : t(M["inference.interface.off"])})`
            : ''}
        </button>
      {/if}
    </form>
  {/if}
  <dl class="smrt-inference-transcript-settings__values" data-smrt-part="list">
    {#if !editable}
      <dt>{t(M["inference.interface.stored"])}</dt>
      <dd data-testid="inference-transcripts-enabled">{settings.enabled ? t(M["inference.interface.on"]) : t(M["inference.interface.off"])}</dd>
      <dt>{t(M["inference.interface.success_sample_rate"])}</dt>
      <dd>{percent(settings.sample)}</dd>
      <dt>{t(M["inference.interface.max_bytes_per_call"])}</dt>
      <dd>{new Intl.NumberFormat(i18n.locale).format(settings.maxBytes)}</dd>
    {/if}
    <dt>{t(M["inference.interface.retention"])}</dt>
    <dd data-testid="inference-transcripts-retention">{retention}</dd>
    {#if settings.supplyingLevel}
      <dt>{t(M["inference.interface.set_by"])}</dt>
      <dd>{settings.supplyingLevel === "env" ? LEVELS.env : t(LEVELS[settings.supplyingLevel] ?? M["inference.interface.default"])}</dd>
    {/if}
  </dl>
  {#if settings.promptOverrides && settings.promptOverrides.length > 0}
    <p class="smrt-inference-transcript-settings__hint" data-smrt-part="description">
      {t(M[`inference.interface.prompt_samples_${settings.promptOverrides.length === 1 ? "one" : "other"}`], { count: new Intl.NumberFormat(i18n.locale).format(settings.promptOverrides.length) })}
    </p>
  {/if}
  {#if !editable}
    <p class="smrt-inference-transcript-settings__hint" data-smrt-part="description">{t(M["inference.interface.app_wide_setting_tenants_cannot_change_it"])}</p>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-transcript-settings__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-inference-transcript-settings__root :global(input), .smrt-inference-transcript-settings__root :global(select), .smrt-inference-transcript-settings__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-inference-transcript-settings__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-inference-transcript-settings__root {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .smrt-inference-transcript-settings__form {
    display: flex;
    gap: 0.75rem;
    align-items: flex-end;
    flex-wrap: wrap;
  }
  .smrt-inference-transcript-settings__values dd { margin-inline: 0; min-inline-size: 0; }
  .smrt-inference-transcript-settings__values {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 0.25rem 0.75rem;
    margin: 0;
  }
  .smrt-inference-transcript-settings__values dd {
    margin: 0;
  }
  .smrt-inference-transcript-settings__hint {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-inference-transcript-settings__hint {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
