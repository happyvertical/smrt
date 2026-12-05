<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const { t: uiText } = useUIText();

import { Form, Input, Select, Textarea } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { ContentContributionTypeData } from '../../mock-smrt-client';
import { M } from '../i18n.contribution.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface Props {
  /** Available contribution types to edit and configure. */
  types?: ContentContributionTypeData[];
  /** Fired when the user saves changes to a contribution type. */
  onSave: (type: Partial<ContentContributionTypeData>) => void;
  /** Fired when the user deletes a contribution type. */
  onDelete?: (type: ContentContributionTypeData) => void;
}

let { types = [], onSave, onDelete = undefined }: Props = $props();

function createDraft(source: Partial<ContentContributionTypeData> = {}) {
  return {
    ...source,
    key: source.key || '',
    label: source.label || '',
    enabled: source.enabled ?? true,
    allowedChannels: source.allowedChannels || ['web'],
    allowText: source.allowText ?? true,
    allowFiles: source.allowFiles ?? false,
    allowEmptyText: source.allowEmptyText ?? false,
    intakeRules: {
      maxFiles: source.intakeRules?.maxFiles ?? '',
      maxTotalBytes: source.intakeRules?.maxTotalBytes ?? '',
      allowedMimePatterns: (source.intakeRules?.allowedMimePatterns || []).join(
        ', ',
      ),
      blockedMimePatterns: (source.intakeRules?.blockedMimePatterns || []).join(
        ', ',
      ),
      quarantineMimePatterns: (
        source.intakeRules?.quarantineMimePatterns || []
      ).join(', '),
      blockedTextPatterns: (source.intakeRules?.blockedTextPatterns || []).join(
        ', ',
      ),
      quarantineTextPatterns: (
        source.intakeRules?.quarantineTextPatterns || []
      ).join(', '),
      trustedOnly: source.intakeRules?.trustedOnly ?? false,
    },
    promotion: {
      targetContentType: source.promotion?.targetContentType || '',
      targetContentVariant: source.promotion?.targetContentVariant || '',
      targetContentStatus: source.promotion?.targetContentStatus || 'draft',
      autoPromoteTrusted: source.promotion?.autoPromoteTrusted ?? false,
      createAssets: source.promotion?.createAssets ?? true,
      assetRelationship: source.promotion?.assetRelationship || 'attachment',
    },
  };
}

let editing = $state<Partial<ContentContributionTypeData> | null>(null);
let draft = $state(createDraft());

$effect(() => {
  draft = createDraft(editing || {});
});

function toggleChannel(channel: string) {
  draft.allowedChannels = draft.allowedChannels.includes(channel)
    ? draft.allowedChannels.filter((item: string) => item !== channel)
    : [...draft.allowedChannels, channel];
}

function csv(value: string) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function handleSubmit() {
  onSave({
    ...editing,
    key: draft.key,
    label: draft.label,
    enabled: draft.enabled,
    allowedChannels: draft.allowedChannels,
    allowText: draft.allowText,
    allowFiles: draft.allowFiles,
    allowEmptyText: draft.allowEmptyText,
    intakeRules: {
      maxFiles: draft.intakeRules.maxFiles
        ? Number(draft.intakeRules.maxFiles)
        : null,
      maxTotalBytes: draft.intakeRules.maxTotalBytes
        ? Number(draft.intakeRules.maxTotalBytes)
        : null,
      allowedMimePatterns: csv(draft.intakeRules.allowedMimePatterns),
      blockedMimePatterns: csv(draft.intakeRules.blockedMimePatterns),
      quarantineMimePatterns: csv(draft.intakeRules.quarantineMimePatterns),
      blockedTextPatterns: csv(draft.intakeRules.blockedTextPatterns),
      quarantineTextPatterns: csv(draft.intakeRules.quarantineTextPatterns),
      trustedOnly: draft.intakeRules.trustedOnly,
    },
    promotion: {
      targetContentType: draft.promotion.targetContentType,
      targetContentVariant: draft.promotion.targetContentVariant || null,
      targetContentStatus: draft.promotion.targetContentStatus,
      autoPromoteTrusted: draft.promotion.autoPromoteTrusted,
      createAssets: draft.promotion.createAssets,
      assetRelationship: draft.promotion.assetRelationship,
    },
  });
}
</script>

