/**
 * @happyvertical/smrter
 *
 * Periodic introspection, viewer-scoped daily logs, curated evidence, and
 * governed model tuning for the smrt framework (#6559, #6562, #6563, #6564).
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must stay first and free of Node-only / Svelte / SDK imports so
// `pnpm check:node-roots` and browser bundling both pass.
import './__smrt-register__.js';
import './prompts.js';

import { ensureSmrterPermissionsRegistered } from './permissions.js';

export {
  type CanaryWatchConfig,
  type HeldOutEvaluationEvidence,
  LEARNING_TRACK_RECIPES,
  LEARNING_TRACK_ROUTES,
  LEARNING_TRACK_STATUSES,
  LearningTrack,
  LearningTrackCollection,
  type LearningTrackOptions,
  type LearningTrackRecipe,
  type LearningTrackRoute,
  type LearningTrackSelector,
  type LearningTrackStatus,
  type LearningTrackTarget,
  type ListLearningTracksOptions,
  SMRTER_LEARNING_TRACK_SOURCE_TYPE,
  type StudioModelCandidate,
} from './models/LearningTrack.js';
export {
  type ListCuratedCasesOptions,
  MAX_CURATED_CASE_LINEAGE_REFS,
  SMRTER_CURATED_CASE_SOURCE_TYPE,
  SMRTER_CURATED_CASE_STATUSES,
  SMRTER_VERIFICATION_KINDS,
  SmrterCuratedCase,
  SmrterCuratedCaseCollection,
  type SmrterCuratedCaseOptions,
  type SmrterCuratedCaseStatus,
  type SmrterVerificationKind,
} from './models/SmrterCuratedCase.js';
export {
  SMRTER_DAILY_LOG_STATUSES,
  SmrterDailyLog,
  type SmrterDailyLogCanaryAlert,
  SmrterDailyLogCollection,
  type SmrterDailyLogEvidenceMetrics,
  type SmrterDailyLogMetrics,
  type SmrterDailyLogOptions,
  type SmrterDailyLogStatus,
  type SmrterDailyLogTriageMetrics,
} from './models/SmrterDailyLog.js';
export {
  type ListDatasetRevisionsOptions,
  SMRTER_DATASET_REVISION_SOURCE_TYPE,
  SmrterDatasetRevision,
  SmrterDatasetRevisionCollection,
  type SmrterDatasetRevisionOptions,
} from './models/SmrterDatasetRevision.js';
export {
  computeTriageFingerprint,
  defaultRungForTriageCategory,
  type ListTriageItemsOptions,
  MAX_TRIAGE_EVIDENCE_REFS,
  MAX_TRIAGE_PROCESSED_SIGNAL_IDS,
  SMRTER_TRIAGE_CATEGORIES,
  SMRTER_TRIAGE_STATUSES,
  type SmrterTriageCategory,
  SmrterTriageItem,
  SmrterTriageItemCollection,
  type SmrterTriageItemOptions,
  type SmrterTriageRung,
  type SmrterTriageStatus,
  type TriageFingerprintInput,
} from './models/SmrterTriageItem.js';
export {
  SMRTER_WATERMARK_SOURCES,
  SmrterWatermark,
  SmrterWatermarkCollection,
  type SmrterWatermarkOptions,
  type SmrterWatermarkSource,
} from './models/SmrterWatermark.js';
export {
  assertSmrterPermission,
  ensureSmrterPermissionsRegistered,
  hasExplicitSmrterSourceReadGrant,
  registerSmrterPermissions,
  SMRTER_EVIDENCE_EXPORT_PERMISSION,
  SMRTER_EVIDENCE_EXPORT_PERMISSION_DEF,
  SMRTER_EVIDENCE_REVIEW_PERMISSION,
  SMRTER_EVIDENCE_REVIEW_PERMISSION_DEF,
  SMRTER_PERMISSION_DEFINITIONS,
  SMRTER_TRACKS_MANAGE_PERMISSION,
  SMRTER_TRACKS_MANAGE_PERMISSION_DEF,
  type SmrterActorInput,
  SmrterPermissionDeniedError,
  type SmrterPrincipal,
  SmrterSourceAccessDeniedError,
  smrterPrincipalFromPermissions,
  smrterProjectReadPermission,
  smrterSourceReadPermission,
  toReferenceViewer,
  toSmrterPrincipal,
} from './permissions.js';
export { smrterDailyLogNarrativePrompt } from './prompts.js';
export {
  buildStudioPromptSignature,
  type CrossSplitConflictKind,
  canonicalDigest,
  canonicalJson,
  detectCrossSplitPromptConflict,
  differsByAtMostOneEdit,
  inspectStudioSensitiveText,
  MAX_STUDIO_FULL_CASES,
  MAX_STUDIO_FULL_EXPORT_BYTES,
  MAX_STUDIO_FULL_TEXT_LENGTH,
  MAX_STUDIO_TRAINING_ONLY_CASES,
  MAX_STUDIO_TRAINING_ONLY_EXPORT_BYTES,
  MAX_STUDIO_TRAINING_ONLY_TEXT_LENGTH,
  MIN_STUDIO_TRAINING_ONLY_CASES,
  normalizeStudioRedactions,
  normalizeStudioText,
  SMRTER_EXPORT_MODES,
  type SmrterExportMode,
  STUDIO_DATASET_SPLITS,
  STUDIO_REDACTION_KINDS,
  STUDIO_SENSITIVE_PATTERNS,
  STUDIO_TRAINING_ONLY_SPLITS,
  type StudioDatasetCase,
  type StudioDatasetCaseReview,
  type StudioDatasetExport,
  type StudioDatasetManifest,
  type StudioDatasetRevisionEnvelope,
  type StudioDatasetSplit,
  type StudioPromptSignature,
  type StudioRedactionKind,
  StudioValidationError,
  tokenizeStudioPrompt,
  tokenMultisetCounts,
  tokenMultisetDiceSimilarity,
  unicodeCodePointLength,
  utf8ByteLength,
  validateStudioBoundedText,
  validateStudioIdentifier,
  validateStudioIsoInstant,
  validateStudioSha256Digest,
  verifyStudioDatasetExport,
  verifyStudioDatasetManifest,
} from './utils/studio-contract.js';

ensureSmrterPermissionsRegistered();
