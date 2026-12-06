/**
 * Declared recipes for smrt-human-resources (#4409, #4437): user-facing units
 * of functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Employment, EmploymentTerm } from './employment/models.js';
import { HeldQualification, Qualification } from './qualifications/models.js';

/**
 * Employees: who works for you, in what role. UI-only (#4440): employment
 * records are the most sensitive data in the box, so every model stays closed
 * to the generated API, MCP and CLI and agents cannot read them.
 */
export class HumanResourcesPeopleRecipe extends SmrtRecipe {
  static id = 'human-resources.people';
  static help = './people.recipe.md';
  static label = 'Employees';
  static labelKey = 'human_resources.recipes.human_resources.people.label';
  static summary =
    'Keep a record of who works for you and in what role. Only people can see it; agents cannot read it.';
  static summaryKey = 'human_resources.recipes.human_resources.people.summary';
  static synonyms = [
    'hr',
    'human resources',
    'staff',
    'people',
    'team',
    'workers',
  ];
  static exposure = 'ui-only' as const;
  static section = {
    id: 'staff',
    label: 'Staff',
    labelKey: 'human_resources.recipes.human_resources.people.section.label',
    icon: 'users',
    description: 'The people who work for you.',
    descriptionKey:
      'human_resources.recipes.human_resources.people.section.description',
  };
  static models = [Employment, EmploymentTerm];
  static nav = [
    {
      label: 'Employees',
      labelKey:
        'human_resources.recipes.human_resources.people.nav.employment.label',
      model: Employment,
      icon: 'users',
      description: 'Everyone who works for you, with their role and status.',
      descriptionKey:
        'human_resources.recipes.human_resources.people.nav.employment.description',
      noun: 'employee',
      nounKey:
        'human_resources.recipes.human_resources.people.nav.employment.noun',
    },
  ];
  static options = {
    Employment: {
      fields: {
        profileId: {
          label: 'Person',
          labelKey:
            'human_resources.recipes.human_resources.people.options.employment.fields.profileid.label',
          order: 1,
        },
        employeeNumber: { order: 2 },
        position: { order: 3 },
        workerType: { order: 4 },
        status: { order: 5 },
        tenantId: { visibility: 'hidden' },
        userId: { visibility: 'advanced' },
        employerProfileId: { visibility: 'advanced' },
      },
    },
    EmploymentTerm: {
      fields: {
        employmentId: {
          label: 'Person',
          labelKey:
            'human_resources.recipes.human_resources.people.options.employmentterm.fields.employmentid.label',
          order: 1,
        },
        startedOn: {
          label: 'First day',
          labelKey:
            'human_resources.recipes.human_resources.people.options.employmentterm.fields.startedon.label',
          order: 2,
        },
        endedOn: {
          label: 'Last day',
          labelKey:
            'human_resources.recipes.human_resources.people.options.employmentterm.fields.endedon.label',
          order: 3,
        },
        endReason: { order: 4 },
        tenantId: { visibility: 'hidden' },
      },
    },
  } as const;
}

/**
 * Qualifications: the certificates your people hold. UI-only for the same
 * reason as Employees (#4440).
 */
export class HumanResourcesQualificationsRecipe extends SmrtRecipe {
  static id = 'human-resources.qualifications';
  static help = './qualifications.recipe.md';
  static label = 'Qualifications';
  static labelKey =
    'human_resources.recipes.human_resources.qualifications.label';
  static summary =
    'Track the certificates and training your people hold, and when they run out. Only people can see it; agents cannot read it.';
  static summaryKey =
    'human_resources.recipes.human_resources.qualifications.summary';
  static synonyms = [
    'certifications',
    'certificates',
    'licences',
    'training',
    'first aid',
  ];
  static exposure = 'ui-only' as const;
  static requires = ['human-resources.people'];
  static section = {
    id: 'staff',
    label: 'Staff',
    labelKey:
      'human_resources.recipes.human_resources.qualifications.section.label',
    icon: 'users',
    description: 'The people who work for you.',
    descriptionKey:
      'human_resources.recipes.human_resources.qualifications.section.description',
  };
  static models = [Qualification, HeldQualification];
  static nav = [
    {
      label: 'Qualifications',
      labelKey:
        'human_resources.recipes.human_resources.qualifications.nav.qualification.label',
      model: Qualification,
      icon: 'book',
      description:
        'The certificates, licences and training your people can hold.',
      descriptionKey:
        'human_resources.recipes.human_resources.qualifications.nav.qualification.description',
      noun: 'qualification',
      nounKey:
        'human_resources.recipes.human_resources.qualifications.nav.qualification.noun',
    },
    {
      label: 'Held qualifications',
      labelKey:
        'human_resources.recipes.human_resources.qualifications.nav.heldqualification.label',
      model: HeldQualification,
      icon: 'fileText',
      description: 'Who holds which qualification, and when it runs out.',
      descriptionKey:
        'human_resources.recipes.human_resources.qualifications.nav.heldqualification.description',
      noun: 'held qualification',
      nounKey:
        'human_resources.recipes.human_resources.qualifications.nav.heldqualification.noun',
    },
  ];
  static options = {
    Qualification: {
      fields: {
        name: { order: 1 },
        kind: { order: 2 },
        issuingBody: { order: 3 },
        expires: { order: 4 },
        validityMonths: { order: 5 },
        key: { visibility: 'advanced' },
        scope: { visibility: 'advanced' },
        isActive: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
      },
    },
    HeldQualification: {
      fields: {
        qualificationId: {
          label: 'Qualification',
          labelKey:
            'human_resources.recipes.human_resources.qualifications.options.heldqualification.fields.qualificationid.label',
          order: 1,
        },
        profileId: {
          label: 'Person',
          labelKey:
            'human_resources.recipes.human_resources.qualifications.options.heldqualification.fields.profileid.label',
          order: 2,
        },
        issuedOn: { order: 3 },
        expiresOn: { order: 4 },
        certificateNumber: { order: 5 },
        status: { order: 6 },
        tenantId: { visibility: 'hidden' },
        employmentId: { visibility: 'advanced' },
        verifiedByProfileId: { visibility: 'advanced' },
        verifiedAt: { visibility: 'advanced' },
        documentAssetId: { visibility: 'advanced' },
        renewalOfId: { visibility: 'hidden' },
      },
    },
  } as const;
}
