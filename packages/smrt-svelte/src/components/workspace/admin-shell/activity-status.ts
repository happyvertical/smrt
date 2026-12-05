import { M } from '../../../i18n/strings.workspace.js';
import type { ActivityStatus } from './types.js';

const statusKeys = new Map<ActivityStatus, string>([
  ['queued', M['ui.system_feed.chip_queued']],
  ['running', M['ui.system_feed.chip_running']],
  ['completed', M['ui.activity_status.completed']],
  ['failed', M['ui.system_feed.chip_failed']],
  ['canceled', M['ui.activity_status.canceled']],
]);

export function activityStatusCaption(
  status: ActivityStatus,
  t: (key: string) => string,
): string {
  const key = statusKeys.get(status);
  return key === undefined ? status : t(key);
}
