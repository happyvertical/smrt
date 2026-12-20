import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'ui.recipe_settings.agent_title': 'An assistant wants to change settings',
  'ui.recipe_settings.agent_allow': 'Allow',
  'ui.recipe_settings.agent_deny': 'Do not allow',
  'ui.recipe_settings.agent_message':
    'Check what it will send. Keys are hidden.',
  'ui.recipe_settings.failed': 'The request failed.',
  'ui.recipe_settings.invalid': 'Those values were not accepted.',
  'ui.recipe_settings.forbidden': 'You do not have permission to do this.',
  'ui.recipe_settings.conflict': 'This setting cannot be changed here.',
  'ui.recipe_settings.unavailable': 'Settings storage is not available.',
  'ui.recipe_settings.loading': 'Loading settings…',
  'ui.recipe_settings.save': 'Save',
  'ui.recipe_settings.reset': 'Use the application default',
  'ui.recipe_settings.test': 'Test connection',
  'ui.recipe_settings.remove': 'Remove',
  'ui.recipe_settings.my_language': 'Your language',
  'ui.recipe_settings.language': 'Language',
  'ui.recipe_settings.follow_default': 'Organisation default ({language})',
  'ui.recipe_settings.organisation': 'Organisation',
  'ui.recipe_settings.offered': 'Languages offered',
  'ui.recipe_settings.default_language': 'Default language',
  'ui.recipe_settings.my_provider': 'Your AI provider',
  'ui.recipe_settings.provider': 'Provider',
  'ui.recipe_settings.base_url': 'Server address',
  'ui.recipe_settings.model': 'Model',
  'ui.recipe_settings.api_key': 'API key (leave empty to keep the stored one)',
  'ui.recipe_settings.new_api_key': 'API key',
  'ui.recipe_settings.key_stored': 'A key is stored.',
  'ui.recipe_settings.no_key': 'No key is stored.',
  'ui.recipe_settings.read_only': 'Read-only settings.',
  'ui.recipe_settings.not_set': 'No provider is saved here.',
  'ui.recipe_settings.managed': 'Managed by the platform.',
  'ui.recipe_settings.unusable': 'This server address is no longer allowed.',
  'ui.recipe_settings.off': 'AI is switched off here.',
  'ui.recipe_settings.reachable': 'The provider answered.',
  'ui.recipe_settings.unreachable': 'The provider did not accept the request.',
});

const FAILURES = {
  invalid: 'ui.recipe_settings.invalid',
  forbidden: 'ui.recipe_settings.forbidden',
  conflict: 'ui.recipe_settings.conflict',
  unavailable: 'ui.recipe_settings.unavailable',
} as const;

/** The caption for a failed call, by its code; server text is not shown. */
export function failureMessage(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return M[
    typeof code === 'string' && Object.hasOwn(FAILURES, code)
      ? FAILURES[code as keyof typeof FAILURES]
      : 'ui.recipe_settings.failed'
  ];
}
