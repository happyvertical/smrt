import { SmrtRecipe } from '@happyvertical/smrt-core';
import { AuditLog } from './models/AuditLog.js';
import { Profile } from './models/Profile.js';
import { ProfileType } from './models/ProfileType.js';

/** Identity prerequisites for recipes that create people or organizations. */
export class ProfileIdentityRecipe extends SmrtRecipe {
  static id = 'profiles.identity';
  static label = 'People and organizations';
  static labelKey = 'profiles.recipes.identity.label';
  static summary =
    'Name and classify the people and organizations you work with.';
  static summaryKey = 'profiles.recipes.identity.summary';
  static help = './help/identity.md';
  static section = {
    id: 'people',
    label: 'People',
    labelKey: 'profiles.recipes.identity.section.label',
    icon: 'users',
    description: 'The people and organizations your business works with.',
    descriptionKey: 'profiles.recipes.identity.section.description',
  };
  static models = [Profile, ProfileType];
  static nav = [];
}

/** Authorized record history in the application activity feed. */
export class AuditLogRecipe extends SmrtRecipe {
  static id = 'profiles.audit-log';
  static label = 'Activity log';
  static labelKey = 'profiles.recipes.audit_log.label';
  static summary = 'Review who changed a record and when.';
  static summaryKey = 'profiles.recipes.audit_log.summary';
  static synonyms = ['audit trail', 'record history', 'activity'];
  static group = {
    id: 'activity',
    label: 'Activity',
    labelKey: 'profiles.recipes.audit_log.group.label',
    summary: 'Review authorized record history independently of messaging.',
    summaryKey: 'profiles.recipes.audit_log.group.summary',
  };
  static section = {
    id: 'activity',
    label: 'Activity',
    labelKey: 'profiles.recipes.audit_log.section.label',
    icon: 'book',
    description: 'See who changed records and why.',
    descriptionKey: 'profiles.recipes.audit_log.section.description',
  };
  static models = [AuditLog];
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'route',
      path: '/activity',
      export: '@happyvertical/smrt-svelte#ActivityList',
      label: 'Activity log',
      labelKey: 'profiles.recipes.audit_log.surfaces.0.label',
    },
  ] as const;
  static providers = [
    {
      id: 'audit-trail',
      kind: 'activity',
      options: ['audit-log'],
      required: true,
    },
  ];
  static demoSeed = {
    data: {
      entries: [
        {
          id: 'demo-audit',
          title: 'Demo colleague · updated',
          detail: 'Approved a fictional record.',
          occurredAt: '2026-01-01T12:00:00Z',
          href: null,
        },
      ],
    },
  };
  // Audit readers are host-authorized; do not advertise a generic model route.
  static nav = [];
  static help = './help/audit-log.md';
}
