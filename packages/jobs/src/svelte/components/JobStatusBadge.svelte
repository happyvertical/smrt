<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * JobStatusBadge - Display job status with appropriate styling
 */

import { Badge } from '@happyvertical/smrt-ui/ui';
import type { JobStatus } from './types.js';
import { getStatusVariant } from './types.js';

export interface Props {
  /** The job status to display. */
  status: JobStatus;
  /** Badge size. */
  size?: 'sm' | 'md';
}

const { status, size = 'sm' }: Props = $props();

const STATUS: Record<string, string> = {
  pending: M['jobs.interface.status_pending'],
  ready: M['jobs.interface.status_ready'],
  running: M['jobs.interface.status_running'],
  completed: M['jobs.interface.status_completed'],
  failed: M['jobs.interface.status_failed'],
  cancelled: M['jobs.interface.status_cancelled'],
  other: M['jobs.interface.status_other'],
};

const variant = $derived(getStatusVariant(status));
const label = $derived(t(STATUS[status] ?? STATUS.other));
</script>

<Badge {variant} {size}>
  {label}
</Badge>
