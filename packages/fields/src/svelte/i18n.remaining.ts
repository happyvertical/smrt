import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'fields.field_policy_control_panel.copy_1':
    'Manage inherited defaults, visibility, help, labels, order, and locks for every registered field.',
  'fields.field_policy_control_panel.copy_2': 'Search fields',
  'fields.field_policy_control_panel.copy_3': 'Code',
  'fields.field_policy_control_panel.copy_4': 'App',
  'fields.field_policy_control_panel.copy_5': 'Organization',
  'fields.field_policy_control_panel.copy_6': 'Users',
  'fields.field_policy_control_panel.copy_10': 'Edit settings',
  'fields.field_policy_control_panel.copy_11':
    'Reset all organization overrides for this object',
  'fields.field_policy_control_panel.copy_12': 'Manifest drift',
  'fields.field_policy_control_panel.copy_13': 'Manifest drift',
  'fields.field_policy_control_panel.copy_14':
    'These policy rows no longer match a registered field and are ignored by the resolver.',
  'fields.field_policy_control_panel.copy_15': 'Prune',
  'fields.field_policy_editor.copy_1': 'Field settings',
  'fields.field_policy_editor.copy_2':
    'Overrides are sparse. Reset removes this scope’s row and inherits the effective policy.',
  'fields.field_policy_editor.copy_3': 'Field policy scope',
  'fields.field_policy_editor.copy_4': 'Organization',
  'fields.field_policy_editor.copy_5': 'Just me',
  'fields.field_policy_editor.copy_6':
    'This field is locked by your organization and cannot be personalized.',
  'fields.field_policy_editor.copy_7':
    'Required fields without a usable default must remain Basic.',
  'fields.field_policy_editor.copy_8': 'Visibility',
  'fields.field_policy_editor.copy_9': 'Inherit',
  'fields.field_policy_editor.copy_10': 'Basic',
  'fields.field_policy_editor.copy_11': 'Advanced',
  'fields.field_policy_editor.copy_12': 'Hidden',
  'fields.field_policy_editor.copy_13':
    'Add a usable default before making this required field advanced or hidden.',
  'fields.field_policy_editor.copy_14': 'Override default value',
  'fields.field_policy_editor.copy_15': 'Default value',
  'fields.field_policy_editor.copy_16': 'Label',
  'fields.field_policy_editor.copy_17': 'Help',
  'fields.field_policy_editor.copy_18': 'Display order',
  'fields.field_policy_editor.copy_19': 'Lock personal overrides',
  'fields.field_policy_editor.copy_20': 'Reset to inherited',
  'fields.field_policy_gear_provider.copy_1': 'Loading field settings…',
  'fields.field_policy_suggestion_queue.copy_1': 'Loading pending suggestions…',
  'fields.field_policy_suggestion_queue.copy_2':
    'No pending field suggestions.',
  'fields.field_policy_suggestion_queue.copy_3': 'Approve',
  'fields.field_policy_suggestion_queue.copy_4': 'Dismiss',
  'fields.field_policy_control_panel.dynamic_1': 'Field settings',
  'fields.field_policy_control_panel.dynamic_2':
    'Unable to load field settings.',
  'fields.field_policy_control_panel.dynamic_3':
    'Unable to refresh field settings.',
  'fields.field_policy_control_panel.dynamic_4':
    'Reset every organization override for this object? This cannot be undone.',
  'fields.field_policy_control_panel.dynamic_5':
    'Unable to reset organization overrides.',
  'fields.field_policy_control_panel.dynamic_6':
    'Prune this stale policy row? This cannot be undone.',
  'fields.field_policy_control_panel.dynamic_7':
    'Unable to prune stale policy.',
  'fields.field_policy_control_panel.dynamic_8': 'No default',
  'fields.field_policy_control_panel.dynamic_9': 'No help text.',
  'fields.field_policy_control_panel.dynamic_10': ' · locked',
  'fields.field_policy_control_panel.dynamic_11': ' · locked',
  'fields.field_policy_control_panel.dynamic_12': ' · locked',
  'fields.field_policy_editor.dynamic_1':
    'Enter valid JSON before saving this default.',
  'fields.field_policy_editor.dynamic_2': 'Unable to save field settings.',
  'fields.field_policy_editor.dynamic_3': 'Unable to reset field settings.',
  'fields.field_policy_editor.dynamic_4': 'Saving…',
  'fields.field_policy_editor.dynamic_5': 'Save',
  'fields.field_policy_gear_button.dynamic_1': 'Field settings',
  'fields.field_policy_gear_provider.dynamic_1':
    'Unable to load field settings.',
  'fields.field_policy_suggestion_queue.dynamic_1': 'Pending field suggestions',
  'fields.field_policy_suggestion_queue.dynamic_2':
    'Unable to load pending field suggestions.',
  'fields.field_policy_suggestion_queue.dynamic_3':
    'Unable to update this field suggestion.',
  'fields.policy.override': 'override',
  'fields.policy.inherited': 'inherited',
  'fields.policy.unknown': 'unknown',
  'fields.policy.visibility_basic': 'Basic',
  'fields.policy.visibility_advanced': 'Advanced',
  'fields.policy.visibility_hidden': 'Hidden',
  'fields.policy.personal_one': '{count} personal override',
  'fields.policy.personal_other': '{count} personal overrides',
  'fields.policy.user_one': '{count} user override',
  'fields.policy.user_other': '{count} user overrides',
  'fields.policy.gear_one': '{label}, {count} pending suggestion',
  'fields.policy.gear_other': '{label}, {count} pending suggestions',
  'fields.policy.org_changed': 'Organization row last changed {time}{author}.',
  'fields.policy.changed_by': ' by {name}',
  'fields.policy.app_readonly': 'App row is read-only{author}.',
  'fields.policy.app_author': ' (last changed by {name})',
  'fields.policy.promote': 'Promote {field} to the basic form.',
  'fields.policy.default': 'Set an organization default for {field}.',
  'fields.policy.usage': '{users} users set this field {count} times.',
  'fields.policy.usage_fallback': 'Based on recent organization field usage.',
  'fields.policy.drift_unknown_object': 'Unknown object',
  'fields.policy.drift_unknown_field': 'Unknown field',
  'fields.policy.default_label': 'Default {label}',
  'fields.policy.organization_settings': 'Organization settings',
  'fields.policy.personal_settings': 'Personal settings',
});
