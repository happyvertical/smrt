import type { DurableAttentionItem } from '@happyvertical/smrt-attention';
import type { ScopedReference } from '@happyvertical/smrt-core';
import type { RetrievalGap } from '@happyvertical/smrt-projects';
import type { ProjectQuestionRecord } from '@happyvertical/smrt-projects/svelte/questions';
import type { SmrterDailyLogStatus } from '../models/SmrterDailyLog.js';

/** One permitted evidence entry resolved against the current viewer's permissions. */
export interface RenderedDailyLogEvidenceItem {
  reference: ScopedReference;
  summary: string;
  stale: boolean;
  currentRevision?: string | number;
}

/**
 * One question entry inside a rendered Daily Log:
 * - `inline-card` embeds `ProjectQuestionCard` when the viewer may answer inline;
 * - `attention-link` renders a read-only `DurableAttentionItem` link-out otherwise.
 */
export type RenderedDailyLogQuestionEntry =
  | {
      mode: 'inline-card';
      questionId: string;
      question: ProjectQuestionRecord;
    }
  | {
      mode: 'attention-link';
      questionId: string;
      attentionItem: DurableAttentionItem;
    };

/** Viewer-scoped projection of a persisted `SmrterDailyLog`. */
export interface RenderedDailyLogView {
  id: string;
  projectId: string;
  windowKey: string;
  windowStartIso: string;
  windowEndIso: string;
  status: SmrterDailyLogStatus;
  runCount: number;
  completedRunCount: number;
  failedRunCount: number;
  degradedRunCount: number;
  waitingApprovalCount: number;
  callCount: number;
  totalTokens: number;
  estimatedCostUsd: number;
  outcomeCount: number;
  openQuestionCount: number;
  introspectionLlmCalls: number;
  revision: number;
  evidence: RenderedDailyLogEvidenceItem[];
  omittedEvidenceCount: number;
  questions: RenderedDailyLogQuestionEntry[];
  retrievalGaps: RetrievalGap[];
  narrativeSummary?: string;
}

export function dailyLogBadgeVariant(
  status: SmrterDailyLogStatus | string,
): 'success' | 'warning' | 'error' | 'neutral' {
  switch (status) {
    case 'green':
      return 'success';
    case 'attention':
      return 'warning';
    case 'degraded':
      return 'error';
    default:
      return 'neutral';
  }
}
