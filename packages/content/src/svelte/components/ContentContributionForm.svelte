<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const { t: uiText } = useUIText();

import { Form, Input, Select, Textarea } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  ContentContributionData,
  ContentContributionTypeData,
} from '../../mock-smrt-client';
import { M } from '../i18n.contribution.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface ContentContributionFormSubmitData {
  typeKey: string;
  contributorEmail?: string;
  contributorName?: string;
  title: string;
  description: string;
  body: string;
  files: File[];
}

export interface Props {
  /** Available contribution types the user can select from. */
  types?: ContentContributionTypeData[];
  /** Initial form values to populate the fields. */
  initial?: Partial<ContentContributionData>;
  /** Show email and name fields for the contributor. */
  showContributorFields?: boolean;
  /** Text label for the submit button. */
  submitLabel?: string;
  /** URL for form submission if not using onSubmit callback. */
  action?: string;
  /** Fired when the user submits the form with valid data. */
  onSubmit?: (payload: ContentContributionFormSubmitData) => void;
  /** Fired when the user cancels the form. */
  onCancel?: () => void;
}

let {
  types = [],
  initial = {},
  showContributorFields = true,
  submitLabel: submitLabelProp,
  action = undefined,
  onSubmit,
  onCancel = undefined,
}: Props = $props();

const submitLabel = $derived(
  submitLabelProp ?? uiText(L['content.content_contribution_form.dynamic_1']),
);

function createDraft(
  source: Partial<ContentContributionData>,
  availableTypes: ContentContributionTypeData[],
) {
  return {
    typeKey: source.contributionTypeKey || availableTypes[0]?.key || '',
    contributorEmail: source.contributorEmail || '',
    contributorName: source.contributorName || '',
    title: source.title || '',
    description: source.description || '',
    body: source.body || '',
    files: [] as File[],
  };
}

function getInitialSignature(source: Partial<ContentContributionData>) {
  return JSON.stringify({
    contributionTypeKey: source.contributionTypeKey || '',
    contributorEmail: source.contributorEmail || '',
    contributorName: source.contributorName || '',
    title: source.title || '',
    description: source.description || '',
    body: source.body || '',
  });
}

let draft = $state(createDraft({}, []));
let lastInitialSignature = $state('__unset__');

$effect(() => {
  const nextInitialSignature = getInitialSignature(initial);
  if (nextInitialSignature !== lastInitialSignature) {
    draft = createDraft(initial, types);
    lastInitialSignature = nextInitialSignature;
    return;
  }

  if (types.length === 0) {
    if (draft.typeKey) {
      draft.typeKey = '';
    }
    return;
  }

  const hasValidType = types.some((type) => type.key === draft.typeKey);
  if (!hasValidType) {
    draft.typeKey = types[0]?.key || '';
  }
});

const activeType = $derived(
  types.find((type) => type.key === draft.typeKey) || null,
);

function handleFileChange(event: Event) {
  const target = event.currentTarget as HTMLInputElement;
  draft.files = Array.from(target.files || []);
}

function handleSubmit(event: SubmitEvent) {
  if (!onSubmit) {
    if (!action?.trim()) {
      event.preventDefault();
    }
    return;
  }

  event.preventDefault();
  onSubmit({
    typeKey: draft.typeKey,
    contributorEmail: draft.contributorEmail || undefined,
    contributorName: draft.contributorName || undefined,
    title: draft.title,
    description: draft.description,
    body: draft.body,
    files: draft.files,
  });
}
</script>

<div class="smrt-content-contribution-form__root" data-smrt-component="ContentContributionForm">
  <Form
    class="contribution-form"
    method="post"
    enctype="multipart/form-data"
    {action}
    preventDefault={false}
    onsubmit={handleSubmit}
  >
    <h3>{t(M['content.contribution_form.heading'])}</h3>

    <label>
      {t(M['content.contribution_form.contribution_type'])}
      <Select name="typeKey" bind:value={draft.typeKey} required>
        {#each types.filter((type) => type.enabled !== false) as type (type.key)}
          <option value={type.key}>{type.label}</option>
        {/each}
      </Select>
    </label>

    {#if showContributorFields}
      <div class="smrt-content-contribution-form__grid" data-smrt-part="grid">
        <label>
          {uiText(L["content.content_contribution_form.copy_1"])}
          <Input name="contributorEmail" type="email" bind:value={draft.contributorEmail} required />
        </label>
        <label>
          {uiText(L["content.content_contribution_form.copy_2"])}
          <Input name="contributorName" type="text" bind:value={draft.contributorName} />
        </label>
      </div>
    {/if}

    <label>
      {uiText(L["content.content_contribution_form.copy_3"])}
      <Input name="title" type="text" bind:value={draft.title} />
    </label>

    <label>
      {uiText(L["content.content_contribution_form.copy_4"])}
      <Textarea name="description" bind:value={draft.description} rows={2}></Textarea>
    </label>

    <label>
      {uiText(L["content.content_contribution_form.copy_5"])}
      <Textarea name="body" bind:value={draft.body} rows={8}></Textarea>
    </label>

    {#if activeType?.allowFiles !== false}
      <label>
        {t(M['content.contribution_form.attach_files'])}
        <!-- raw-primitive-allow: native file input — the Input primitive binds value, which is invalid for type=file (throws InvalidStateError on the bind write-back) and renders a visible control; a file picker stays native -->
        <input
          name="files"
          type="file"
          multiple
          onchange={handleFileChange}
        />
      </label>
      {#if draft.files.length > 0}
        <div class="smrt-content-contribution-form__file-list" data-smrt-part="list">
          {#each draft.files as file (file.name + file.size)}
            <span>{file.name} ({Math.max(1, Math.round(file.size / 1024))} {uiText(L["content.content_contribution_form.copy_6"])}</span>
          {/each}
        </div>
      {/if}
    {/if}

    <div class="smrt-content-contribution-form__actions" data-smrt-part="actions">
      <Button variant="primary" type="submit">{submitLabel}</Button>
      {#if onCancel}
        <Button variant="secondary" type="button" onclick={() => onCancel?.()}>
          {uiText(L["content.content_contribution_form.copy_7"])}
        </Button>
      {/if}
    </div>
  </Form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-contribution-form__root :global(.contribution-form) {
    display: grid;
    gap: 0.85rem;
  }
  .smrt-content-contribution-form__grid {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  }
  label {
    display: grid;
    gap: 0.35rem;
  }
  .smrt-content-contribution-form__file-list {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .smrt-content-contribution-form__actions {
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
}

@layer smrt.theme {
  .smrt-content-contribution-form__file-list {
    font-size: var(--smrt-typography-body-medium-size, 0.9rem);
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
