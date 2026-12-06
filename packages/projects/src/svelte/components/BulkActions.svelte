<script lang="ts">
import { L } from '../strings.js';
/**
 * BulkActions - Action bar for bulk operations on selected items
 * Appears when items are selected in a list
 */

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n.js';

const i18n = useI18n();
const { t } = i18n;

/** Props for BulkActions component */
export interface Props {
  /** Number of selected items. Component is hidden when count is zero. */
  selectedCount: number;
  /** Invoked when approving all selected items. */
  onapprove?: () => void;
  /** Invoked when rejecting all selected items. */
  onreject?: () => void;
  /** Invoked when deleting all selected items. */
  ondelete?: () => void;
  /** Invoked when exporting selected items. */
  onexport?: () => void;
  /** Invoked when clearing all selections. */
  onclear?: () => void;
  /** Disables all action buttons during processing. */
  loading?: boolean;
}

let {
  selectedCount,
  onapprove,
  onreject,
  ondelete,
  onexport,
  onclear,
  loading = false,
}: Props = $props();

const visible = $derived(selectedCount > 0);
</script>

{#if visible}
  <div class="smrt-bulk-actions__root" data-smrt-component="BulkActions">
    <div class="smrt-bulk-actions__info" data-smrt-part="meta">
      <span class="smrt-bulk-actions__label" data-smrt-part="label">{t(L[selectedCount === 1 ? "projects.ui.selected_one" : "projects.ui.selected_other"], { count: selectedCount.toLocaleString(i18n.locale) })}</span>
      {#if onclear}
        <Button
          variant="ghost"
          size="sm"
          class="clear-action"
          onclick={onclear}
          disabled={loading}
        >
          {t(L["projects.ui.clear"])}
        </Button>
      {/if}
    </div>

    <div class="smrt-bulk-actions__actions" data-smrt-part="actions">
      {#if onapprove}
        <Button variant="primary" onclick={onapprove} disabled={loading}>
          {t(M['projects.bulk_actions.approve_all'])}
        </Button>
      {/if}

      {#if onreject}
        <Button variant="danger" onclick={onreject} disabled={loading}>
          {t(M['projects.bulk_actions.reject_all'])}
        </Button>
      {/if}

      {#if onexport}
        <Button variant="secondary" onclick={onexport} disabled={loading}>
          {t(L["projects.ui.export"])}
        </Button>
      {/if}

      {#if ondelete}
        <Button variant="danger" onclick={ondelete} disabled={loading}>
          {t(L["projects.ui.delete"])}
        </Button>
      {/if}
    </div>
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-bulk-actions__root {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.75rem 1rem;
    margin-bottom: 1rem;
  }
  .smrt-bulk-actions__info {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  /* Keep the bespoke text-link look for the migrated Clear Button. The
  :global() pierces into the Button child's rendered <button>, which carries
  its own scope hash (see #1589 scoping rule). */
  .smrt-bulk-actions__info :global(.clear-action) {
    padding: 0.25rem 0.5rem;
  }
  .smrt-bulk-actions__actions {
    display: flex;
    gap: 0.5rem;
  }
  @media (max-width: 640px) {
    .smrt-bulk-actions__root {
      flex-direction: column;
      gap: 0.75rem;
    }
    .smrt-bulk-actions__actions {
      width: 100%;
      flex-wrap: wrap;
    }
    .smrt-bulk-actions__actions :global([data-smrt-component="Button"]) {
      flex: 1;
      min-width: 100px;
    }
  }
}

@layer smrt.theme {
  .smrt-bulk-actions__root {
    background: var(--smrt-color-secondary-container);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-bulk-actions__count {
    font-size: var(--smrt-typography-title-medium-size, 1rem);
    font-weight: var(--smrt-typography-title-medium-weight, 500);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-bulk-actions__label {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    color: var(--smrt-color-on-secondary-container);
  }
  /* Keep the bespoke text-link look for the migrated Clear Button. The
  :global() pierces into the Button child's rendered <button>, which carries
  its own scope hash (see #1589 scoping rule). */
  .smrt-bulk-actions__info :global(.clear-action) {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    text-decoration: underline;
  }
}

</style>
