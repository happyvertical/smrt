import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'features.standard.sync_devices.label': 'Device sync',
  'features.standard.sync_devices.description':
    'Sync data between a member’s devices.',
  'features.standard.backup_vault.label': 'Vault backup',
  'features.standard.backup_vault.description':
    'Keep an encrypted cloud backup of the vault.',
  'features.standard.cloud_hosted.label': 'Cloud hosting',
  'features.standard.cloud_hosted.description':
    'Run the app on hosted cloud infrastructure.',
  'features.standard.inference_hosted.label': 'Hosted AI',
  'features.standard.inference_hosted.description':
    'Use platform-hosted AI inference instead of a member’s own provider key.',
  'features.standard.plugins_remote.label': 'Remote plugins',
  'features.standard.plugins_remote.description':
    'Install plugins from a remote catalog.',
  'features.standard.app_methods.label': 'App method code',
  'features.standard.app_methods.description':
    'Run app-authored method code in a hosted app. Formulas do not need it.',
  'features.standard.remote_access.label': 'Phone access away from home',
  'features.standard.remote_access.description':
    'Reach the desktop app from a phone through a relay.',
  'features.ui.enable': 'Enable',
  'features.ui.disable': 'Disable',
  'features.ui.tenant': 'Tenant',
  'features.ui.global': 'Global',
  'features.ui.no_features_are_registered_yet_definitions_appear_here_once_they_are_synced_from_code':
    'No features are registered yet. Definitions appear here once they are synced from code.',
  'features.ui.save': 'Save',
  'features.ui.enabled': 'Enabled',
  'features.ui.disabled': 'Disabled',
  'features.ui.default_enabled': 'Default (enabled)',
  'features.ui.default_disabled': 'Default (disabled)',
  'features.ui.default_inherited': 'Default (inherited)',
});

/** Only matching stock copy is localized; customized definition labels stay host data. */
export const standardFeatureCopy: Record<
  string,
  {
    label: string;
    description: string;
    labelKey: string;
    descriptionKey: string;
  }
> = {
  'sync.devices': {
    label: 'Device sync',
    description: 'Sync data between a member’s devices.',
    labelKey: 'features.standard.sync_devices.label',
    descriptionKey: 'features.standard.sync_devices.description',
  },
  'backup.vault': {
    label: 'Vault backup',
    description: 'Keep an encrypted cloud backup of the vault.',
    labelKey: 'features.standard.backup_vault.label',
    descriptionKey: 'features.standard.backup_vault.description',
  },
  'cloud.hosted': {
    label: 'Cloud hosting',
    description: 'Run the app on hosted cloud infrastructure.',
    labelKey: 'features.standard.cloud_hosted.label',
    descriptionKey: 'features.standard.cloud_hosted.description',
  },
  'inference.hosted': {
    label: 'Hosted AI',
    description:
      'Use platform-hosted AI inference instead of a member’s own provider key.',
    labelKey: 'features.standard.inference_hosted.label',
    descriptionKey: 'features.standard.inference_hosted.description',
  },
  'plugins.remote': {
    label: 'Remote plugins',
    description: 'Install plugins from a remote catalog.',
    labelKey: 'features.standard.plugins_remote.label',
    descriptionKey: 'features.standard.plugins_remote.description',
  },
  'app.methods': {
    label: 'App method code',
    description:
      'Run app-authored method code in a hosted app. Formulas do not need it.',
    labelKey: 'features.standard.app_methods.label',
    descriptionKey: 'features.standard.app_methods.description',
  },
  'remote.access': {
    label: 'Phone access away from home',
    description: 'Reach the desktop app from a phone through a relay.',
    labelKey: 'features.standard.remote_access.label',
    descriptionKey: 'features.standard.remote_access.description',
  },
};
