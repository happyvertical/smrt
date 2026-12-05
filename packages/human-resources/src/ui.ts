/**
 * Human Resources Module UI Slot Declarations
 *
 * UI extension points for the HR module. Components are implemented in the
 * ./svelte subpath and are props-driven: hosts load records through the
 * services and pass plain view objects.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Human resources module UI slots
 */
export const HUMAN_RESOURCES_UI_SLOTS: Record<string, ModuleUISlot> = {
  'employee-list': {
    id: 'employee-list',
    label: 'Employee List',
    labelKey:
      'human_resources.metadata.human_resources_ui_slots.employee_list.label',
    description:
      'Table of employees with position, worker type, status and start date',
    descriptionKey:
      'human_resources.metadata.human_resources_ui_slots.employee_list.description',
    icon: 'list',
    category: 'list',
    order: 1,
    propsInterface: 'EmployeeListProps',
  },
  'employee-form': {
    id: 'employee-form',
    label: 'Employee Form',
    labelKey:
      'human_resources.metadata.human_resources_ui_slots.employee_form.label',
    description: 'Hire or edit form for the employment fields a host manages',
    descriptionKey:
      'human_resources.metadata.human_resources_ui_slots.employee_form.description',
    icon: 'edit',
    category: 'form',
    order: 2,
    propsInterface: 'EmployeeFormProps',
  },
  'person-qualifications': {
    id: 'person-qualifications',
    label: 'Person Qualifications',
    labelKey:
      'human_resources.metadata.human_resources_ui_slots.person_qualifications.label',
    description: "One person's qualifications with their expiry state",
    descriptionKey:
      'human_resources.metadata.human_resources_ui_slots.person_qualifications.description',
    icon: 'badge',
    category: 'display',
    order: 3,
    propsInterface: 'PersonQualificationsProps',
  },
  'expiring-qualifications-list': {
    id: 'expiring-qualifications-list',
    label: 'Expiring Qualifications List',
    labelKey:
      'human_resources.metadata.human_resources_ui_slots.expiring_qualifications_list.label',
    description: 'Qualifications expiring soon across people, soonest first',
    descriptionKey:
      'human_resources.metadata.human_resources_ui_slots.expiring_qualifications_list.description',
    icon: 'clock',
    category: 'list',
    order: 4,
    propsInterface: 'ExpiringQualificationsListProps',
  },
};

/**
 * Human resources module metadata
 */
export const HUMAN_RESOURCES_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-human-resources',
  displayName: 'Human Resources',
  displayNameKey:
    'human_resources.metadata.human_resources_module_meta.displayname',
  description:
    'Employment records with dated terms, and qualifications with expiry',
  descriptionKey:
    'human_resources.metadata.human_resources_module_meta.description',
  uiSlots: HUMAN_RESOURCES_UI_SLOTS,
  models: [
    'Employment',
    'EmploymentTerm',
    'EmploymentChange',
    'Qualification',
    'HeldQualification',
    'HeldQualificationChange',
  ],
  collections: [
    'EmploymentCollection',
    'EmploymentTermCollection',
    'EmploymentChangeCollection',
    'QualificationCollection',
    'HeldQualificationCollection',
    'HeldQualificationChangeCollection',
  ],
};
