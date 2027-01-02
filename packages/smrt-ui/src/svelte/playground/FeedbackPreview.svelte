<script lang="ts">
import { tick } from 'svelte';
import { getRegisteredDefault } from '../../i18n/registry.js';
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import Alert from '../../components/feedback/Alert.svelte';
import ConfirmGate from '../../components/feedback/ConfirmGate.svelte';
import Drawer from '../../components/feedback/Drawer.svelte';
import Meter from '../../components/feedback/Meter.svelte';
import Progress from '../../components/feedback/Progress.svelte';
import Spinner from '../../components/feedback/Spinner.svelte';
import ToastViewport from '../../components/feedback/ToastViewport.svelte';
import { createToaster } from '../../components/feedback/toast.js';
import Accordion from '../../components/ui/Accordion.svelte';
import AccordionItem from '../../components/ui/AccordionItem.svelte';
import Button from '../../components/ui/Button.svelte';
import Disclosure from '../../components/ui/Disclosure.svelte';
import Dropdown from '../../components/ui/Dropdown.svelte';
import Popover from '../../components/ui/Popover.svelte';

const toaster = createToaster();
const savedKey = P['ui.playground.settings_saved'];
function showSavedToast() {
  toaster.success(getRegisteredDefault(savedKey) ?? savedKey, {
    duration: 0,
    messageKey: savedKey,
  });
}
let progress = $state(42);
let drawerOpen = $state(false);
let gate = $state<ConfirmGate>();
let answer = $state<'waiting' | 'allowed' | 'refused'>();
async function askPerson(repeat = 1) {
  answer = 'waiting';
  const allowed = await gate?.ask({
    action: t(P['ui.playground.agent_confirm_action']),
    target: t(P['ui.playground.agent_confirm_target']),
    details: Array.from({ length: repeat }, () => ({
      label: t(P['ui.playground.agent_confirm_reason']),
      value: t(P['ui.playground.agent_confirm_reason_text']),
    })),
    confirmLabel: t(P['ui.playground.agent_confirm_label']),
    destructive: true,
  });
  answer = allowed ? 'allowed' : 'refused';
}
/** What an agent with page access would try: the dialog must stay open. */
async function askAndClickByScript() {
  void askPerson();
  await tick();
  document
    .querySelector<HTMLButtonElement>(
      '[data-smrt-component="ConfirmDialog"] [data-smrt-part="confirm"]',
    )
    ?.click();
}
const menu = $derived([
  { id: 'edit', label: t(P['ui.playground.edit']) },
  { id: 'duplicate', label: t(P['ui.playground.duplicate']) },
  { id: 'archive', label: t(P['ui.playground.archive']) },
]);
</script>

