/**
 * @happyvertical/smrter/server
 *
 * Server-side introspection services and viewer-scoped Daily Log rendering (#6562).
 *
 * @packageDocumentation
 */

import './__smrt-register__.js';
import './prompts.js';

export {
  SMRTER_DAILY_LOG_STATUSES,
  SmrterDailyLog,
  SmrterDailyLogCollection,
  type SmrterDailyLogMetrics,
  type SmrterDailyLogOptions,
  type SmrterDailyLogStatus,
} from './models/SmrterDailyLog.js';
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
export { smrterDailyLogNarrativePrompt } from './prompts.js';
export {
  DailyLogService,
  type DailyLogServiceOptions,
  type DailyWindowBounds,
  type QuestionViewerAccessDecision,
  type RenderDailyLogOptions,
  type RunDailyIntrospectionPassInput,
  type RunDailyIntrospectionPassResult,
  resolveDailyWindowBounds,
} from './services/daily-log-service.js';
export {
  QUICK_CHECK_CONTEXT_MARKER,
  QUICK_CHECK_EVALUATION_METRIC,
  QUICK_CHECK_OPTION_IDS,
  QUICK_CHECK_OPTIONS,
  QUICK_CHECK_RECEIPT_SCOPE,
  type QuickCheckCandidate,
  type QuickCheckOptionId,
  QuickCheckService,
  type QuickCheckServiceOptions,
  type QuickCheckUncertaintyReason,
  type RecordQuickCheckAnswerInput,
  type RecordQuickCheckAnswerResult,
  type SelectAndAskQuickChecksInput,
  type SelectAndAskQuickChecksResult,
} from './services/quick-check-service.js';
export {
  AI_USAGE_SOURCE_TYPE,
  assertUnprivilegedRung2Principal,
  buildStructuralEnvelope,
  clearModelGapNominationSinks,
  createManagedProjectIssueAdapter,
  createSmrterTriageReflectionPrincipal,
  DIRECTIVE_PROPOSAL_SOURCE_TYPE,
  FORBIDDEN_RUNG2_PERMISSIONS,
  type InstructionProposalAdapter,
  type InstructionProposalRequest,
  type InstructionProposalResult,
  type IssueFilingAdapter,
  type IssueFilingRequest,
  type IssueFilingResult,
  type ModelGapNomination,
  type ModelGapNominationSink,
  PERSONA_FEEDBACK_SOURCE_TYPE,
  type RunTriagePassInput,
  type RunTriagePassResult,
  registerModelGapNominationSink,
  SMRT_JOB_SOURCE_TYPE,
  SMRTER_TRIAGE_SOURCE_TYPE,
  type StructuralEnvelope,
  type StructuralEnvelopeInput,
  type TierBindingRecommendation,
  type TriageJobSignal,
  type TriageMode,
  TriageService,
  type TriageServiceOptions,
  type TriageUsageSignal,
} from './services/triage-service.js';
export type {
  RenderedDailyLogEvidenceItem,
  RenderedDailyLogQuestionEntry,
  RenderedDailyLogTriageItem,
  RenderedDailyLogTriageSummary,
  RenderedDailyLogView,
} from './svelte/types.js';
