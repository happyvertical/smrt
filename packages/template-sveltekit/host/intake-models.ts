// The models document intake stores through, registered by the host and never
// offered as recipes, REST or MCP (see host-owned.ts). Ids only: this file
// imports nothing so the host build and its boot step can read it freely.

/** smrt-ingestion's own records: the receipt, its evidence, analysis and review. */
const INGESTION_MODELS = [
  'IntakeItem',
  'IntakeEvidence',
  'IntakeAnalysis',
  'IntakeAnalysisAttempt',
  'IntakePlan',
  'IntakeAction',
  'IntakeProposal',
  'IntakeReviewDecision',
  'IntakeExecution',
  'IntakeFeedback',
  'IntakeDispatch',
  'IntakeDisposition',
  'IntakeDeletion',
].map((name) => `@happyvertical/smrt-ingestion:${name}`);

/** smrt-assets keeps the stored original of every evidence part. */
const ASSET_MODELS = [
  'Asset',
  'AssetAssociation',
  'AssetMetafield',
  'AssetStatus',
  'AssetTag',
  'AssetType',
  'Folder',
].map((name) => `@happyvertical/smrt-assets:${name}`);

/** smrt-tags: AssetTag points at it, so its tables must exist with assets'. */
const TAG_MODELS = ['Tag', 'TagAlias'].map(
  (name) => `@happyvertical/smrt-tags:${name}`,
);

/** Every model a boot registers for intake. Additive: boot creates what is missing. */
export const INTAKE_MODEL_IDS: readonly string[] = [
  ...INGESTION_MODELS,
  ...ASSET_MODELS,
  ...TAG_MODELS,
];

/** The packages those models come from; all must be installed for the host to build. */
export const INTAKE_PACKAGES = [
  '@happyvertical/smrt-assets',
  '@happyvertical/smrt-ingestion',
  '@happyvertical/smrt-tags',
] as const;
