<script lang="ts">
import { formatLocalizedNumber, useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { Badge } from '@happyvertical/smrt-ui/ui';
import { useAdminShell } from './context.js';
import type { PanelEdge } from './types.js';

interface Props {
  /** Which panel edge to fetch activity status from. */
  edge: PanelEdge;
  /** Accessibility label for the activity badge. */
  label?: string;
}

let { edge, label }: Props = $props();
const shell = useAdminShell();
const badge = $derived(shell.activityBadge(edge));
const localizedLabel = $derived(
  label ?? t(L['ui.localized.activity_badge.running_activities']),
);
</script>

{#if badge.count > 0 || badge.hasFailed}
  <Badge
    variant={badge.hasFailed ? 'error' : 'primary'}
    size="sm"
    title={localizedLabel}
    aria-label={t(L['ui.activity_badge.count'], {label: localizedLabel, count: new Intl.NumberFormat(packageI18n.locale).format(badge.count)})}
  >
    {badge.progress !== null ? new Intl.NumberFormat(packageI18n.locale, {style: 'percent',maximumFractionDigits: 0}).format(badge.progress / 100) : formatLocalizedNumber(badge.count, { locale: packageI18n.locale })}
  </Badge>
{/if}
