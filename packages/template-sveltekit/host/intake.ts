// Cookbook host document intake. The intake itself (storage, extraction on
// this machine, the owner's views) is `@happyvertical/smrt-ingestion`'s local
// intake, shared with the App Shell; this file gives it the names this host's
// profiles were created with, which are persisted and so never change.

import {
  createLocalIntake,
  type IntakeNames,
  type LocalIntakeOptions,
  reviewOnlyHandler as localReviewOnlyHandler,
} from '@happyvertical/smrt-ingestion/local-intake';

export * from '@happyvertical/smrt-ingestion/local-intake';

/** Bump when the extraction configuration changes: it is persisted per attempt. */
export const INTAKE_EXTRACTION_CONFIGURATION = 'tricia-intake-pdf-text-v1';

/** The only job handler: it drives claim, extract, complete for one dispatch. */
export const INTAKE_JOB_HANDLER =
  '@happyvertical/smrt-template-sveltekit:intake';

/** The review-only handler: it lets the owner close a document and can do nothing. */
export const INTAKE_REVIEW_HANDLER = 'tricia.intake.review';

const COOKBOOK_INTAKE_NAMES: Partial<IntakeNames> = {
  extractionConfiguration: INTAKE_EXTRACTION_CONFIGURATION,
  jobHandler: INTAKE_JOB_HANDLER,
  reviewHandler: INTAKE_REVIEW_HANDLER,
  policyVersions: ['tricia-app-1', 'tricia-tenant-1', 'tricia-source-1'],
};

export const reviewOnlyHandler: ReturnType<typeof localReviewOnlyHandler> =
  localReviewOnlyHandler({ reviewHandler: INTAKE_REVIEW_HANDLER });

export type CookbookIntakeOptions = Omit<LocalIntakeOptions, 'names'>;

/** This host's intake: the shared local intake under this host's names. */
export function createCookbookIntake(options: CookbookIntakeOptions) {
  return createLocalIntake({ ...options, names: COOKBOOK_INTAKE_NAMES });
}

export type CookbookIntake = ReturnType<typeof createCookbookIntake>;
