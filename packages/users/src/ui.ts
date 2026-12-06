/**
 * Users Module UI Slot Declarations
 *
 * This file defines the UI extension points for the users module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Users module UI slots
 */
export const USERS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'sign-in-form': {
    id: 'sign-in-form',
    label: 'Sign In Form',
    labelKey: 'users.metadata.slots.sign-in-form.label',
    description: 'Accessible password sign-in form',
    descriptionKey: 'users.metadata.slots.sign-in-form.description',
    icon: 'log-in',
    category: 'form',
    order: 0,
    propsInterface: 'SignInFormProps',
  },
  'sign-up-form': {
    id: 'sign-up-form',
    label: 'Sign Up Form',
    labelKey: 'users.metadata.slots.sign-up-form.label',
    description: 'Accessible account creation form',
    descriptionKey: 'users.metadata.slots.sign-up-form.description',
    icon: 'user-plus',
    category: 'form',
    order: 0,
    propsInterface: 'SignUpFormProps',
  },
  'magic-link-form': {
    id: 'magic-link-form',
    label: 'Magic Link Form',
    labelKey: 'users.metadata.slots.magic-link-form.label',
    description: 'Magic-link request and confirmation form',
    descriptionKey: 'users.metadata.slots.magic-link-form.description',
    icon: 'mail',
    category: 'form',
    order: 0,
    propsInterface: 'MagicLinkFormProps',
  },
  'oidc-provider-buttons': {
    id: 'oidc-provider-buttons',
    label: 'OIDC Provider Buttons',
    labelKey: 'users.metadata.slots.oidc-provider-buttons.label',
    description: 'Configured single sign-on providers',
    descriptionKey: 'users.metadata.slots.oidc-provider-buttons.description',
    icon: 'key',
    category: 'action',
    order: 0,
    propsInterface: 'OidcProviderButtonsProps',
  },
  'passkey-sign-in-button': {
    id: 'passkey-sign-in-button',
    label: 'Passkey Sign In',
    labelKey: 'users.metadata.slots.passkey-sign-in-button.label',
    description: 'Capability-gated passkey sign-in button',
    descriptionKey: 'users.metadata.slots.passkey-sign-in-button.description',
    icon: 'fingerprint',
    category: 'action',
    order: 0,
    propsInterface: 'PasskeySignInButtonProps',
  },
  'account-security-panel': {
    id: 'account-security-panel',
    label: 'Account Security Panel',
    labelKey: 'users.metadata.slots.account-security-panel.label',
    description: 'Session and API-key revocation controls',
    descriptionKey: 'users.metadata.slots.account-security-panel.description',
    icon: 'shield',
    category: 'display',
    order: 0,
    propsInterface: 'AccountSecurityPanelProps',
  },
  'user-card': {
    id: 'user-card',
    label: 'User Card',
    labelKey: 'users.metadata.slots.user-card.label',
    description: 'Compact user information display',
    descriptionKey: 'users.metadata.slots.user-card.description',
    icon: 'user',
    category: 'display',
    order: 1,
    propsInterface: 'UserCardProps',
  },
  'user-list': {
    id: 'user-list',
    label: 'User List',
    labelKey: 'users.metadata.slots.user-list.label',
    description: 'List of users with selection support',
    descriptionKey: 'users.metadata.slots.user-list.description',
    icon: 'users',
    category: 'list',
    order: 2,
    propsInterface: 'UserListProps',
  },
  'user-form': {
    id: 'user-form',
    label: 'User Form',
    labelKey: 'users.metadata.slots.user-form.label',
    description: 'Form for creating or editing users',
    descriptionKey: 'users.metadata.slots.user-form.description',
    icon: 'edit',
    category: 'form',
    order: 3,
    propsInterface: 'UserFormProps',
  },
  'user-avatar': {
    id: 'user-avatar',
    label: 'User Avatar',
    labelKey: 'users.metadata.slots.user-avatar.label',
    description: 'User profile image or initials display',
    descriptionKey: 'users.metadata.slots.user-avatar.description',
    icon: 'image',
    category: 'display',
    order: 4,
    propsInterface: 'UserAvatarProps',
  },
  'invite-user-modal': {
    id: 'invite-user-modal',
    label: 'Invite User Modal',
    labelKey: 'users.metadata.slots.invite-user-modal.label',
    description: 'Modal for inviting new users',
    descriptionKey: 'users.metadata.slots.invite-user-modal.description',
    icon: 'user-plus',
    category: 'form',
    order: 5,
    propsInterface: 'InviteUserModalProps',
  },
  'user-menu': {
    id: 'user-menu',
    label: 'User Menu',
    labelKey: 'users.metadata.slots.user-menu.label',
    description: 'User profile menu dropdown',
    descriptionKey: 'users.metadata.slots.user-menu.description',
    icon: 'menu',
    category: 'action',
    order: 6,
    propsInterface: 'UserMenuProps',
  },
};

/**
 * Users module metadata
 */
export const USERS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-users',
  displayNameKey: 'users.metadata.displayName',
  descriptionKey: 'users.metadata.description',
  displayName: 'Users',
  description: 'Multi-tenant user management with roles and permissions',
  uiSlots: USERS_UI_SLOTS,
  models: ['User', 'Tenant', 'Role', 'Permission', 'Group'],
  collections: [
    'UserCollection',
    'TenantCollection',
    'RoleCollection',
    'PermissionCollection',
    'GroupCollection',
  ],
};
