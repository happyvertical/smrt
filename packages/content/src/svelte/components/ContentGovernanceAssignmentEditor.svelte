<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const { t: uiText } = useUIText();

import { Form, Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  ContentGovernanceAssignmentData,
  ContentGovernanceProfileData,
} from '../../mock-smrt-client';
import { M } from '../i18n.tools.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface Props {
  /** The governance assignment to edit, or an empty object for new. */
  assignment?: Partial<ContentGovernanceAssignmentData>;
  /** Available governance profiles to assign for publication and corrections. */
  profiles?: ContentGovernanceProfileData[];
  /** Fired when the user saves the assignment configuration. */
  onSave: (assignment: Partial<ContentGovernanceAssignmentData>) => void;
  /** Fired when the user cancels editing. */
  onCancel?: () => void;
}

let {
  assignment = {},
  profiles = [],
  onSave,
  onCancel = undefined,
}: Props = $props();

function resolveProfileKey(
  preferredKey: string | null | undefined,
  availableProfiles: ContentGovernanceProfileData[],
  fallbackKey?: string,
) {
  if (
    preferredKey &&
    availableProfiles.some((profile) => profile.key === preferredKey)
  ) {
    return preferredKey;
  }

  if (
    fallbackKey &&
    availableProfiles.some((profile) => profile.key === fallbackKey)
  ) {
    return fallbackKey;
  }

  return availableProfiles[0]?.key || '';
}

function createDraft(
  sourceAssignment: Partial<ContentGovernanceAssignmentData>,
  availableProfiles: ContentGovernanceProfileData[],
) {
  return {
    label: sourceAssignment.label || '',
    contentType: sourceAssignment.contentType || 'article',
    contentVariant: sourceAssignment.contentVariant || '',
    enabled: sourceAssignment.enabled ?? true,
    factLinkingEnabled: sourceAssignment.factLinkingEnabled ?? true,
    transparencyEnabled: sourceAssignment.transparencyEnabled ?? true,
    publicationProfileKey: resolveProfileKey(
      sourceAssignment.publicationProfileKey,
      availableProfiles,
      'publication',
    ),
    correctionProfileKey: resolveProfileKey(
      sourceAssignment.correctionProfileKey,
      availableProfiles,
      'correction',
    ),
    enforcePublishReadiness: sourceAssignment.enforcePublishReadiness ?? false,
    defaultFactRelationship:
      sourceAssignment.defaultFactRelationship || 'supports',
  };
}

let draft = $state(createDraft({}, []));

$effect(() => {
  draft = createDraft(assignment, profiles);
});

function handleSubmit() {
  onSave({
    ...assignment,
    label: draft.label,
    contentType: draft.contentType,
    contentVariant: draft.contentVariant || null,
    enabled: draft.enabled,
    factLinkingEnabled: draft.factLinkingEnabled,
    transparencyEnabled: draft.transparencyEnabled,
    publicationProfileKey: draft.publicationProfileKey || null,
    correctionProfileKey: draft.correctionProfileKey || null,
    enforcePublishReadiness: draft.enforcePublishReadiness,
    defaultFactRelationship: draft.defaultFactRelationship,
  });
}
</script>

<div class="smrt-content-governance-assignment-editor__root" data-smrt-component="ContentGovernanceAssignmentEditor">
  <Form class="governance-editor" onsubmit={(event) => {
    event.preventDefault();
    handleSubmit();
  }}>
    <label>
      {uiText(L["content.content_governance_assignment_editor.copy_1"])}
      <Input type="text" bind:value={draft.label} />
    </label>
    <label>
      {t(M['content.governance_assignment_editor.content_type'])}
      <Input type="text" bind:value={draft.contentType} required />
    </label>
    <label>
      {t(M['content.governance_assignment_editor.content_variant'])}
      <Input type="text" bind:value={draft.contentVariant} />
    </label>
    <label>
      {t(M['content.governance_assignment_editor.publication_profile'])}
      <Select bind:value={draft.publicationProfileKey}>
        <option value="" disabled={profiles.length > 0}>{t(M['content.governance_assignment_editor.select_a_profile'])}</option>
        {#each profiles as profile (profile.key)}
          <option value={profile.key}>{profile.label}</option>
        {/each}
      </Select>
    </label>
    <label>
      {t(M['content.governance_assignment_editor.correction_profile'])}
      <Select bind:value={draft.correctionProfileKey}>
        <option value="" disabled={profiles.length > 0}>{t(M['content.governance_assignment_editor.select_a_profile'])}</option>
        {#each profiles as profile (profile.key)}
          <option value={profile.key}>{profile.label}</option>
        {/each}
      </Select>
    </label>
    <label>
      {t(M['content.governance_assignment_editor.default_fact_relationship'])}
      <Select bind:value={draft.defaultFactRelationship}>
        <option value="supports">{uiText(L["content.content_governance_assignment_editor.copy_2"])}</option>
        <option value="referenced_in">{uiText(L["content.content_governance_assignment_editor.copy_3"])}</option>
        <option value="contradicts">{uiText(L["content.content_governance_assignment_editor.copy_4"])}</option>
        <option value="related">{uiText(L["content.content_governance_assignment_editor.copy_5"])}</option>
      </Select>
    </label>

    <div class="smrt-content-governance-assignment-editor__checkbox-grid" data-smrt-part="grid">
      <label class="smrt-content-governance-assignment-editor__checkbox" data-smrt-part="field">
        <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
        <input type="checkbox" bind:checked={draft.enabled} />
        {uiText(L["content.content_governance_assignment_editor.copy_6"])}
      </label>
      <label class="smrt-content-governance-assignment-editor__checkbox" data-smrt-part="field">
        <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
        <input type="checkbox" bind:checked={draft.factLinkingEnabled} />
        {t(M['content.governance_assignment_editor.fact_linking'])}
      </label>
      <label class="smrt-content-governance-assignment-editor__checkbox" data-smrt-part="field">
        <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
        <input type="checkbox" bind:checked={draft.transparencyEnabled} />
        {uiText(L["content.content_governance_assignment_editor.copy_7"])}
      </label>
      <label class="smrt-content-governance-assignment-editor__checkbox" data-smrt-part="field">
        <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
        <input type="checkbox" bind:checked={draft.enforcePublishReadiness} />
        {t(M['content.governance_assignment_editor.enforce_publish_readiness'])}
      </label>
    </div>

    <div class="smrt-content-governance-assignment-editor__actions" data-smrt-part="actions">
      <Button variant="primary" type="submit">{t(M['content.governance_assignment_editor.save_assignment'])}</Button>
      {#if onCancel}
        <Button variant="secondary" type="button" onclick={() => onCancel?.()}>
          {uiText(L["content.content_governance_assignment_editor.copy_8"])}
        </Button>
      {/if}
    </div>
  </Form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-governance-assignment-editor__root :global(.governance-editor) {
    display: grid;
    gap: 0.75rem;
  }
  label {
    display: grid;
    gap: 0.35rem;
  }
  .smrt-content-governance-assignment-editor__checkbox-grid,
  .smrt-content-governance-assignment-editor__actions {
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .smrt-content-governance-assignment-editor__checkbox {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
}

@layer smrt.theme {
  label {
    font-size: var(--smrt-typography-label-large-size, 0.9rem);
  }
}

</style>
