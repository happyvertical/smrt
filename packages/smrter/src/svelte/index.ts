/**
 * @happyvertical/smrter/svelte
 *
 * Viewer-scoped expandable Daily Log Svelte 5 component (#6562).
 *
 * @packageDocumentation
 */

import type { ComponentProps } from 'svelte';
import SmrterDailyLogView from './components/SmrterDailyLogView.svelte';

export { SmrterDailyLogView };
export type SmrterDailyLogViewProps = ComponentProps<typeof SmrterDailyLogView>;

export {
  dailyLogBadgeVariant,
  type RenderedDailyLogEvidenceItem,
  type RenderedDailyLogQuestionEntry,
  type RenderedDailyLogTriageItem,
  type RenderedDailyLogTriageSummary,
  type RenderedDailyLogView,
  triageRungBadgeVariant,
} from './types.js';
