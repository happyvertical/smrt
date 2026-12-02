import { L } from './i18n.remaining.js';
import { validationMessages } from './i18n.validation.js';

/** Known package validation failures retain keys until rendering; external errors stay intact. */
const errorKeys: Record<string, string> = {
  'Choose a default value before saving this override.':
    validationMessages['fields.policy.choose_default'],
  'This default value cannot be saved because it is not JSON-serializable.':
    validationMessages['fields.policy.unserializable_default'],
  'This default value cannot be saved.':
    validationMessages['fields.policy.default_save_failed'],
  'Unable to load pending field suggestions.':
    L['fields.field_policy_suggestion_queue.dynamic_2'],
  'Unable to load field settings.':
    L['fields.field_policy_control_panel.dynamic_2'],
};
export function fieldPolicyInterfaceError(message: string): string {
  return errorKeys[message] ?? message;
}

export { fieldPolicyHelp, fieldPolicyLabel } from '../policy.js';
