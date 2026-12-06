<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const { t: uiText } = useUIText();

import { Form, Input, Select, Textarea } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { ContentReviewPolicyData } from '../../mock-smrt-client';
import { M } from '../i18n.tools.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface Props {
  /** The review policy to edit, or an empty object for new. */
  policy?: Partial<ContentReviewPolicyData>;
  /** Fired when the user saves the policy configuration. */
  onSave: (policy: Partial<ContentReviewPolicyData>) => void;
  /** Fired when the user cancels editing. */
  onCancel?: () => void;
}

let { policy = {}, onSave, onCancel = undefined }: Props = $props();

function createDraft(sourcePolicy: Partial<ContentReviewPolicyData>) {
  return {
    key: sourcePolicy.key || '',
    label: sourcePolicy.label || '',
    kind: sourcePolicy.kind || 'custom',
    instructions: sourcePolicy.instructions || '',
    enabled: sourcePolicy.enabled ?? true,
  };
}

let draft = $state(createDraft({}));

$effect(() => {
  draft = createDraft(policy);
});

function handleSubmit() {
  onSave({
    ...policy,
    key: draft.key,
    label: draft.label,
    kind: draft.kind,
    instructions: draft.instructions,
    enabled: draft.enabled,
  });
}
</script>

<div class="smrt-content-governance-policy-editor__root" data-smrt-component="ContentGovernancePolicyEditor">
  <Form class="governance-editor" onsubmit={(event) => {
    event.preventDefault();
    handleSubmit();
  }}>
    <label>
      {uiText(L["content.content_governance_policy_editor.copy_1"])}
      <Input type="text" bind:value={draft.key} required />
    </label>
    <label>
      {uiText(L["content.content_governance_policy_editor.copy_2"])}
      <Input type="text" bind:value={draft.label} />
    </label>
    <label>
      {uiText(L["content.content_governance_policy_editor.copy_3"])}
      <Select bind:value={draft.kind}>
        <option value="facts">{uiText(L["content.content_governance_policy_editor.copy_4"])}</option>
        <option value="safety">{uiText(L["content.content_governance_policy_editor.copy_5"])}</option>
        <option value="custom">{uiText(L["content.content_governance_policy_editor.copy_6"])}</option>
      </Select>
    </label>
    <label>
      {uiText(L["content.content_governance_policy_editor.copy_7"])}
      <Textarea rows={4} bind:value={draft.instructions}></Textarea>
    </label>
    <label class="smrt-content-governance-policy-editor__checkbox" data-smrt-part="field">
      <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
      <input type="checkbox" bind:checked={draft.enabled} />
      {uiText(L["content.content_governance_policy_editor.copy_8"])}
    </label>
    <div class="smrt-content-governance-policy-editor__actions" data-smrt-part="actions">
      <Button variant="primary" type="submit">{t(M['content.governance_policy_editor.save_policy'])}</Button>
      {#if onCancel}
        <Button variant="secondary" type="button" onclick={() => onCancel?.()}>
          {uiText(L["content.content_governance_policy_editor.copy_9"])}
        </Button>
      {/if}
    </div>
  </Form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-governance-policy-editor__root :global(.governance-editor) {
    display: grid;
    gap: 0.75rem;
  }
  label {
    display: grid;
    gap: 0.35rem;
  }
  .smrt-content-governance-policy-editor__checkbox {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-content-governance-policy-editor__actions {
    display: flex;
    gap: 0.75rem;
  }
}

@layer smrt.theme {
  label {
    font-size: var(--smrt-typography-label-large-size, 0.9rem);
  }
}

</style>
