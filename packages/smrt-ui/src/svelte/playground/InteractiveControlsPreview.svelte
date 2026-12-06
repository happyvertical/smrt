<script lang="ts">
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import Checkbox from '../../components/forms/Checkbox.svelte';
import Combobox from '../../components/forms/Combobox.svelte';
import {
  type ControlCommand,
  createControlInteractionRegistry,
} from '../../components/forms/control-interaction.js';
import DatePicker from '../../components/forms/DatePicker.svelte';
import FilePicker from '../../components/forms/FilePicker.svelte';
import Form from '../../components/forms/Form.svelte';
import Listbox from '../../components/forms/Listbox.svelte';
import MultiSelect from '../../components/forms/MultiSelect.svelte';
import Radio from '../../components/forms/Radio.svelte';
import RadioGroup from '../../components/forms/RadioGroup.svelte';
import RangeSlider from '../../components/forms/RangeSlider.svelte';
import RelationInput from '../../components/forms/RelationInput.svelte';
import SegmentedControl from '../../components/forms/SegmentedControl.svelte';
import Slider from '../../components/forms/Slider.svelte';
import Switch from '../../components/forms/Switch.svelte';
import TagsInput from '../../components/forms/TagsInput.svelte';
import TimePicker from '../../components/forms/TimePicker.svelte';
import ToggleButton from '../../components/forms/ToggleButton.svelte';
import Button from '../../components/ui/Button.svelte';

const registry = createControlInteractionRegistry();
const countries = $derived([
  { value: 'ca', label: t(P['ui.playground.canada']) },
  { value: 'us', label: t(P['ui.playground.united_states']) },
  { value: 'mx', label: t(P['ui.playground.mexico']) },
]);
// RelationInput demo: a caller-supplied lookup standing in for a REST search.
const demoCustomers = [
  { id: 'cus_001', label: 'Acme Corp', detail: 'acme@example.com' },
  { id: 'cus_002', label: 'Globex', detail: 'billing@globex.example' },
  { id: 'cus_003', label: 'Initech', detail: 'ap@initech.example' },
  { id: 'cus_004', label: 'Umbrella Ltd' },
];
async function searchCustomers(query: string) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const q = query.toLowerCase();
  return demoCustomers.filter(
    (c) =>
      c.label.toLowerCase().includes(q) ||
      (c.detail ?? '').toLowerCase().includes(q),
  );
}
async function resolveCustomer(id: string) {
  return demoCustomers.find((c) => c.id === id) ?? null;
}
let customerId = $state('');
let accepted = $state(true);
let notifications = $state(true);
let pinned = $state(false);
let role = $state('editor');
let volume = $state(35);
let budget = $state({ min: 25, max: 75 });
let view = $state<string | number>('grid');
let country = $state('ca');
let channels = $state<Array<string | number>>(['email']);
let tags = $state(['svelte', 'agents']);
let region = $state<string | number>('west');
let resultStatus = $state<{
  action: string;
  control: string;
  ok: boolean;
  reason?: string;
} | null>(null);
const status = $derived(
  resultStatus
    ? resultStatus.ok
      ? t(P['ui.playground.command_action_completed_for_control'], {
          action: resultStatus.action,
          control: resultStatus.control,
        })
      : (resultStatus.reason ?? t(P['ui.playground.command_denied']))
    : t(P['ui.playground.controls_are_ready_for_direct_use_or_agent_guidance']),
);

async function command(command: ControlCommand) {
  const result = await registry.execute(command, {
    source: 'agent',
  });
  resultStatus = {
    action: command.action,
    control: command.identity.controlId,
    ok: result.ok,
    reason: result.reason,
  };
}

const identity = (controlId: string) => ({
  formId: 'foundation-demo',
  controlId,
});
</script>

