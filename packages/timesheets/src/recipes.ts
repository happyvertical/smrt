/**
 * Declared recipes for smrt-timesheets (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { ServiceTimeEntry } from './models/service-time-entry.js';

/** Time entries: Record who worked how long on what, for approval. */
export class TimeEntriesRecipe extends SmrtRecipe {
  static id = 'timesheets.time-entries';
  static help = './time-entries.recipe.md';
  static label = 'Time entries';
  static labelKey = 'timesheets.recipes.time_entries';
  static summary = 'Record who worked how long on what, for approval.';
  static summaryKey =
    'timesheets.recipes.record_who_worked_how_long_on_what_for_approval';
  static synonyms = [
    'timesheets',
    'time tracking',
    'hours',
    'billable hours',
    'timecards',
  ];
  static section = {
    id: 'work',
    label: 'Work',
    labelKey: 'timesheets.recipes.work',
    icon: 'wrench',
    description: 'Time and costs: the work behind each job.',
    descriptionKey:
      'timesheets.recipes.time_and_costs_the_work_behind_each_job',
  };
  static models = [ServiceTimeEntry];
  static nav = [
    {
      label: 'Time entries',
      labelKey: 'timesheets.recipes.time_entries',
      model: ServiceTimeEntry,
      icon: 'fileText',
      description:
        'Hours worked, by person and by job, from draft to approved.',
      descriptionKey:
        'timesheets.recipes.hours_worked_by_person_and_by_job_from_draft_to_approved',
    },
  ];
  static options = {
    ServiceTimeEntry: {
      fields: {
        participantProfileId: {
          label: 'Person',
          labelKey: 'timesheets.recipes.person',
          order: 1,
        },
        description: {
          order: 2,
          help: 'What the time was spent on, in a few words.',
          helpKey:
            'timesheets.recipes.what_the_time_was_spent_on_in_a_few_words',
        },
        startedAt: {
          label: 'Started',
          labelKey: 'timesheets.recipes.started',
          order: 3,
        },
        endedAt: {
          label: 'Ended',
          labelKey: 'timesheets.recipes.ended',
          order: 4,
        },
        durationSeconds: {
          label: 'Duration (seconds)',
          labelKey: 'timesheets.recipes.duration_seconds',
          order: 5,
          help: 'Whole seconds: 3600 is one hour.',
          helpKey: 'timesheets.recipes.whole_seconds_3600_is_one_hour',
        },
        workRefId: {
          label: 'Work reference',
          labelKey: 'timesheets.recipes.work_reference',
          order: 6,
          help: 'The job, project or case this time belongs to.',
          helpKey:
            'timesheets.recipes.the_job_project_or_case_this_time_belongs_to',
        },
        workRefType: { visibility: 'hidden' },
        participantKind: { default: 'human', visibility: 'hidden' },
        agentRef: { visibility: 'hidden' },
        source: { default: 'manual', visibility: 'hidden' },
        evidence: { visibility: 'hidden' },
        // Submit, approve and correct are ServiceEvidenceService actions: they
        // stamp who and when, and approval writes the charge and pay
        // snapshots. ServiceTimeEntry.save() accepts a bare status change, so
        // a form must never edit the status or its trail.
        status: { visibility: 'hidden', locked: true },
        submittedAt: { visibility: 'hidden', locked: true },
        submittedByProfileId: { visibility: 'hidden', locked: true },
        approvedAt: { visibility: 'hidden', locked: true },
        approvedByProfileId: { visibility: 'hidden', locked: true },
        approvalPath: { visibility: 'hidden', locked: true },
        rejectedAt: { visibility: 'hidden', locked: true },
        rejectedByProfileId: { visibility: 'hidden', locked: true },
        rejectionReason: { visibility: 'hidden', locked: true },
        correctionOfId: { visibility: 'hidden', locked: true },
        metadata: { visibility: 'hidden' },
      },
    },
  } as const;
}
