/**
 * @happyvertical/smrter
 *
 * Periodic introspection, viewer-scoped daily logs, and governed model tuning
 * for the smrt framework (#6559, #6562).
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must stay first and free of Node-only / Svelte / SDK imports so
// `pnpm check:node-roots` and browser bundling both pass.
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
