/** Keys consumed by the shared module/playground metadata renderer. */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const metadataMessages = defineMessages({
  'tenancy.metadata.slots.tenant-card.label': 'Tenant Card',
  'tenancy.metadata.slots.tenant-card.description':
    'Tenant information and management card',
  'tenancy.metadata.slots.tenant-switcher.label': 'Tenant Switcher',
  'tenancy.metadata.slots.tenant-switcher.description':
    'Dropdown for switching between tenants',
  'tenancy.metadata.displayName': 'Tenancy',
  'tenancy.metadata.description':
    'Multi-tenancy framework with automatic tenant isolation',
  'tenancy.playground.tenant-card.title': 'Tenant Card',
  'tenancy.playground.tenant-card.description':
    'Tenant identity and status card with optional membership count and actions.',
  'tenancy.playground.tenant-switcher.title': 'Tenant Switcher',
  'tenancy.playground.tenant-switcher.description':
    'Membership-aware tenant selector used for multi-tenant application shells.',
  'tenancy.playground.mock': 'Mock',
});
