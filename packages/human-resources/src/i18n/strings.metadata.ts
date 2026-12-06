/** Framework-owned metadata; record and protocol values remain unchanged. */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const metadataMessages = defineMessages({
  'human_resources.metadata.human_resources_ui_slots.employee_list.label':
    'Employee List',
  'human_resources.metadata.human_resources_ui_slots.employee_list.description':
    'Table of employees with position, worker type, status and start date',
  'human_resources.metadata.human_resources_ui_slots.employee_form.label':
    'Employee Form',
  'human_resources.metadata.human_resources_ui_slots.employee_form.description':
    'Hire or edit form for the employment fields a host manages',
  'human_resources.metadata.human_resources_ui_slots.person_qualifications.label':
    'Person Qualifications',
  'human_resources.metadata.human_resources_ui_slots.person_qualifications.description':
    "One person's qualifications with their expiry state",
  'human_resources.metadata.human_resources_ui_slots.expiring_qualifications_list.label':
    'Expiring Qualifications List',
  'human_resources.metadata.human_resources_ui_slots.expiring_qualifications_list.description':
    'Qualifications expiring soon across people, soonest first',
  'human_resources.metadata.human_resources_module_meta.displayname':
    'Human Resources',
  'human_resources.metadata.human_resources_module_meta.description':
    'Employment records with dated terms, and qualifications with expiry',
  'human_resources.recipes.human_resources.people.label': 'Employees',
  'human_resources.recipes.human_resources.people.summary':
    'Keep a record of who works for you and in what role. Only people can see it; agents cannot read it.',
  'human_resources.recipes.human_resources.people.section.label': 'Staff',
  'human_resources.recipes.human_resources.people.section.description':
    'The people who work for you.',
  'human_resources.recipes.human_resources.people.nav.employment.label':
    'Employees',
  'human_resources.recipes.human_resources.people.nav.employment.description':
    'Everyone who works for you, with their role and status.',
  'human_resources.recipes.human_resources.people.nav.employment.noun':
    'employee',
  'human_resources.recipes.human_resources.people.options.employment.fields.profileid.label':
    'Person',
  'human_resources.recipes.human_resources.people.options.employmentterm.fields.employmentid.label':
    'Person',
  'human_resources.recipes.human_resources.people.options.employmentterm.fields.startedon.label':
    'First day',
  'human_resources.recipes.human_resources.people.options.employmentterm.fields.endedon.label':
    'Last day',
  'human_resources.recipes.human_resources.qualifications.label':
    'Qualifications',
  'human_resources.recipes.human_resources.qualifications.summary':
    'Track the certificates and training your people hold, and when they run out. Only people can see it; agents cannot read it.',
  'human_resources.recipes.human_resources.qualifications.section.label':
    'Staff',
  'human_resources.recipes.human_resources.qualifications.section.description':
    'The people who work for you.',
  'human_resources.recipes.human_resources.qualifications.nav.qualification.label':
    'Qualifications',
  'human_resources.recipes.human_resources.qualifications.nav.qualification.description':
    'The certificates, licences and training your people can hold.',
  'human_resources.recipes.human_resources.qualifications.nav.qualification.noun':
    'qualification',
  'human_resources.recipes.human_resources.qualifications.nav.heldqualification.label':
    'Held qualifications',
  'human_resources.recipes.human_resources.qualifications.nav.heldqualification.description':
    'Who holds which qualification, and when it runs out.',
  'human_resources.recipes.human_resources.qualifications.nav.heldqualification.noun':
    'held qualification',
  'human_resources.recipes.human_resources.qualifications.options.heldqualification.fields.qualificationid.label':
    'Qualification',
  'human_resources.recipes.human_resources.qualifications.options.heldqualification.fields.profileid.label':
    'Person',
});
