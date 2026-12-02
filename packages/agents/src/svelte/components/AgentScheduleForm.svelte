<script lang="ts">
/**
 * AgentScheduleForm - Create or edit an agent schedule
 */

import { Checkbox, Form, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n.js';
import type { ScheduleFormData } from '../types.js';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Initial form data (for editing) */
  initialData?: Partial<ScheduleFormData>;
  /** Available agent types */
  agentTypes?: string[];
  /** Submit callback */
  onSubmit?: (data: ScheduleFormData) => void;
  /** Cancel callback */
  onCancel?: () => void;
  /** Loading state */
  loading?: boolean;
  /** Edit mode */
  editMode?: boolean;
}

let {
  initialData = {},
  agentTypes = [],
  onSubmit,
  onCancel,
  loading = false,
  editMode = false,
}: Props = $props();

function getInitialFormState(data: Partial<ScheduleFormData> = {}) {
  return {
    agentType: data.agentType ?? '',
    agentId: data.agentId ?? '',
    cron: data.cron ?? '',
    timezone: data.timezone ?? 'UTC',
    enabled: data.enabled ?? true,
    maxConcurrent: data.maxConcurrent ?? 1,
    timeout: data.timeout ?? 3600000,
    method: data.method ?? 'run',
  };
}

let agentType = $state('');
let agentId = $state('');
let cron = $state('');
let timezone = $state('UTC');
let enabled = $state(true);
let maxConcurrent = $state(1);
let timeout = $state(3600000);
let method = $state('run');
let appliedInitialData: Partial<ScheduleFormData> | undefined;

$effect(() => {
  if (appliedInitialData === initialData) {
    return;
  }

  appliedInitialData = initialData;

  const next = getInitialFormState(initialData);
  agentType = next.agentType;
  agentId = next.agentId;
  cron = next.cron;
  timezone = next.timezone;
  enabled = next.enabled;
  maxConcurrent = next.maxConcurrent;
  timeout = next.timeout;
  method = next.method;
});

// Common cron presets
const cronPresets = [
  { label: M['agents.interface.every_hour'], value: '0 * * * *' },
  { label: M['agents.interface.every_15_minutes'], value: '*/15 * * * *' },
  { label: M['agents.interface.daily_at_midnight'], value: '0 0 * * *' },
  { label: M['agents.interface.daily_at_2_am'], value: '0 2 * * *' },
  { label: M['agents.interface.weekly_on_sunday'], value: '0 0 * * 0' },
  { label: M['agents.interface.monthly_on_1st'], value: '0 0 1 * *' },
];

// Common timezones
const timezones = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
  'Australia/Sydney',
];

// Validation
const isValid = $derived(agentType.trim() !== '' && cron.trim() !== '');

function handleSubmit() {
  // The Form primitive calls event.preventDefault() before invoking onsubmit.
  if (!isValid || loading) return;

  const data: ScheduleFormData = {
    agentType: agentType.trim(),
    cron: cron.trim(),
    timezone,
    enabled,
    maxConcurrent,
    timeout,
    method: method.trim() || 'run',
  };

  if (agentId.trim()) {
    data.agentId = agentId.trim();
  }

  onSubmit?.(data);
}

function handleCronPreset(preset: string) {
  cron = preset;
}
</script>

