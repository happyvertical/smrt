<script lang="ts">
import { useI18n as useUIText } from '../i18n-context.js';
import { contentTokenText } from '../interface-text.js';

const localeStore = useUIText();

import { L } from '../i18n.remaining.js';

const { t: uiText } = useUIText();

import { Form, Input, Select, Textarea } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { ContentContributionData } from '../../mock-smrt-client';
import { M } from '../i18n.contribution.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface Props {
  /** List of contributions pending review. */
  contributions?: ContentContributionData[];
  /** ID of the contribution currently selected for review. */
  selectedId?: string | null;
  /** Message shown when the contributions list is empty. */
  emptyMessage?: string;
  /** URL for workflow form submission to handle approve/reject server-side. */
  workflowFormAction?: string;
  /** Fired when the user selects a contribution from the list. */
  onSelect?: (contribution: ContentContributionData) => void;
  /** Fired when the user approves a contribution and optionally promotes it. */
  onApprove?: (
    contribution: ContentContributionData,
    options: { targetStatus: 'draft' | 'review'; note: string },
  ) => void;
  /** Fired when the user requests changes to a contribution. */
  onRequestChanges?: (
    contribution: ContentContributionData,
    options: { note: string },
  ) => void;
  /** Fired when the user rejects a contribution. */
  onReject?: (
    contribution: ContentContributionData,
    options: { note: string },
  ) => void;
}

let {
  contributions = [],
  selectedId = null,
  emptyMessage: emptyMessageProp,
  workflowFormAction = undefined,
  onSelect = undefined,
  onApprove = undefined,
  onRequestChanges = undefined,
  onReject = undefined,
}: Props = $props();

const emptyMessage = $derived(
  emptyMessageProp ?? uiText(L['content.content_contribution_inbox.dynamic_1']),
);

let note = $state('');
let targetStatus = $state<'draft' | 'review'>('draft');
const workflowIntents = ['approve', 'request-changes', 'reject'] as const;
type WorkflowIntent = (typeof workflowIntents)[number];

const selectedContribution = $derived(
  contributions.find((item) => item.id === selectedId) ||
    contributions[0] ||
    null,
);
const canSubmitWorkflow = $derived(
  !workflowFormAction || Boolean(selectedContribution?.id),
);

function workflowStatus(
  contribution: ContentContributionData | null | undefined,
) {
  return contribution?.status || 'submitted';
}

function approveActionLabel(contribution: ContentContributionData) {
  return workflowStatus(contribution) === 'approved'
    ? uiText(L['content.content_contribution_inbox.dynamic_2'])
    : uiText(L['content.content_contribution_inbox.dynamic_3']);
}

function isWorkflowIntent(
  intent: string | undefined,
): intent is WorkflowIntent {
  return workflowIntents.includes(intent as WorkflowIntent);
}

function handleWorkflowSubmit(event: SubmitEvent) {
  const submitter = event.submitter as HTMLButtonElement | null;
  const intent = submitter?.value;
  const hasNativeWorkflowTarget =
    Boolean(workflowFormAction) &&
    Boolean(selectedContribution?.id) &&
    isWorkflowIntent(intent);
  const shouldHandleWithCallback =
    Boolean(selectedContribution) &&
    ((intent === 'approve' && Boolean(onApprove)) ||
      (intent === 'request-changes' && Boolean(onRequestChanges)) ||
      (intent === 'reject' && Boolean(onReject)));

  if (!hasNativeWorkflowTarget || shouldHandleWithCallback) {
    event.preventDefault();
  }

  if (intent === 'approve' && onApprove && selectedContribution) {
    onApprove(selectedContribution, {
      targetStatus,
      note,
    });
    return;
  }

  if (
    intent === 'request-changes' &&
    onRequestChanges &&
    selectedContribution
  ) {
    onRequestChanges(selectedContribution, {
      note,
    });
    return;
  }

  if (intent === 'reject' && onReject && selectedContribution) {
    onReject(selectedContribution, {
      note,
    });
  }
}

$effect(() => {
  note = selectedContribution?.editorNotes || '';
  targetStatus = 'draft';
});
</script>