<div class="smrt-interactive-controls-preview__root" data-smrt-component="InteractiveControlsPreview">
  <header>
    <div><p class="smrt-interactive-controls-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.addressable_controls'])}</p><h4>{t(P['ui.playground.interactive_form_foundation'])}</h4><p>{t(P['ui.playground.every_control_exposes_stable_identity_capability_state_and_consent_aware_mutation_hooks'])}</p></div>
    <div class="smrt-interactive-controls-preview__agent-actions" data-smrt-part="actions">
      <Button size="sm" variant="secondary" onclick={() => command({ action: 'highlight', identity: identity('country') })}>{t(P['ui.playground.highlight_country'])}</Button>
      <Button size="sm" variant="secondary" onclick={() => command({ action: 'stage', identity: identity('volume'), value: 72 })}>{t(P['ui.playground.stage_volume_72'])}</Button>
      <Button size="sm" onclick={() => command({ action: 'stage', identity: identity('country'), value: 'us' })}>{t(P['ui.playground.stage_country_us'])}</Button>
    </div>
  </header>
  <p class="smrt-interactive-controls-preview__agent-status" data-smrt-part="status" aria-live="polite">{t(P['ui.playground.agent_status_review_staged_changes_in_the_form_before_applying_or_discarding_them'], { status })}</p>

  <Form formId="foundation-demo" interactionRegistry={registry} aria-label={t(P['ui.playground.foundation_controls'])}>
    <section><h5>{t(P['ui.playground.choice_and_state'])}</h5><div class="smrt-interactive-controls-preview__grid smrt-interactive-controls-preview__compact" data-smrt-part="body">
      <Checkbox name="accepted" label={t(P['ui.playground.accept_terms'])} bind:checked={accepted} />
      <Switch name="notifications" label={t(P['ui.playground.notifications'])} bind:checked={notifications} />
      <ToggleButton name="pinned" bind:pressed={pinned}>{t(P['ui.playground.pin_workspace'])}</ToggleButton>
      <RadioGroup name="role" label={t(P['ui.playground.role'])} bind:value={role}><Radio value="editor" label={t(P['ui.playground.editor'])} /><Radio value="viewer" label={t(P['ui.playground.viewer'])} /></RadioGroup>
      <SegmentedControl name="view" label={t(P['ui.playground.view_mode'])} options={[{ value: 'grid', label: t(P['ui.playground.grid']) }, { value: 'list', label: t(P['ui.playground.list']) }, { value: 'table', label: t(P['ui.playground.table']) }]} bind:value={view} />
      <Listbox name="region" label={t(P['ui.playground.region'])} options={[{ value: 'west', label: t(P['ui.playground.west']) }, { value: 'central', label: t(P['ui.playground.central']) }, { value: 'east', label: t(P['ui.playground.east']) }]} bind:value={region} />
    </div></section>

    <section><h5>{t(P['ui.playground.ranges'])}</h5><div class="smrt-interactive-controls-preview__grid" data-smrt-part="body">
      <Slider name="volume" label={t(P['ui.playground.volume'])} unit="%" bind:value={volume} />
      <RangeSlider name="budget" label={t(P['ui.playground.budget_range'])} unit="%" bind:value={budget} />
    </div></section>

    <section><h5>{t(P['ui.playground.structured_input'])}</h5><div class="smrt-interactive-controls-preview__grid" data-smrt-part="body">
      <Combobox name="country" label={t(P['ui.playground.country'])} options={countries} bind:value={country} />
      <RelationInput name="customerId" label={t(P['ui.playground.customer'])} description={t(P['ui.playground.search_by_name_or_email'])} search={searchCustomers} resolve={resolveCustomer} bind:value={customerId} />
      <MultiSelect name="channels" label={t(P['ui.playground.channels'])} options={[{ value: 'email', label: t(P['ui.playground.email']) }, { value: 'sms', label: t(P['ui.playground.sms']) }, { value: 'push', label: t(P['ui.playground.push']) }]} bind:values={channels} />
      <TagsInput name="topics" label={t(P['ui.playground.topics'])} bind:values={tags} />
      <DatePicker name="date" label={t(P['ui.playground.publish_date'])} />
      <TimePicker name="time" label={t(P['ui.playground.publish_time'])} />
      <FilePicker name="assets" label={t(P['ui.playground.assets'])} accept="image/*" multiple />
    </div></section>
  </Form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-interactive-controls-preview__root {
    display: grid;
    gap: var(--smrt-spacing-5);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--smrt-spacing-5);
    padding-bottom: var(--smrt-spacing-4);
  }
  h4, h5, p {
    margin: 0;
  }
  h5 {
    margin-bottom: var(--smrt-spacing-3);
  }
  header p:not(.smrt-interactive-controls-preview__eyebrow) {
    max-width: 40rem;
  }
  .smrt-interactive-controls-preview__agent-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--smrt-spacing-2);
  }
  .smrt-interactive-controls-preview__agent-status {
    padding: var(--smrt-spacing-3);
  }
  :global(form) {
    display: grid;
    gap: var(--smrt-spacing-6);
  }
  section {
    min-width: 0;
  }
  .smrt-interactive-controls-preview__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--smrt-spacing-5);
    align-items: start;
  }
  .smrt-interactive-controls-preview__grid.smrt-interactive-controls-preview__compact {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  @media (max-width: 900px) {
    header {
      flex-direction: column;
    }
    .smrt-interactive-controls-preview__agent-actions {
      justify-content: flex-start;
    }
    .smrt-interactive-controls-preview__grid, .smrt-interactive-controls-preview__grid.smrt-interactive-controls-preview__compact {
      grid-template-columns: 1fr;
    }
  }
}

@layer smrt.theme {
  .smrt-interactive-controls-preview__root {
    color: var(--smrt-color-on-surface);
  }
  header {
    border-bottom: var(--smrt-hairline);
  }
  h4 {
    font: var(--smrt-typography-headline-small-font);
  }
  h5 {
    font: var(--smrt-typography-title-medium-font);
  }
  header p:not(.smrt-interactive-controls-preview__eyebrow) {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-interactive-controls-preview__eyebrow {
    color: var(--smrt-color-primary);
    font: var(--smrt-typography-label-small-font);
    letter-spacing: .1em;
    text-transform: uppercase;
  }
  .smrt-interactive-controls-preview__agent-status {
    border-inline-start: 3px solid var(--smrt-color-tertiary);
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
