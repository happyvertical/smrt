/**
 * smrt-tenancy UI message catalog (S13 #1418).
 * Keys: `tenancy.<component>.<descriptor>`.
 */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'tenancy.tenant_card.edit': 'Edit',
  'tenancy.tenant_card.delete': 'Delete',
  'tenancy.tenant_card.active': 'Active',
  'tenancy.tenant_card.inactive': 'Inactive',
  'tenancy.tenant_card.suspended': 'Suspended',
  'tenancy.tenant_card.archived': 'Archived',
  'tenancy.tenant_card.unknown_status': 'Unknown status',
  'tenancy.tenant_card.member_one': '{count} member',
  'tenancy.tenant_card.member_other': '{count} members',
  'tenancy.tenant_switcher.unknown': 'Unknown organization',
  'tenancy.tenant_switcher.label': 'Switch organization',
});