<section class="smrt-content-contribution-inbox__root" data-smrt-component="ContentContributionInbox">
  <header class="smrt-content-contribution-inbox__header" data-smrt-part="header">
    <div>
      <h3>{t(M['content.contribution_inbox.heading'])}</h3>
      <p>{t(M['content.contribution_inbox.intro'])}</p>
    </div>
    <span class="smrt-content-contribution-inbox__pill" data-smrt-part="badge">{localeStore.number(contributions.length)}</span>
  </header>

  {#if contributions.length === 0}
    <p class="smrt-content-contribution-inbox__empty" data-smrt-part="empty">{emptyMessage}</p>
  {:else}
    <div class="smrt-content-contribution-inbox__layout" data-smrt-part="body">
      <div class="smrt-content-contribution-inbox__list" data-smrt-part="list">
        {#each contributions as contribution (contribution.id)}
          <!-- raw-primitive-allow: large pressable selection card wrapping a title and metadata with a selected state -->
          <button
            type="button"
            class:smrt-content-contribution-inbox__selected={selectedContribution?.id === contribution.id}
            data-smrt-part="item"
            onclick={() => onSelect?.(contribution)}
          >
            <strong>{contribution.title || contribution.contributionTypeKey || uiText(L["content.content_contribution_inbox.dynamic_4"])}</strong>
            <span>{contribution.contributorName || contribution.contributorEmail || uiText(L["content.content_contribution_inbox.dynamic_5"])}</span>
            <span class="smrt-content-contribution-inbox__pill" data-smrt-part="badge">{contentTokenText(workflowStatus(contribution), uiText)}</span>
          </button>
        {/each}
      </div>

      {#if selectedContribution}
        <article class="smrt-content-contribution-inbox__detail" data-smrt-part="panel">
          <header>
            <div>
              <h4>{selectedContribution.title || uiText(L["content.content_contribution_inbox.dynamic_6"])}</h4>
              <p>{selectedContribution.contributorName || selectedContribution.contributorEmail || uiText(L["content.content_contribution_inbox.dynamic_7"])}</p>
            </div>
            <span class="smrt-content-contribution-inbox__pill" data-smrt-part="badge">{contentTokenText(workflowStatus(selectedContribution), uiText)}</span>
          </header>

          {#if selectedContribution.body}
            <div class="smrt-content-contribution-inbox__preview" data-smrt-part="panel">
              {selectedContribution.body}
            </div>
          {/if}

          <dl>
            <div>
              <dt>{uiText(L["content.content_contribution_inbox.copy_1"])}</dt>
              <dd>{selectedContribution.contributionTypeKey || uiText(L['content.interface.not_available'])}</dd>
            </div>
            <div>
              <dt>{uiText(L["content.content_contribution_inbox.copy_2"])}</dt>
              <dd>{localeStore.number(selectedContribution.revisionCount || 0)}</dd>
            </div>
            <div>
              <dt>{t(M['content.contribution_inbox.promoted_content'])}</dt>
              <dd>{selectedContribution.promotedContentId || uiText(L["content.content_contribution_inbox.dynamic_8"])}</dd>
            </div>
            {#if selectedContribution.intakeDecision}
              <div>
                <dt>{t(M['content.contribution_inbox.intake_decision'])}</dt>
                <dd>{contentTokenText(selectedContribution.intakeDecision, uiText)}</dd>
              </div>
            {/if}
          </dl>

          <Form
            method="post"
            action={workflowFormAction}
            preventDefault={false}
            onsubmit={handleWorkflowSubmit}
          >
            {#if selectedContribution.id}
              <Input type="hidden" name="contributionId" value={selectedContribution.id} />
            {/if}

            <label>
              {t(M['content.contribution_inbox.editorial_note'])}
              <Textarea name="editorNote" bind:value={note} rows={4}></Textarea>
            </label>

            <div class="smrt-content-contribution-inbox__actions" data-smrt-part="actions">
              {#if onApprove || workflowFormAction}
                <label class="smrt-content-contribution-inbox__inline" data-smrt-part="field">
                  {t(M['content.contribution_inbox.promote_to'])}
                  <Select name="targetStatus" bind:value={targetStatus}>
                    <option value="draft">{uiText(L["content.content_contribution_inbox.copy_3"])}</option>
                    <option value="review">{uiText(L["content.content_contribution_inbox.copy_4"])}</option>
                  </Select>
                </label>
                <Button
                  variant="primary"
                  type="submit"
                  name="intent"
                  value="approve"
                  disabled={!canSubmitWorkflow}
                >
                  {approveActionLabel(selectedContribution)}
                </Button>
              {/if}

              {#if onRequestChanges || workflowFormAction}
                <Button
                  variant="secondary"
                  type="submit"
                  name="intent"
                  value="request-changes"
                  disabled={!canSubmitWorkflow}
                >
                  {t(M['content.contribution_inbox.request_changes'])}
                </Button>
              {/if}

              {#if onReject || workflowFormAction}
                <Button
                  variant="danger"
                  type="submit"
                  name="intent"
                  value="reject"
                  disabled={!canSubmitWorkflow}
                >
                  {uiText(L["content.content_contribution_inbox.copy_5"])}
                </Button>
              {/if}
            </div>
          </Form>
        </article>
      {/if}
    </div>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-contribution-inbox__root,
  .smrt-content-contribution-inbox__header,
  .smrt-content-contribution-inbox__layout,
  .smrt-content-contribution-inbox__detail,
  .smrt-content-contribution-inbox__detail :global([data-smrt-component="Form"]) {
    display: grid;
    gap: 1rem;
  }
  .smrt-content-contribution-inbox__layout {
    grid-template-columns: minmax(14rem, 20rem) minmax(0, 1fr);
  }
  .smrt-content-contribution-inbox__list {
    display: grid;
    gap: 0.5rem;
  }
  .smrt-content-contribution-inbox__list button,
  .smrt-content-contribution-inbox__detail {
    padding: 0.85rem;
  }
  .smrt-content-contribution-inbox__list button {
    display: grid;
    gap: 0.35rem;
  }
  .smrt-content-contribution-inbox__preview {
    padding: 0.85rem;
    white-space: pre-wrap;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
  }
  .smrt-content-contribution-inbox__actions,
  .smrt-content-contribution-inbox__inline {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .smrt-content-contribution-inbox__pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.75rem;
    padding: 0.15rem 0.5rem;
  }
  @media (max-width: 720px) {
    .smrt-content-contribution-inbox__layout {
      grid-template-columns: 1fr;
    }
  }
}

@layer smrt.theme {
  .smrt-content-contribution-inbox__list button,
  .smrt-content-contribution-inbox__detail {
    border: var(--smrt-hairline);
    border-radius: 0.75rem;
    background: var(--smrt-color-surface);
  }
  .smrt-content-contribution-inbox__list button {
    text-align: left;
  }
  .smrt-content-contribution-inbox__list button.smrt-content-contribution-inbox__selected {
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 1px var(--smrt-color-primary);
  }
  .smrt-content-contribution-inbox__preview {
    border-radius: 0.75rem;
    background: var(--smrt-color-surface-container);
  }
  .smrt-content-contribution-inbox__pill {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary-container);
  }
}

</style>
