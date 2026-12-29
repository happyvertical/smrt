import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Membership } from './models/Membership.js';
import { Permission } from './models/Permission.js';
import { ResourceGrant } from './models/ResourceGrant.js';
import { Role } from './models/Role.js';
import { Session } from './models/Session.js';
import { User } from './models/User.js';

/** Sign in through an application-authorized password, link, OIDC, or passkey flow. */
export class UsersSignInRecipe extends SmrtRecipe {
  static group = {
    id: 'account-access',
    label: 'Account access',
    labelKey: 'users.recipes.sign_in.group.label',
    summary: 'Sign in and manage account sessions.',
    summaryKey: 'users.recipes.sign_in.group.summary',
  };
  static section = {
    id: 'account-security',
    label: 'Account security',
    labelKey: 'users.recipes.sign_in.section.label',
    icon: 'settings',
    description: 'Review account access and active sessions.',
    descriptionKey: 'users.recipes.sign_in.section.description',
  };
  static id = 'users.sign-in';
  static label = 'Sign in';
  static labelKey = 'users.recipes.sign_in.label';
  static summary =
    'Access an account through an application-authorized sign-in flow.';
  static summaryKey = 'users.recipes.sign_in.summary';
  static synonyms = ['log in', 'authentication', 'single sign-on'];
  static models = [User, Session];
  static providers = [
    {
      id: 'oidc',
      kind: 'oauth',
      options: ['oidc'],
      required: false,
    },
  ] as const;
  static surfaces = [
    {
      kind: 'settings-panel',
      export: '@happyvertical/smrt-users/svelte#AccountSecurityPanel',
      label: 'Account security',
      labelKey: 'users.recipes.sign_in.surfaces.0.label',
    },
  ] as const;
  static nav = [
    {
      label: 'Security sessions',
      labelKey: 'users.recipes.sign_in.nav.0.label',
      model: Session,
      icon: 'settings',
      description: 'Review active sessions and sign out unrecognized devices.',
      descriptionKey: 'users.recipes.sign_in.nav.0.description',
      noun: 'security session',
      nounKey: 'users.recipes.sign_in.nav.0.noun',
    },
  ];
  static help = './users-sign-in.recipe.md';
  static options = {
    Session: {
      fields: {
        deviceEnrollmentBinding: { visibility: 'hidden', locked: true },
        tokenHash: { visibility: 'hidden', locked: true },
      },
      exposure: { api: false, mcp: false, cli: false },
    },
  } as const;
}

/** Manage tenant roles, permission grants, memberships, and record sharing. */
export class UsersRolesAndPermissionsRecipe extends SmrtRecipe {
  static group = {
    id: 'account-access',
    label: 'Account access',
    labelKey: 'users.recipes.roles_permissions.group.label',
    summary: 'Sign in and manage account sessions.',
    summaryKey: 'users.recipes.roles_permissions.group.summary',
  };
  static section = {
    id: 'access-control',
    label: 'Access control',
    labelKey: 'users.recipes.roles_permissions.section.label',
    icon: 'users',
    description: 'Manage tenant roles, permissions, and reviewed sharing.',
    descriptionKey: 'users.recipes.roles_permissions.section.description',
  };
  static id = 'users.roles-and-permissions';
  static label = 'Roles and permissions';
  static labelKey = 'users.recipes.roles_permissions.label';
  static summary =
    'Manage tenant roles, memberships, permissions, and controlled sharing.';
  static summaryKey = 'users.recipes.roles_permissions.summary';
  static synonyms = ['access control', 'rbac', 'sharing'];
  static models = [Role, Permission, Membership, ResourceGrant];
  static nav = [
    {
      label: 'Roles',
      labelKey: 'users.recipes.roles_permissions.nav.0.label',
      model: Role,
      icon: 'users',
      description: 'Define tenant permission bundles.',
      descriptionKey: 'users.recipes.roles_permissions.nav.0.description',
      noun: 'role',
      nounKey: 'users.recipes.roles_permissions.nav.0.noun',
    },
    {
      label: 'Permissions',
      labelKey: 'users.recipes.roles_permissions.nav.1.label',
      model: Permission,
      icon: 'settings',
      description: 'Review operations available to roles.',
      descriptionKey: 'users.recipes.roles_permissions.nav.1.description',
      noun: 'permission',
      nounKey: 'users.recipes.roles_permissions.nav.1.noun',
    },
  ];
  static help = './users-roles-and-permissions.recipe.md';
  static options = {
    ResourceGrant: { exposure: { api: false, mcp: false, cli: false } },
  } as const;
}