<Card>
  {#snippet header()}
    <h2>{editMode ? t(M["agents.interface.edit_schedule"]) : t(M["agents.interface.create_schedule"])}</h2>
  {/snippet}

  <div class="smrt-agent-schedule-form__root" data-smrt-part="body">
  <Form class="schedule-form" onsubmit={handleSubmit}>
    <div class="smrt-agent-schedule-form__grid" data-smrt-part="grid">
      <!-- Agent Type -->
      <div class="smrt-agent-schedule-form__field" data-smrt-part="field">
        <label for="agentType">{t(M['agents.schedule_form.agent_type'])}</label>
        {#if agentTypes.length > 0}
          <Select id="agentType" bind:value={agentType} required disabled={loading}>
            <option value="">{t(M['agents.schedule_form.select_agent_type'])}</option>
            {#each agentTypes as type}
              <option value={type}>{type}</option>
            {/each}
          </Select>
        {:else}
          <Input
            type="text"
            id="agentType"
            bind:value={agentType}
            placeholder={t(M['agents.schedule_form.agent_type_placeholder'])}
            required
            disabled={loading}
          />
        {/if}
      </div>

      <!-- Agent ID (optional) -->
      <div class="smrt-agent-schedule-form__field" data-smrt-part="field">
        <label for="agentId">{t(M['agents.schedule_form.agent_id'])}</label>
        <Input
          type="text"
          id="agentId"
          bind:value={agentId}
          placeholder={t(M['agents.schedule_form.agent_id_placeholder'])}
          disabled={loading}
        />
        <small>{t(M['agents.schedule_form.agent_id_hint'])}</small>
      </div>

      <!-- Method -->
      <div class="smrt-agent-schedule-form__field" data-smrt-part="field">
        <label for="method">{t(M["agents.interface.method"])}</label>
        <Input
          type="text"
          id="method"
          bind:value={method}
          placeholder={t(M['agents.schedule_form.method_placeholder'])}
          disabled={loading}
        />
        <small>{t(M['agents.schedule_form.method_hint'])}</small>
      </div>

      <!-- Cron Expression -->
      <div class="smrt-agent-schedule-form__field smrt-agent-schedule-form__field-full" data-smrt-part="field">
        <label for="cron">{t(M['agents.schedule_form.cron_schedule'])}</label>
        <Input
          type="text"
          id="cron"
          bind:value={cron}
          placeholder="0 2 * * *"
          required
          disabled={loading}
        />
        <div class="smrt-agent-schedule-form__presets" data-smrt-part="list">
          {#each cronPresets as preset}
            <Button
              variant="secondary"
              size="sm"
              onclick={() => handleCronPreset(preset.value)}
              disabled={loading}
            >
              {t(preset.label)}
            </Button>
          {/each}
        </div>
        <small>{t(M['agents.schedule_form.cron_hint'])}</small>
      </div>

      <!-- Timezone -->
      <div class="smrt-agent-schedule-form__field" data-smrt-part="field">
        <label for="timezone">{t(M["agents.interface.timezone"])}</label>
        <Select id="timezone" bind:value={timezone} disabled={loading}>
          {#each timezones as tz}
            <option value={tz}>{tz}</option>
          {/each}
        </Select>
      </div>

      <!-- Max Concurrent -->
      <div class="smrt-agent-schedule-form__field" data-smrt-part="field">
        <label for="maxConcurrent">{t(M['agents.schedule_form.max_concurrent'])}</label>
        <Input
          type="number"
          id="maxConcurrent"
          bind:value={maxConcurrent}
          min="1"
          max="10"
          disabled={loading}
        />
        <small>{t(M['agents.schedule_form.max_concurrent_hint'])}</small>
      </div>

      <!-- Timeout -->
      <div class="smrt-agent-schedule-form__field" data-smrt-part="field">
        <label for="timeout">{t(M["agents.interface.timeout_ms"])}</label>
        <Input
          type="number"
          id="timeout"
          bind:value={timeout}
          min="60000"
          step="60000"
          disabled={loading}
        />
        <small>{new Intl.NumberFormat(i18n.locale, { style: "unit", unit: "minute", unitDisplay: "long", maximumFractionDigits: 0 }).format(timeout / 60000)}</small>
      </div>

      <!-- Enabled -->
      <div class="smrt-agent-schedule-form__field smrt-agent-schedule-form__field-checkbox" data-smrt-part="field">
        <Checkbox
          name="enabled"
          label={t(M['agents.schedule_form.enable_schedule_immediately'])}
          bind:checked={enabled}
          disabled={loading}
        />
      </div>
    </div>

    <div class="smrt-agent-schedule-form__actions" data-smrt-part="actions">
      {#if onCancel}
        <Button variant="secondary" onclick={onCancel} disabled={loading}>
          {t(M["agents.interface.cancel"])}
        </Button>
      {/if}
      <Button type="submit" disabled={!isValid || loading}>
        {loading ? t(M["agents.interface.saving_dots"]) : editMode ? t(M["agents.interface.update_schedule"]) : t(M["agents.interface.create_schedule"])}
      </Button>
    </div>
  </Form>
  </div>
</Card>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-agent-schedule-form__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-agent-schedule-form__root :global(input), .smrt-agent-schedule-form__root :global(select), .smrt-agent-schedule-form__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-agent-schedule-form__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-agent-schedule-form__root :global(.schedule-form) {
    padding: var(--smrt-spacing-sm, 0.5rem) 0;
  }
  .smrt-agent-schedule-form__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(250px, 100%), 1fr));
    gap: var(--smrt-spacing-md, 1rem);
  }
  .smrt-agent-schedule-form__field {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-agent-schedule-form__field-full {
    grid-column: 1 / -1;
  }
  .smrt-agent-schedule-form__field-checkbox {
    flex-direction: row;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-agent-schedule-form__presets {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-xs, 0.25rem);
    margin-top: var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-agent-schedule-form__actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-top: var(--smrt-spacing-lg, 1.5rem);
    padding-top: var(--smrt-spacing-md, 1rem);
  }
}

@layer smrt.theme {
  .smrt-agent-schedule-form__field label {
    font-weight: var(--smrt-typography-weight-medium, 500);
    font: var(--smrt-typography-body-medium-font, 0.875rem / 1.25 sans-serif);
    color: var(--smrt-color-on-surface);
  }
  .smrt-agent-schedule-form__field small {
    font: var(--smrt-typography-body-small-font, 0.75rem / 1.25 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-agent-schedule-form__actions {
    border-top: var(--smrt-hairline);
  }
}

</style>
