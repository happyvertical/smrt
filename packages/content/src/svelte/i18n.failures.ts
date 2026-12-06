import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const failureMessages = defineMessages({
  'content.failure.copy_1': 'The content lifecycle request failed.',
  'content.failure.copy_2':
    'The content lifecycle request could not be prepared.',
  'content.failure.copy_3':
    'The content lifecycle route returned invalid JSON.',
  'content.failure.copy_4':
    'The content lifecycle route returned an invalid result.',
  'content.failure.copy_5': 'The lifecycle selection is invalid.',
  'content.failure.copy_6':
    'The lifecycle preview expired and must be renewed.',
  'content.failure.copy_7':
    'The confirmed count no longer matches the lifecycle preview.',
  'content.failure.copy_8': 'The background job failed.',
  'content.failure.copy_9': 'Only a failed content job can be retried.',
  'content.failure.copy_10':
    'This content job attempt has already been retried.',
  'content.failure.copy_11': 'No content job retry handler is configured.',
  'content.failure.copy_12': 'A content job retry must use a distinct job id.',
  'content.failure.copy_13': 'The content query was refused.',
  'content.failure.copy_14':
    'The content query returned a body that is not a JSON object.',
  'content.failure.copy_15': 'preview_failed',
  'content.failure.copy_16': 'apply_failed',
  'content.failure.copy_17': 'idempotency_in_progress',
  'content.failure.copy_18': 'stale_revision',
  'content.failure.copy_19': 'invalid_or_expired_confirmation',
  'content.failure.copy_20': 'confirmation_mismatch',
  'content.failure.copy_21': 'confirmation_replayed',
  'content.failure.copy_22': 'count_drifted',
  'content.failure.copy_23': 'skipped',
  'content.failure.copy_24': 'not_deleted',
  'content.failure.copy_25': 'already_deleted',
  'content.failure.copy_26': 'no_changes',
  'content.failure.lifecycle_http':
    'The content lifecycle request failed with HTTP {status}.',
  'content.failure.query_http': 'The content query failed with HTTP {status}.',
});
