import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'social.ui.value_missing_permissions': 'Missing permissions',
  'social.ui.value_disconnected': 'Disconnected',
  'social.ui.value_private_or_scheduled': 'Private or scheduled',
  'social.ui.value_stage_remote': 'Stage remotely',
  'social.ui.refresh': 'Refresh',
  'social.ui.mode': 'Mode:',
  'social.ui.missing': 'Missing:',
  'social.ui.open': 'Open',
  'social.ui.test': 'Test',
  'social.ui.deactivate': 'Deactivate',
  'social.ui.blocked': ' (blocked)',
  'social.ui.the_change_did_not_save': 'The change did not save.',
  'social.ui.invalid_change': 'Invalid change.',
  'social.ui.x': 'X',
  'social.ui.inactive': 'inactive',
  'social.ui.needs_attention': 'needs attention',
  'social.ui.value_dry_run': 'Dry run',
  'social.ui.value_private': 'Private',
  'social.ui.value_unlisted': 'Unlisted',
  'social.ui.value_public': 'Public',
  'social.ui.value_connected': 'Connected',
  'social.ui.value_expired': 'Expired',
  'social.ui.value_error': 'Error',
  'social.ui.value_inactive': 'Inactive',
  'social.ui.value_needs_attention': 'Needs attention',
  'social.ui.value_other': 'Unknown',
  'social.ui.facebook_page': 'Facebook Page',
});
/** Presentation only: wire enums and host record text are never rewritten. */
export function enumLabel(
  t: (key: string) => string,
  value: string | null | undefined,
): string {
  const keys: Record<string, string> = {
    missing_permissions: 'social.ui.value_missing_permissions',
    disconnected: 'social.ui.value_disconnected',
    private_or_scheduled: 'social.ui.value_private_or_scheduled',
    stage_remote: 'social.ui.value_stage_remote',
    dry_run: 'social.ui.value_dry_run',
    private: 'social.ui.value_private',
    unlisted: 'social.ui.value_unlisted',
    public: 'social.ui.value_public',
    connected: 'social.ui.value_connected',
    expired: 'social.ui.value_expired',
    error: 'social.ui.value_error',
    inactive: 'social.ui.value_inactive',
    needs_attention: 'social.ui.value_needs_attention',
  };
  return t(
    (Object.hasOwn(keys, value ?? '') ? keys[value ?? ''] : undefined) ??
      L['social.ui.value_other'],
  );
}
