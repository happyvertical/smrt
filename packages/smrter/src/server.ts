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
export type {
  RenderedDailyLogEvidenceItem,
  RenderedDailyLogQuestionEntry,
  RenderedDailyLogView,
} from './svelte/types.js';
