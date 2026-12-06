<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * ScheduleStatusBadge - Display schedule status with appropriate styling
 */

import { Badge } from '@happyvertical/smrt-ui/ui';
import type { ScheduleStatus } from '../types.js';
import { getScheduleStatusVariant } from '../types.js';

export interface Props {
  /** The schedule status to display. */
  status: ScheduleStatus;
  /** Badge size. */
  size?: 'sm' | 'md';
}

const { status, size = 'sm' }: Props = $props();

const STATUS: Record<string, string> = {
  active: M['agents.interface.status_active'],
  paused: M['agents.interface.status_paused'],
  disabled: M['agents.interface.status_disabled'],
  error: M['agents.interface.status_error'],
  other: M['agents.interface.status_other'],
};

const variant = $derived(getScheduleStatusVariant(status));
const label = $derived(t(STATUS[status] ?? STATUS.other));
</script>

<Badge {variant} {size}>
  {label}
</Badge>
