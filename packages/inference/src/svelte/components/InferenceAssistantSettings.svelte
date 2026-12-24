<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { LocalAutonomy } from '../../assistant-settings.js';
import { M } from '../i18n.js';

const { t } = useI18n();

/**
 * The assistant's ordinary settings (#5005): hand chat requests for
 * workflow-only changes to a workflow run, preview before applying, ask before
 * removals, and protect this computer from local AI tools. Every one is on
 * unless the owner turns it off. Turning protection off needs a second,
 * explicit confirmation. Presentational: the host saves through its own
 * owner-checked action.
 */
import type {
  InferenceAssistantSettingsChange,
  InferenceAssistantSettingsView,
} from '../types.js';

interface InferenceAssistantSettingsProps {
  view: InferenceAssistantSettingsView;
  busy: boolean;
  onSaveAssistant?: (change: InferenceAssistantSettingsChange) => void;
  onResetAssistant?: () => void;
}

const {
  view,
  busy,
  onSaveAssistant,
  onResetAssistant,
}: InferenceAssistantSettingsProps = $props();

const editable = $derived(view.editable && !!onSaveAssistant);
const protectedNow = $derived(view.settings.protectLocalCli !== false);
let protectOff = $state(false);

const autonomy = [
  ['graded', M['inference.interface.local_autonomy_graded']],
  ['ask', M['inference.interface.local_autonomy_ask']],
  ['records', M['inference.interface.local_autonomy_records']],
  ['full', M['inference.interface.local_autonomy_full']],
] as const satisfies readonly (readonly [LocalAutonomy, unknown])[];
const grades = {
  strong: M['inference.interface.local_grade_strong'],
  good: M['inference.interface.local_grade_good'],
  basic: M['inference.interface.local_grade_basic'],
  ungraded: M['inference.interface.local_grade_ungraded'],
};

function save(event: SubmitEvent): void {
  event.preventDefault();
  if (!onSaveAssistant) return;
  const data = new FormData(event.currentTarget as HTMLFormElement);
  const protect = data.get('protectLocalCli') === 'on';
  // Kept when it is not on the page, because an online AI is chosen just now.
  const localAutonomy = (data.get('localAutonomy') ??
    view.settings.localAutonomy ??
    'graded') as LocalAutonomy;
  onSaveAssistant({
    settings: {
      escalateToWorkflow: data.get('escalateToWorkflow') === 'on',
      previewBeforeApply: data.get('previewBeforeApply') === 'on',
      requireRemovalApproval: data.get('requireRemovalApproval') === 'on',
      protectLocalCli: protect,
      ...(localAutonomy === 'graded' ? {} : { localAutonomy }),
    },
    ...(!protect && protectedNow
      ? { confirmUnprotectedCli: data.get('confirmUnprotectedCli') === 'on' }
      : {}),
  });
}
</script>

<div class="smrt-inference-assistant-settings__root" data-testid="inference-assistant" data-smrt-component="InferenceAssistantSettings">
  <form class="smrt-inference-assistant-settings__form" data-smrt-part="field" onsubmit={save} data-testid="inference-assistant-form">
    <label>
      <input type="checkbox" name="escalateToWorkflow" checked={view.settings.escalateToWorkflow !== false} disabled={!editable || busy} />
      {t(M["inference.interface.hand_changes_to_the_app_s_structure_to_a_workflow_run"])}
    </label>
    <label>
      <input type="checkbox" name="previewBeforeApply" checked={view.settings.previewBeforeApply !== false} disabled={!editable || busy} />
      {t(M["inference.interface.preview_a_workflow_run_s_changes_before_applying_them"])}
    </label>
    <label>
      <input type="checkbox" name="requireRemovalApproval" checked={view.settings.requireRemovalApproval !== false} disabled={!editable || busy} />
      {t(M["inference.interface.ask_before_deleting_or_removing"])}
    </label>
    <p class="smrt-inference-assistant-settings__hint" data-smrt-part="description">
      {t(M["inference.interface.applies_to_chat_in_this_app_deleted_records_cannot_be_restored_requests_from_outside_this_app_and_permanent_purges_always_need_owner_approval"])}
    </p>
    {#if view.localGrade}
      <label>
        {t(M['inference.interface.local_autonomy'])}
        <select name="localAutonomy" value={view.settings.localAutonomy ?? 'graded'} disabled={!editable || busy} aria-describedby="inference-local-autonomy-hint">
          {#each autonomy as [value, label] (value)}
            <option {value}>{t(label)}</option>
          {/each}
        </select>
      </label>
      <p id="inference-local-autonomy-hint" class="smrt-inference-assistant-settings__hint" data-smrt-part="description" data-testid="inference-local-grade">
        {t(grades[view.localGrade])}
        {t(M['inference.interface.local_autonomy_hint'])}
      </p>
    {/if}
    <label>
      <input
        type="checkbox"
        name="protectLocalCli"
        checked={protectedNow}
        disabled={!editable || busy}
        onchange={(event) => (protectOff = !event.currentTarget.checked)}
      />
      {t(M["inference.interface.protect_this_computer_from_local_ai_tools"])}
    </label>
    <p class="smrt-inference-assistant-settings__hint" data-smrt-part="description">
      {t(M["inference.interface.when_on_claude_code_and_codex_use_the_app_s_protected_tool_setup_when_off_they_can_use_their_own_tools_settings_and_plugins_in_the_app_s_data_folder"])}
    </p>
    {#if protectOff && protectedNow}
      <p class="smrt-inference-assistant-settings__warning" data-smrt-part="message" role="alert">
        {t(M["inference.interface.a_chat_message_in_this_app_can_then_run_commands_and_change_files_on_this_computer_including_this_app_s_own_data_without_asking_you_first"])}
      </p>
      <label>
        <input type="checkbox" name="confirmUnprotectedCli" disabled={busy} data-testid="inference-assistant-confirm" />
        {t(M["inference.interface.i_understand_turn_off_local_ai_protection"])}
      </label>
    {/if}
    {#if editable}
      <button type="submit" disabled={busy}>{t(M["inference.interface.save_assistant_settings"])}</button>
      {#if onResetAssistant}
        <button type="button" disabled={busy} onclick={() => onResetAssistant?.()}>{t(M["inference.interface.reset_to_defaults"])}</button>
      {/if}
    {/if}
  </form>
</div>
