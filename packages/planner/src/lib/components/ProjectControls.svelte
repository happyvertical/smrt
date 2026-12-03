<script lang="ts">
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { Button } from '@happyvertical/smrt-ui';
import { Alert, ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { Switch } from '@happyvertical/smrt-ui/forms';
import { tick } from 'svelte';
import type { BrowserAssistantTransport } from '../assistant/transport.ts';
import { useDataSource } from '../data/context.ts';
import type { PlannerController } from '../planner/commands/index.ts';
import { plannerController } from '../planner/instance.ts';
import type { PlannerProjectPersistence } from '../planner/types.ts';
import {
  resetWorkspace,
  workspacePersistence,
} from '../planner/workspace.svelte.ts';

interface Props {
  controller?: PlannerController;
  nativeAssistant?: BrowserAssistantTransport;
  onreset?: () => void;
  resetDisabledReason?: string;
  resetOnly?: boolean;
  projectPersistence?: PlannerProjectPersistence | null;
}
let {
  controller = plannerController,
  nativeAssistant,
  onreset,
  resetDisabledReason,
  resetOnly = false,
  projectPersistence = workspacePersistence,
}: Props = $props();
const dataSource = useDataSource();
let confirming = $state(false);
let recovering = $state(false);
let error = $state<PlannerDisplayMessage>('');
let notice = $state<PlannerDisplayMessage>('');
let remembering = $derived(projectPersistence?.remembering ?? false);

function remember(value: boolean) {
  error = projectPersistence?.setRemember(value)
    ? ''
    : {
        key: M[
          'planner.copy.your_storage_preference_could_not_be_changed_your_exist_42a4b5'
        ],
      };
}
function reset() {
  confirming = false;
  if (resetDisabledReason) return;
  error = '';
  if (!resetWorkspace({ controller, dataSource, nativeAssistant, onreset })) {
    error = {
      key: M[
        'planner.copy.the_project_could_not_be_fully_reset_please_try_again_04335c'
      ],
    };
    return;
  }
  notice = {
    key: M[
      'planner.copy.project_reset_start_a_new_plan_whenever_you_are_ready_a98a8e'
    ],
  };
}
function recover() {
  recovering = false;
  if (resetDisabledReason) return;
  if (!projectPersistence?.recover()) {
    error = {
      key: M[
        'planner.copy.the_previous_plan_could_not_be_recovered_its_saved_copy_9ee082'
      ],
    };
    return;
  }
  location.reload();
}
function discard() {
  error = projectPersistence?.discardRecovery()
    ? ''
    : {
        key: M[
          'planner.copy.the_previous_saved_copy_could_not_be_removed_please_try_1a5bfc'
        ],
      };
}
</script>

<section class="smrt-project-controls__root" aria-label={i18n.t(M["planner.copy.project_985959"])} data-smrt-component="ProjectControls">
  {#if !resetOnly && projectPersistence}
    <h2>{i18n.t(M["planner.copy.project_985959"])}</h2>
    <p class="smrt-project-controls__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.your_plan_sample_records_and_settings_stay_in_this_brow_9a50e6"])}</p>
    <Switch
      label={i18n.t(M["planner.copy.remember_this_plan_bef2b5"])}
      bind:checked={remembering}
      onchange={async (event) => {
        const input = event.currentTarget;
        remember(input.checked);
        await tick();
        remembering = projectPersistence?.remembering ?? false;
        input.checked = remembering;
      }}
    />
    <p class="smrt-project-controls__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.remembering_keeps_your_cookbook_sample_records_and_sett_f4b40c"])}</p>
    {#if projectPersistence?.recoveryAvailable}
      <Alert variant="info" title={i18n.t(M["planner.copy.previous_saved_plan_available_270148"])}>
        {i18n.t(M["planner.copy.an_earlier_project_has_been_kept_as_a_recovery_copy_of__3c0cf6"])}
      </Alert>
      <div class="smrt-project-controls__actions" data-smrt-part="actions">
        <Button variant="secondary" onclick={() => (recovering = true)} disabled={!!resetDisabledReason}>{i18n.t(M["planner.copy.recover_previous_plan_3f6499"])}</Button>
        <Button variant="ghost" onclick={discard}>{i18n.t(M["planner.copy.discard_saved_copy_713031"])}</Button>
      </div>
    {/if}
  {/if}
  <div class="smrt-project-controls__actions" data-smrt-part="actions">
    <Button variant="ghost" disabled={!!resetDisabledReason} onclick={() => (confirming = true)}>{i18n.t(M["planner.copy.reset_project_b81442"])}</Button>
  </div>
  {#if resetDisabledReason}<p class="smrt-project-controls__meta" data-smrt-part="meta" role="status">{resetDisabledReason}</p>{/if}
  {#if error}<Alert variant="error" title={i18n.t(M["planner.copy.project_action_could_not_finish_750883"])}>{i18n.message(error)}</Alert>{/if}
  {#if notice}<p role="status">{i18n.message(notice)}</p>{/if}
</section>

<ConfirmDialog
  open={recovering}
  title={i18n.t(M["planner.copy.recover_the_previous_plan_c1c93a"])}
  message={i18n.t(M["planner.copy.recovering_replaces_this_project_with_its_previous_cook_2d0730"])}
  confirmLabel={i18n.t(M["planner.copy.recover_plan_0c761a"])}
  destructive
  onconfirm={recover}
  oncancel={() => (recovering = false)}
/>

<ConfirmDialog
  open={confirming}
  title={i18n.t(M["planner.copy.reset_this_project_e33154"])}
  message={i18n.t(M["planner.copy.this_clears_your_plan_conversation_sample_records_manua_2d6ccc"])}
  confirmLabel={i18n.t(M["planner.copy.reset_project_b81442"])}
  destructive
  onconfirm={reset}
  oncancel={() => (confirming = false)}
/>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-controls__root {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  h2, p {
    margin: 0;
  }
  .smrt-project-controls__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-project-controls__meta {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
