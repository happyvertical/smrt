<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

const { t } = useI18n();

/**
 * JobActions - Action buttons for job management
 */

import { Button } from '@happyvertical/smrt-ui/ui';
import type { JobData } from './types.js';

export interface Props {
  /** Job to perform actions on */
  job: JobData;
  /** Show retry button */
  showRetry?: boolean;
  /** Show cancel button */
  showCancel?: boolean;
  /** Show delete button */
  showDelete?: boolean;
  /** Callback when retry is clicked */
  onRetry?: (job: JobData) => void;
  /** Callback when cancel is clicked */
  onCancel?: (job: JobData) => void;
  /** Callback when delete is clicked */
  onDelete?: (job: JobData) => void;
  /** Compact mode */
  compact?: boolean;
}

let {
  job,
  showRetry = true,
  showCancel = true,
  showDelete = false,
  onRetry,
  onCancel,
  onDelete,
  compact = false,
}: Props = $props();

const canRetry = $derived(
  job.status === 'failed' || job.status === 'cancelled',
);
const canCancel = $derived(
  job.status === 'pending' || job.status === 'running',
);

function handleRetry() {
  onRetry?.(job);
}

function handleCancel() {
  onCancel?.(job);
}

function handleDelete() {
  onDelete?.(job);
}
</script>

<div class="smrt-job-actions__root" class:smrt-job-actions__compact={compact} data-smrt-component="JobActions">
  {#if showRetry && canRetry}
    <Button
      variant="secondary"
      size={compact ? 'sm' : 'md'}
      onclick={handleRetry}
    >
      {t(M["jobs.interface.retry"])}
    </Button>
  {/if}

  {#if showCancel && canCancel}
    <Button
      variant="secondary"
      size={compact ? 'sm' : 'md'}
      onclick={handleCancel}
    >
      {t(M["jobs.interface.cancel"])}
    </Button>
  {/if}

  {#if showDelete}
    <Button
      variant="danger"
      size={compact ? 'sm' : 'md'}
      onclick={handleDelete}
    >
      {t(M["jobs.interface.delete"])}
    </Button>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-job-actions__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-job-actions__root :global(input), .smrt-job-actions__root :global(select), .smrt-job-actions__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-job-actions__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-job-actions__root {
    display: flex;
    gap: var(--smrt-spacing-sm, 0.5rem);
    align-items: center;
  }
  .smrt-job-actions__compact {
    gap: var(--smrt-spacing-xs, 0.25rem);
  }
}

@layer smrt.theme {
}

</style>
