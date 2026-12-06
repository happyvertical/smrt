/** Keys consumed by the shared module/playground metadata renderer. */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const metadataMessages = defineMessages({
  'users.metadata.slots.sign-in-form.label': 'Sign In Form',
  'users.metadata.slots.sign-in-form.description':
    'Accessible password sign-in form',
  'users.metadata.slots.sign-up-form.label': 'Sign Up Form',
  'users.metadata.slots.sign-up-form.description':
    'Accessible account creation form',
  'users.metadata.slots.magic-link-form.label': 'Magic Link Form',
  'users.metadata.slots.magic-link-form.description':
    'Magic-link request and confirmation form',
  'users.metadata.slots.oidc-provider-buttons.label': 'OIDC Provider Buttons',
  'users.metadata.slots.oidc-provider-buttons.description':
    'Configured single sign-on providers',
  'users.metadata.slots.passkey-sign-in-button.label': 'Passkey Sign In',
  'users.metadata.slots.passkey-sign-in-button.description':
    'Capability-gated passkey sign-in button',
  'users.metadata.slots.account-security-panel.label': 'Account Security Panel',
  'users.metadata.slots.account-security-panel.description':
    'Session and API-key revocation controls',
  'users.metadata.slots.user-card.label': 'User Card',
  'users.metadata.slots.user-card.description':
    'Compact user information display',
  'users.metadata.slots.user-list.label': 'User List',
  'users.metadata.slots.user-list.description':
    'List of users with selection support',
  'users.metadata.slots.user-form.label': 'User Form',
  'users.metadata.slots.user-form.description':
    'Form for creating or editing users',
  'users.metadata.slots.user-avatar.label': 'User Avatar',
  'users.metadata.slots.user-avatar.description':
    'User profile image or initials display',
  'users.metadata.slots.invite-user-modal.label': 'Invite User Modal',
  'users.metadata.slots.invite-user-modal.description':
    'Modal for inviting new users',
  'users.metadata.slots.user-menu.label': 'User Menu',
  'users.metadata.slots.user-menu.description': 'User profile menu dropdown',
  'users.metadata.displayName': 'Users',
  'users.metadata.description':
    'Multi-tenant user management with roles and permissions',
  'users.playground.user-list.title': 'User List',
  'users.playground.user-list.description':
    'Role-aware list of users with selection and profile display.',
  'users.playground.user-form.title': 'User Form',
  'users.playground.user-form.description':
    'Create and edit form for user records and account status.',
  'users.playground.invite-user-modal.title': 'Invite User Modal',
  'users.playground.invite-user-modal.description':
    'Invitation flow for adding a tenant member with a role assignment.',
  'users.playground.user-menu.title': 'User Menu',
  'users.playground.user-menu.description':
    'Authenticated account menu for profile, settings, and sign-out actions.',
  'users.playground.mock': 'Mock',
});
