import { definePrompt } from '@happyvertical/smrt-prompts';

/**
 * Optional anomaly-window summary prompt (#6562).
 *
 * Green windows NEVER invoke this prompt (0 LLM calls). When an operator
 * explicitly enables anomaly narrative generation on a non-green window, calls
 * go exclusively through `createTrackedAiClient` with this registered prompt key.
 */
export const smrterDailyLogNarrativePrompt = definePrompt({
  key: 'smrter.dailyLog.narrative',
  template: `Summarize operational anomalies for project window {windowKey} using structural metrics only.

Status: {status}
Runs: {runCount} (failed: {failedRunCount}, degraded: {degradedRunCount}, waitingApproval: {waitingApprovalCount})
Open questions: {openQuestionCount}
Retrieval gaps: {retrievalGapCount}

Return a single concise operational status line with no sensitive payloads.`,
  ai: { profile: 'cheap', temperature: 0.0 },
  editable: {
    template: true,
    profile: true,
    model: true,
    params: true,
  },
});