<div class="smrt-feedback-preview__root" data-smrt-component="FeedbackPreview">
  <header><div><p class="smrt-feedback-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.feedback_and_disclosure'])}</p><h4>{t(P['ui.playground.status_progress_overlays_and_layered_interaction'])}</h4></div><div class="smrt-feedback-preview__actions" data-smrt-part="actions"><Button size="sm" onclick={showSavedToast}>{t(P['ui.playground.show_toast'])}</Button><Button size="sm" variant="secondary" onclick={() => drawerOpen = true}>{t(P['ui.playground.open_drawer'])}</Button></div></header>

  <section><h5>{t(P['ui.playground.alerts'])}</h5><div class="smrt-feedback-preview__stack" data-smrt-part="list"><Alert title={t(P['ui.playground.information'])}>{t(P['ui.playground.the_index_will_refresh_in_the_background'])}</Alert><Alert variant="success" title={t(P['ui.playground.published'])}>{t(P['ui.playground.your_changes_are_live'])}</Alert><Alert variant="warning" title={t(P['ui.playground.review_needed'])}>{t(P['ui.playground.two_fields_use_inherited_defaults'])}</Alert><Alert variant="error" title={t(P['ui.playground.connection_lost'])} dismissible>{t(P['ui.playground.reconnect_before_submitting'])}</Alert></div></section>

  <section><h5>{t(P['ui.playground.progress_and_measurement'])}</h5><div class="smrt-feedback-preview__progress-grid" data-smrt-part="body"><div><span>{t(P['ui.playground.determinate'])}</span><Progress label={t(P['ui.playground.upload_progress'])} value={progress} showValue /></div><div><span>{t(P['ui.playground.indeterminate'])}</span><Progress label={t(P['ui.playground.preparing_files'])} /></div><div><span>{t(P['ui.playground.circular'])}</span><Progress label={t(P['ui.playground.analysis_progress'])} value={68} variant="circular" showValue /></div><div><span>{t(P['ui.playground.meter'])}</span><Meter label={t(P['ui.playground.storage_used'])} value={72} low={45} high={80} optimum={25} showValue /></div><Spinner label={t(P['ui.playground.synchronizing'])} /></div></section>

  <section><h5>{t(P['ui.playground.layered_interaction'])}</h5><div class="smrt-feedback-preview__interaction-row" data-smrt-part="row"><Popover label={t(P['ui.playground.filter_options'])}><strong>{t(P['ui.playground.quick_filters'])}</strong><p>{t(P['ui.playground.use_a_popover_for_lightweight_contextual_controls'])}</p></Popover><Dropdown label={t(P['ui.playground.actions'])} items={menu} /><Disclosure title={t(P['ui.playground.disclosure_details'])}><p>{t(P['ui.playground.native_details_semantics_for_independent_content'])}</p></Disclosure></div><Accordion><AccordionItem value="behavior" title={t(P['ui.playground.behavior'])}><p>{t(P['ui.playground.single_open_accordion_by_default'])}</p></AccordionItem><AccordionItem value="accessibility" title={t(P['ui.playground.accessibility'])}><p>{t(P['ui.playground.keyboard_controls_labelled_regions_and_reduced_motion_support'])}</p></AccordionItem></Accordion></section>

  <section><h5>{t(P['ui.playground.agent_confirm'])}</h5><div class="smrt-feedback-preview__interaction-row" data-smrt-part="row"><Button size="sm" onclick={() => askPerson()}>{t(P['ui.playground.agent_confirm_ask'])}</Button><Button size="sm" variant="secondary" onclick={() => askPerson(40)}>{t(P['ui.playground.agent_confirm_ask_long'])}</Button><Button size="sm" variant="secondary" onclick={askAndClickByScript}>{t(P['ui.playground.agent_confirm_script_click'])}</Button><output>{answer ? t(P[`ui.playground.agent_confirm_${answer}`]) : ''}</output></div><ConfirmGate bind:this={gate} /></section>

  <div class="smrt-feedback-preview__slider" data-smrt-part="body"><label for="progress-demo">{t(P['ui.playground.progress_value'])}<output>{progress}%</output></label><input id="progress-demo" type="range" min="0" max="100" bind:value={progress} /></div>
  <ToastViewport {toaster} />
  <Drawer bind:open={drawerOpen} title={t(P['ui.playground.workspace_details'])}><p>{t(P['ui.playground.drawers_share_the_modal_focus_and_dismissal_contract'])}</p>{#snippet footer()}<Button onclick={() => drawerOpen = false}>{t(P['ui.playground.done'])}</Button>{/snippet}</Drawer>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-feedback-preview__root {
    display: grid;
    gap: var(--smrt-spacing-6);
  }
  header, .smrt-feedback-preview__actions, .smrt-feedback-preview__interaction-row {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-3);
  }
  header {
    justify-content: space-between;
    padding-bottom: var(--smrt-spacing-4);
  }
  h4, h5, p {
    margin: 0;
  }
  h5 {
    margin-bottom: var(--smrt-spacing-3);
  }
  .smrt-feedback-preview__stack {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-feedback-preview__progress-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--smrt-spacing-5);
    align-items: center;
  }
  .smrt-feedback-preview__progress-grid > div {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-feedback-preview__interaction-row {
    flex-wrap: wrap;
    align-items: flex-start;
    margin-bottom: var(--smrt-spacing-3);
  }
  .smrt-feedback-preview__slider {
    display: grid;
    max-width: 24rem;
    gap: var(--smrt-spacing-2);
  }
  .smrt-feedback-preview__slider label {
    display: flex;
    justify-content: space-between;
  }
  @media (max-width: 760px) {
    header {
      align-items: flex-start;
      flex-direction: column;
    }
    .smrt-feedback-preview__progress-grid {
      grid-template-columns: 1fr;
    }
  }
}

@layer smrt.theme {
  .smrt-feedback-preview__root {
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
  .smrt-feedback-preview__eyebrow {
    color: var(--smrt-color-primary);
    font: var(--smrt-typography-label-small-font);
    letter-spacing: .1em;
    text-transform: uppercase;
  }
  .smrt-feedback-preview__progress-grid span, .smrt-feedback-preview__slider label {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
  }
  input {
    accent-color: var(--smrt-color-primary);
  }
}

</style>
