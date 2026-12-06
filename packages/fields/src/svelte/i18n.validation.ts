import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const validationMessages = defineMessages({
  'fields.policy.choose_default':
    'Choose a default value before saving this override.',
  'fields.policy.unserializable_default':
    'This default value cannot be saved because it is not JSON-serializable.',
  'fields.policy.default_save_failed': 'This default value cannot be saved.',
  'fields.policy.lock_label': 'Lock {label}',
  'fields.policy.drift_excluded_field': 'Excluded field',
});
