<script lang="ts">
  import {
    AttentionCount,
    AttentionItemCard,
    AttentionQueue,
  } from '@happyvertical/smrt-attention/svelte';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { M } from '../../lib/i18n/cookbook.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { t } = useI18n();
</script>

<svelte:head><title>{t(M['cookbook.attention.title'])}</title></svelte:head>

<main class="cookbook-attention" data-testid="attention-page">
  <header class="cookbook-attention__head">
    <h1>
      {t(M['cookbook.attention.title'])}
      {#if data.items.length > 0}
        <span class="cookbook-attention__count"><AttentionCount count={data.items.length} /></span>
      {/if}
    </h1>
    <p class="cookbook-attention__summary">{t(M['cookbook.attention.summary'])}</p>
  </header>

  {#if data.unavailable.length > 0}
    <p class="cookbook-attention__alert" role="alert" data-testid="attention-unavailable">
      {t(M['cookbook.attention.unavailable'])}
    </p>
  {/if}

  {#if data.items.length > 0 || data.unavailable.length === 0}
    <AttentionQueue items={data.items} label={t(M['cookbook.attention.list_label'])}>
      {#snippet item(entry)}
        <div class="cookbook-attention__card">
          <AttentionItemCard
            item={entry.data.kind === 'document'
              ? { ...entry, title: t(M['cookbook.attention.document_title']) }
              : entry}
          >
            <p class="cookbook-attention__kind">
              {entry.data.kind === 'approval'
                ? t(M['cookbook.attention.kind_approval'])
                : entry.data.kind === 'question'
                  ? t(M['cookbook.attention.kind_question'])
                  : entry.data.kind === 'document'
                    ? t(M['cookbook.attention.kind_document'])
                    : t(M['cookbook.attention.kind_change'])}
            </p>
          </AttentionItemCard>
        </div>
      {/snippet}
      {#snippet empty()}
        <p class="cookbook-attention__empty" data-testid="attention-empty">{t(M['cookbook.attention.empty'])}</p>
      {/snippet}
    </AttentionQueue>
  {/if}
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-attention {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-attention__head h1,
    .cookbook-attention__kind,
    .cookbook-attention__summary {
      margin: 0;
    }
    .cookbook-attention__count {
      display: inline-grid;
      place-items: center;
      min-inline-size: 1.75rem;
      padding-inline: 0.4rem;
    }
    .cookbook-attention :global([data-smrt-component='AttentionQueue']) {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cookbook-attention :global([data-smrt-component='AttentionItemCard'] h3) {
      margin: 0;
    }
    .cookbook-attention__card {
      padding: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-attention__alert,
    .cookbook-attention__empty {
      margin: 0;
      padding: var(--smrt-spacing-md, 1rem);
    }
  }

  @layer smrt.theme {
    .cookbook-attention__kind,
    .cookbook-attention__summary {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-attention__count {
      border-radius: var(--smrt-radius-full);
      background: var(--smrt-app-shell-action, var(--smrt-color-primary));
      color: var(--smrt-color-on-primary);
      font-size: var(--smrt-typography-body-medium-size);
      vertical-align: middle;
    }
    .cookbook-attention__card,
    .cookbook-attention__alert,
    .cookbook-attention__empty {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-lg);
      background: var(--smrt-color-surface-container-low);
    }
    .cookbook-attention__alert {
      border-color: var(--smrt-color-error);
    }
    .cookbook-attention__empty {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-attention :global([data-smrt-component='AttentionItemCard'] h3) {
      font-size: var(--smrt-typography-title-medium-size);
    }
    .cookbook-attention :global([data-smrt-component='AttentionItemCard'] a) {
      color: inherit;
    }
  }
</style>
