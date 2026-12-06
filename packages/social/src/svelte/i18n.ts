/**
 * smrt-social UI message catalog (S13 #1418).
 * Keys: `social.<component>.<descriptor>`.
 */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'social.account_settings.heading': 'Social Accounts',
  // Separate singular/plural messages so each locale supplies its own forms
  // (an English `{plural}` suffix does not translate). Selected by count below.
  'social.account_settings.configured_one': '{count} account configured',
  'social.account_settings.configured_other': '{count} accounts configured',
  'social.account_settings.connect_aria': 'Connect social account',
  'social.account_settings.loading': 'Loading accounts...',
  'social.account_settings.empty': 'No social accounts are configured yet.',
  'social.account_settings.policy_aria': 'Publishing control for {name}',
  'social.account_settings.publish_mode': 'Publish mode',
  'social.account_settings.allow_public': 'Allow public posting',
  'social.account_settings.confirm_aria': 'Confirm public posting',
  'social.account_settings.confirm_body':
    'This lets {name} post publicly: approved posts will go live on {platform}. Turn it off at any time to stop posting.',
  'social.account_settings.cancel': 'Cancel',
  'social.account_settings.mode_summary': 'Mode: {mode}',
  'social.account_settings.blocked_mode_summary': 'Mode: {mode} (blocked)',
  'social.account_settings.missing_permissions': 'Missing: {permissions}',
});
