<script lang="ts">
import { useI18n as useUIText } from '../i18n-context.js';
import { contentTokenText } from '../interface-text.js';

const localeStore = useUIText();

import { L } from '../i18n.remaining.js';

const { t: uiText } = useUIText();

import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import {
  type ContentGovernanceAssignmentData,
  type ContentGovernanceDefinitionsData,
  type ContentGovernanceProfileData,
  type ContentReviewPolicyData,
  createClient,
} from '../../mock-smrt-client';
import { normalizeApiBaseUrl } from '../api';
import type { ContentGovernanceManagerClient } from '../governance-manager-client';
import { M } from '../i18n.tools.js';
import { useI18n } from '../i18n-context.js';
import ContentGovernanceAssignmentEditor from './ContentGovernanceAssignmentEditor.svelte';
import ContentGovernancePolicyEditor from './ContentGovernancePolicyEditor.svelte';
import ContentGovernanceProfileEditor from './ContentGovernanceProfileEditor.svelte';

type EditMode = 'policy' | 'profile' | 'assignment' | null;

export interface Props {
  /** Base URL for API requests to load and save governance definitions. */
  apiBaseUrl?: string;
  /** Custom client instance for governance operations, or auto-created if omitted. */
  client?: ContentGovernanceManagerClient;
  /** Fired when governance policies or profiles are loaded or changed. */
  onChange?: (definitions: ContentGovernanceDefinitionsData | null) => void;
}

let {
  apiBaseUrl = '/api/v1',
  client = undefined,
  onChange = undefined,
}: Props = $props();

const { t } = useI18n();

const governanceClient = $derived(
  client ?? createClient(normalizeApiBaseUrl(apiBaseUrl)),
);

let definitions = $state<ContentGovernanceDefinitionsData | null>(null);
let loading = $state(true);
let error = $state<string | null>(null);
let editMode = $state<EditMode>(null);
let editingPolicy = $state<ContentReviewPolicyData | null>(null);
let editingProfile = $state<ContentGovernanceProfileData | null>(null);
let editingAssignment = $state<ContentGovernanceAssignmentData | null>(null);

onMount(async () => {
  await loadDefinitions();
});

async function loadDefinitions() {
  loading = true;
  error = null;

  try {
    const response = await governanceClient.contents.getGovernanceDefinitions();
    definitions = response.data;
    onChange?.(response.data);
  } catch (err) {
    error =
      (err instanceof Error ? err.message : '') ||
      L['content.content_governance_manager.dynamic_1'];
  } finally {
    loading = false;
  }
}

async function savePolicy(policy: Partial<ContentReviewPolicyData>) {
  if (editingPolicy?.id) {
    await governanceClient.contentGovernancePolicies.update(
      editingPolicy.id,
      policy,
    );
  } else {
    await governanceClient.contentGovernancePolicies.create(policy);
  }

  editMode = null;
  editingPolicy = null;
  await loadDefinitions();
}

async function saveProfile(profile: Partial<ContentGovernanceProfileData>) {
  if (editingProfile?.id) {
    await governanceClient.contentGovernanceProfiles.update(
      editingProfile.id,
      profile,
    );
  } else {
    await governanceClient.contentGovernanceProfiles.create(profile);
  }

  editMode = null;
  editingProfile = null;
  await loadDefinitions();
}

async function saveAssignment(
  assignment: Partial<ContentGovernanceAssignmentData>,
) {
  if (editingAssignment?.id) {
    await governanceClient.contentGovernanceAssignments.update(
      editingAssignment.id,
      assignment,
    );
  } else {
    await governanceClient.contentGovernanceAssignments.create(assignment);
  }

  editMode = null;
  editingAssignment = null;
  await loadDefinitions();
}

async function deletePolicy(id?: string) {
  if (!id) return;
  await governanceClient.contentGovernancePolicies.delete(id);
  await loadDefinitions();
}

async function deleteProfile(id?: string) {
  if (!id) return;
  await governanceClient.contentGovernanceProfiles.delete(id);
  await loadDefinitions();
}

async function deleteAssignment(id?: string) {
  if (!id) return;
  await governanceClient.contentGovernanceAssignments.delete(id);
  await loadDefinitions();
}

function cancelEditing() {
  editMode = null;
  editingPolicy = null;
  editingProfile = null;
  editingAssignment = null;
}
</script>