<section class="smrt-content-contribution-type-manager__root" data-smrt-component="ContentContributionTypeManager">
  <header>
    <div>
      <h3>{t(M['content.contribution_type_manager.heading'])}</h3>
      <p>{t(M['content.contribution_type_manager.intro'])}</p>
    </div>
    <Button variant="ghost" type="button" onclick={() => (editing = {})}>{t(M['content.contribution_type_manager.add_type'])}</Button>
  </header>

  <div class="smrt-content-contribution-type-manager__layout" data-smrt-part="group">
    <div class="smrt-content-contribution-type-manager__list" data-smrt-part="list">
      {#each types as type (type.id ?? type.key)}
        <article class="smrt-content-contribution-type-manager__card" data-smrt-part="item">
          <div>
            <strong>{type.label}</strong>
            <div>{type.key}</div>
          </div>
          <div class="smrt-content-contribution-type-manager__actions" data-smrt-part="actions">
            <Button variant="secondary" type="button" onclick={() => (editing = type)}>{uiText(L["content.content_contribution_type_manager.copy_1"])}</Button>
            {#if onDelete && type.id}
              <Button variant="danger" type="button" onclick={() => onDelete?.(type)}>{uiText(L["content.content_contribution_type_manager.copy_2"])}</Button>
            {/if}
          </div>
        </article>
      {/each}
    </div>

    <div class="smrt-content-contribution-type-manager__editor-shell" data-smrt-part="panel">
      <Form
        class="editor"
        onsubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        <label>
          {uiText(L["content.content_contribution_type_manager.copy_3"])}
          <Input type="text" bind:value={draft.key} required />
        </label>
        <label>
          {uiText(L["content.content_contribution_type_manager.copy_4"])}
          <Input type="text" bind:value={draft.label} required />
        </label>

        <div class="smrt-content-contribution-type-manager__checkbox-grid" data-smrt-part="grid">
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.enabled} /> {uiText(L["content.content_contribution_type_manager.copy_5"])}
          </label>
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.allowText} /> {t(M['content.contribution_type_manager.allow_text'])}
          </label>
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.allowFiles} /> {t(M['content.contribution_type_manager.allow_files'])}
          </label>
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.allowEmptyText} /> {t(M['content.contribution_type_manager.allow_empty_text'])}
          </label>
        </div>

        <div class="smrt-content-contribution-type-manager__checkbox-grid" data-smrt-part="grid">
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input
              type="checkbox"
              checked={draft.allowedChannels.includes('web')}
              onchange={() => toggleChannel('web')}
            />
            {uiText(L["content.content_contribution_type_manager.copy_6"])}
          </label>
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input
              type="checkbox"
              checked={draft.allowedChannels.includes('email')}
              onchange={() => toggleChannel('email')}
            />
            {uiText(L["content.content_contribution_type_manager.copy_7"])}
          </label>
        </div>

        <label>
          {t(M['content.contribution_type_manager.promotion_content_type'])}
          <Input type="text" bind:value={draft.promotion.targetContentType} required />
        </label>
        <label>
          {t(M['content.contribution_type_manager.promotion_variant'])}
          <Input type="text" bind:value={draft.promotion.targetContentVariant} />
        </label>
        <label>
          {t(M['content.contribution_type_manager.promotion_status'])}
          <Select bind:value={draft.promotion.targetContentStatus}>
            <option value="draft">{uiText(L["content.content_contribution_type_manager.copy_8"])}</option>
            <option value="review">{uiText(L["content.content_contribution_type_manager.copy_9"])}</option>
          </Select>
        </label>

        <div class="smrt-content-contribution-type-manager__checkbox-grid" data-smrt-part="grid">
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.promotion.autoPromoteTrusted} /> {t(M['content.contribution_type_manager.auto_promote_trusted'])}
          </label>
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.promotion.createAssets} /> {t(M['content.contribution_type_manager.create_assets_on_promotion'])}
          </label>
          <label>
            <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
            <input type="checkbox" bind:checked={draft.intakeRules.trustedOnly} /> {t(M['content.contribution_type_manager.trusted_contributors_only'])}
          </label>
        </div>

        <label>
          {t(M['content.contribution_type_manager.max_files'])}
          <Input type="number" min="0" bind:value={draft.intakeRules.maxFiles} />
        </label>
        <label>
          {t(M['content.contribution_type_manager.max_total_bytes'])}
          <Input type="number" min="0" bind:value={draft.intakeRules.maxTotalBytes} />
        </label>
        <label>
          {t(M['content.contribution_type_manager.allowed_mime_patterns'])}
          <Input type="text" bind:value={draft.intakeRules.allowedMimePatterns} placeholder={t(M['content.contribution_type_manager.allowed_mime_patterns_placeholder'])} />
        </label>
        <label>
          {t(M['content.contribution_type_manager.blocked_mime_patterns'])}
          <Input type="text" bind:value={draft.intakeRules.blockedMimePatterns} />
        </label>
        <label>
          {t(M['content.contribution_type_manager.quarantine_mime_patterns'])}
          <Input type="text" bind:value={draft.intakeRules.quarantineMimePatterns} />
        </label>
        <label>
          {t(M['content.contribution_type_manager.blocked_text_patterns'])}
          <Textarea bind:value={draft.intakeRules.blockedTextPatterns} rows={2}></Textarea>
        </label>
        <label>
          {t(M['content.contribution_type_manager.quarantine_text_patterns'])}
          <Textarea bind:value={draft.intakeRules.quarantineTextPatterns} rows={2}></Textarea>
        </label>

        <div class="smrt-content-contribution-type-manager__actions" data-smrt-part="actions">
          <Button variant="primary" type="submit">{t(M['content.contribution_type_manager.save_type'])}</Button>
        </div>
      </Form>
    </div>
  </div>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-contribution-type-manager__root,
  .smrt-content-contribution-type-manager__layout,
  .smrt-content-contribution-type-manager__list,
  .smrt-content-contribution-type-manager__editor-shell :global(.editor) {
    display: grid;
    gap: 1rem;
  }
  .smrt-content-contribution-type-manager__layout {
    grid-template-columns: minmax(14rem, 20rem) minmax(0, 1fr);
  }
  .smrt-content-contribution-type-manager__card,
  .smrt-content-contribution-type-manager__editor-shell :global(.editor) {
    padding: 0.9rem;
  }
  .smrt-content-contribution-type-manager__card,
  .smrt-content-contribution-type-manager__actions,
  .smrt-content-contribution-type-manager__checkbox-grid,
  header {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .smrt-content-contribution-type-manager__editor-shell label {
    display: grid;
    gap: 0.35rem;
  }
  @media (max-width: 720px) {
    .smrt-content-contribution-type-manager__layout {
      grid-template-columns: 1fr;
    }
  }
}

@layer smrt.theme {
  .smrt-content-contribution-type-manager__card,
  .smrt-content-contribution-type-manager__editor-shell :global(.editor) {
    border: var(--smrt-hairline);
    border-radius: 0.75rem;
    background: var(--smrt-color-surface);
  }
}

</style>
