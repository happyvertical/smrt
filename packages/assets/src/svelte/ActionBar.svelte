<script lang="ts">
import { L } from './strings.js';
/**
 * ActionBar - Bulk action bar for selected assets
 *
 * Appears when one or more assets are selected. Shows selection count,
 * default actions (delete), and any custom actions passed by the consumer.
 */

import { ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from './i18n.js';
import type { ActionBarProps } from './types';

const i18n = useI18n();
const { t } = i18n;

let {
  selectedAssets,
  customActions = [],
  onclearselection,
  onClearSelection,
  ondelete,
  onDelete,
}: ActionBarProps = $props();

let isDeleting = $state(false);
let showDeleteConfirm = $state(false);

function handleDelete() {
  showDeleteConfirm = true;
}

async function confirmDelete() {
  isDeleting = true;
  try {
    await (ondelete ?? onDelete)(selectedAssets);
  } finally {
    isDeleting = false;
    showDeleteConfirm = false;
  }
}

function cancelDelete() {
  showDeleteConfirm = false;
}

async function handleCustomAction(
  action: (selected: typeof selectedAssets) => void | Promise<void>,
) {
  await action(selectedAssets);
}

const count = $derived(selectedAssets.length);
</script>

{#if count > 0}
  <div class="smrt-action-bar__root" data-smrt-component="ActionBar">
    <div class="smrt-action-bar__left" data-smrt-part="group">
      <span class="smrt-action-bar__count" data-smrt-part="count">{t(L[count === 1 ? "assets.ui.selected_one" : "assets.ui.selected_other"], { count: count.toLocaleString(i18n.locale) })}</span>
      <Button
        variant="ghost"
        size="sm"
        onclick={() => (onclearselection ?? onClearSelection)()}
      >
        {t(L["assets.ui.clear"])}
      </Button>
    </div>

    <div class="smrt-action-bar__actions" data-smrt-part="actions">
      {#each customActions as ca (ca.label)}
        {#if ca.multi !== false || count === 1}
          <Button
            variant={ca.destructive ? 'danger' : 'secondary'}
            size="sm"
            onclick={() => handleCustomAction(ca.action)}
          >
            {#if ca.icon}
              {@render ca.icon()}
            {/if}
            {ca.label}
          </Button>
        {/if}
      {/each}

      <!-- Default: Delete -->
      <Button variant="danger" size="sm" onclick={handleDelete}>
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6l-2 14H7L5 6"></path>
          <path d="M10 11v6"></path>
          <path d="M14 11v6"></path>
          <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"></path>
        </svg>
        {t(L["assets.ui.delete"])}
      </Button>
    </div>
  </div>

  <!-- Delete confirmation — library ConfirmDialog (S10 #1415) -->
  <ConfirmDialog
    open={showDeleteConfirm}
    title={t(L[count === 1 ? "assets.ui.delete_title_one" : "assets.ui.delete_title_other"], { count: count.toLocaleString(i18n.locale) })}
    message={count > 1
      ? t(M['assets.action_bar.delete_confirm_message_other'])
      : t(M['assets.action_bar.delete_confirm_message_one'])}
    confirmLabel={t(M['assets.action_bar.delete'])}
    cancelLabel={t(M['assets.action_bar.cancel'])}
    destructive
    loading={isDeleting}
    onconfirm={confirmDelete}
    oncancel={cancelDelete}
  />
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-action-bar__root {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3, 0.75rem);
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-4, 1rem);
  }
  .smrt-action-bar__left {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-action-bar__actions {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-action-bar__root {
    background: var(--smrt-color-primary-container);
    border-bottom: var(--smrt-hairline);
    animation: slideDown 200ms ease;
  }
  @keyframes slideDown {
    from {
      transform: translateY(-100%);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }
  .smrt-action-bar__count {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-primary-container);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-action-bar__root {
      animation: none;
    }
  }
}

</style>