<div class="smrt-content-governance-manager__root" data-smrt-component="ContentGovernanceManager">
  <div class="smrt-content-governance-manager__header" data-smrt-part="header">
    <div>
      <h3>{t(M['content.governance_manager.content_governance'])}</h3>
      <p>{t(M['content.governance_manager.manage_governed_content'])}</p>
    </div>
    <Button variant="secondary" type="button" onclick={() => void loadDefinitions()}>
      {uiText(L["content.content_governance_manager.copy_1"])}
    </Button>
  </div>

  {#if loading}
    <p>{t(M['content.governance_manager.loading_governance_definitions'])}</p>
  {:else if error}
    <p class="smrt-content-governance-manager__error" data-smrt-part="error">{uiText(error)}</p>
  {:else if definitions}
    <div class="smrt-content-governance-manager__grid" data-smrt-part="grid">
      <section>
        <div class="smrt-content-governance-manager__section-header" data-smrt-part="header">
          <h4>{uiText(L["content.content_governance_manager.copy_2"])}</h4>
          <Button variant="primary" type="button" onclick={() => {
            editMode = 'policy';
            editingPolicy = null;
          }}>
            {t(M['content.governance_manager.add_policy'])}
          </Button>
        </div>
        {#if editMode === 'policy'}
          {#key editingPolicy?.id ?? editingPolicy?.key ?? 'new-policy'}
            <ContentGovernancePolicyEditor
              policy={editingPolicy || {}}
              onSave={savePolicy}
              onCancel={cancelEditing}
            />
          {/key}
        {/if}
        <div class="smrt-content-governance-manager__list" data-smrt-part="list">
          {#each definitions.effective.policies as policy (policy.key)}
            <article class="smrt-content-governance-manager__card" data-smrt-part="item">
              <div>
                <strong>{policy.label}</strong>
                <span>{policy.key} · {contentTokenText(policy.kind, uiText)}</span>
              </div>
              <div class="smrt-content-governance-manager__actions" data-smrt-part="actions">
                <Button variant="secondary" type="button" onclick={() => {
                  editMode = 'policy';
                  editingPolicy = policy;
                }}>
                  {uiText(L["content.content_governance_manager.copy_3"])}
                </Button>
                {#if definitions.persisted.policies.some((item) => item.key === policy.key)}
                  <Button variant="danger" type="button" onclick={() => void deletePolicy(policy.id)}>
                    {t(M['content.governance_manager.delete_override'])}
                  </Button>
                {/if}
              </div>
            </article>
          {/each}
        </div>
      </section>

      <section>
        <div class="smrt-content-governance-manager__section-header" data-smrt-part="header">
          <h4>{uiText(L["content.content_governance_manager.copy_4"])}</h4>
          <Button variant="primary" type="button" onclick={() => {
            editMode = 'profile';
            editingProfile = null;
          }}>
            {t(M['content.governance_manager.add_profile'])}
          </Button>
        </div>
        {#if editMode === 'profile'}
          {#key editingProfile?.id ?? editingProfile?.key ?? 'new-profile'}
            <ContentGovernanceProfileEditor
              profile={editingProfile || {}}
              policies={definitions.effective.policies}
              onSave={saveProfile}
              onCancel={cancelEditing}
            />
          {/key}
        {/if}
        <div class="smrt-content-governance-manager__list" data-smrt-part="list">
          {#each definitions.effective.profiles as profile (profile.key)}
            <article class="smrt-content-governance-manager__card" data-smrt-part="item">
              <div>
                <strong>{profile.label}</strong>
                <span>{profile.key} · {localeStore.number(profile.requirements.length)} {uiText(L["content.content_governance_manager.copy_5"])}</span>
              </div>
              <div class="smrt-content-governance-manager__actions" data-smrt-part="actions">
                <Button variant="secondary" type="button" onclick={() => {
                  editMode = 'profile';
                  editingProfile = profile;
                }}>
                  {uiText(L["content.content_governance_manager.copy_6"])}
                </Button>
                {#if definitions.persisted.profiles.some((item) => item.key === profile.key)}
                  <Button variant="danger" type="button" onclick={() => void deleteProfile(profile.id)}>
                    {t(M['content.governance_manager.delete_override'])}
                  </Button>
                {/if}
              </div>
            </article>
          {/each}
        </div>
      </section>

      <section>
        <div class="smrt-content-governance-manager__section-header" data-smrt-part="header">
          <h4>{uiText(L["content.content_governance_manager.copy_7"])}</h4>
          <Button variant="primary" type="button" onclick={() => {
            editMode = 'assignment';
            editingAssignment = null;
          }}>
            {t(M['content.governance_manager.add_assignment'])}
          </Button>
        </div>
        {#if editMode === 'assignment'}
          {#key editingAssignment?.id ?? editingAssignment?.key ?? 'new-assignment'}
            <ContentGovernanceAssignmentEditor
              assignment={editingAssignment || {}}
              profiles={definitions.effective.profiles}
              onSave={saveAssignment}
              onCancel={cancelEditing}
            />
          {/key}
        {/if}
        <div class="smrt-content-governance-manager__list" data-smrt-part="list">
          {#each definitions.effective.assignments as assignment (assignment.key)}
            <article class="smrt-content-governance-manager__card" data-smrt-part="item">
              <div>
                <strong>{assignment.label || assignment.contentType}</strong>
                <span>
                  {assignment.contentType}
                  {assignment.contentVariant ? ` · ${assignment.contentVariant}` : ''}
                </span>
              </div>
              <div class="smrt-content-governance-manager__actions" data-smrt-part="actions">
                <Button variant="secondary" type="button" onclick={() => {
                  editMode = 'assignment';
                  editingAssignment = assignment;
                }}>
                  {uiText(L["content.content_governance_manager.copy_8"])}
                </Button>
                {#if assignment.id}
                  <Button variant="danger" type="button" onclick={() => void deleteAssignment(assignment.id)}>
                    {uiText(L["content.content_governance_manager.copy_9"])}
                  </Button>
                {/if}
              </div>
            </article>
          {/each}
        </div>
      </section>
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-governance-manager__root {
    display: grid;
    gap: 1rem;
  }
  .smrt-content-governance-manager__header,
  .smrt-content-governance-manager__section-header,
  .smrt-content-governance-manager__actions {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .smrt-content-governance-manager__grid {
    display: grid;
    gap: 1rem;
  }
  .smrt-content-governance-manager__list {
    display: grid;
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
  .smrt-content-governance-manager__card {
    padding: 0.85rem;
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .smrt-content-governance-manager__card div:first-child {
    display: grid;
    gap: 0.35rem;
  }
}

@layer smrt.theme {
  .smrt-content-governance-manager__card {
    border: var(--smrt-hairline);
    border-radius: 0.75rem;
  }
  .smrt-content-governance-manager__error {
    color: var(--smrt-color-error);
  }
}

</style>
