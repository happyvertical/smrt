/**
 * Declared ingestion workflows for applications that provide an authenticated
 * intake-review host (#3725).
 *
 * These recipes describe the user-facing inbox and review work. They do not
 * expose the ingestion records as generic CRUD models: all reads and writes
 * continue through the host's scoped service callbacks.
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import {
  IntakeAction,
  IntakeAnalysis,
  IntakeEvidence,
  IntakeItem,
  IntakeReviewDecision,
} from './models.js';

/** Incoming material that needs authenticated human attention. */
export class IngestionInboxRecipe extends SmrtRecipe {
  static id = 'ingestion.inbox';
  static help = './ingestion-inbox.recipe.md';
  static label = 'Ingestion inbox';
  static labelKey = 'ingestion.recipes.ingestion.inbox.label';
  static summary =
    'Review incoming material and see which items need attention.';
  static summaryKey = 'ingestion.recipes.ingestion.inbox.summary';
  static synonyms = ['intake inbox', 'incoming documents', 'review queue'];
  static group = {
    id: 'ingestion',
    label: 'Ingestion',
    labelKey: 'ingestion.recipes.ingestion.inbox.group.label',
    summary: 'Review incoming material safely before it can change records.',
    summaryKey: 'ingestion.recipes.ingestion.inbox.group.summary',
  };
  static section = {
    id: 'ingestion',
    label: 'Ingestion',
    labelKey: 'ingestion.recipes.ingestion.inbox.section.label',
    icon: 'archive',
    description: 'Incoming material and its authenticated review workflow.',
    descriptionKey: 'ingestion.recipes.ingestion.inbox.section.description',
  };
  static models = [IntakeItem, IntakeEvidence];
  // The route component renders in a browser, but its authenticated review host
  // and package dependency closure require a server.
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'route',
      path: '/ingestion/inbox',
      export: '@happyvertical/smrt-ingestion/svelte#IntakeInbox',
      label: 'Ingestion inbox',
      labelKey:
        'ingestion.recipes.ingestion.inbox.surfaces._happyvertical_smrt_ingestion_svelte_intakeinbox.label',
    },
  ] as const;
  // These models have no generated screens; hosts mount the route above.
  static nav = [];
}

/** Revision-bound human review of proposed actions. */
export class IngestionReviewRecipe extends SmrtRecipe {
  static id = 'ingestion.review';
  static help = './ingestion-review.recipe.md';
  static label = 'Ingestion review';
  static labelKey = 'ingestion.recipes.ingestion.review.label';
  static summary =
    'Inspect evidence and approve, change, reject, or defer proposed actions.';
  static summaryKey = 'ingestion.recipes.ingestion.review.summary';
  static synonyms = ['intake review', 'proposal review', 'human approval'];
  static group = {
    id: 'ingestion',
    label: 'Ingestion',
    labelKey: 'ingestion.recipes.ingestion.review.group.label',
    summary: 'Review incoming material safely before it can change records.',
    summaryKey: 'ingestion.recipes.ingestion.review.group.summary',
  };
  static section = {
    id: 'ingestion',
    label: 'Ingestion',
    labelKey: 'ingestion.recipes.ingestion.review.section.label',
    icon: 'archive',
    description: 'Incoming material and its authenticated review workflow.',
    descriptionKey: 'ingestion.recipes.ingestion.review.section.description',
  };
  static models = [
    IntakeItem,
    IntakeEvidence,
    IntakeAnalysis,
    IntakeAction,
    IntakeReviewDecision,
  ];
  // The route component renders in a browser, but its authenticated review host
  // and package dependency closure require a server.
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'route',
      path: '/ingestion/review',
      export: '@happyvertical/smrt-ingestion/svelte#IntakeReview',
      label: 'Ingestion review',
      labelKey:
        'ingestion.recipes.ingestion.review.surfaces._happyvertical_smrt_ingestion_svelte_intakereview.label',
    },
  ] as const;
  // These models have no generated screens; hosts mount the route above.
  static nav = [];
}
