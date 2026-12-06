/** Request-local presentation of durable workflow progress; canonical DTOs stay literal. */
import type { AssistantStatus } from '../../../assistant-turn-events.js';
import { feedbackText } from '../../feedback.js';
import { L } from '../../strings.js';
import type {
  AssistantPresentationVariables,
  AssistantWorkflowRun,
} from './assistant-transport.js';

type Translate = (
  key: string,
  variables?: Record<string, string | number>,
) => string;
export interface AssistantDockStatus extends AssistantStatus {
  /** Explicit controller-owned workflow projection, never inferred from label text. */
  workflow?: AssistantWorkflowRun;
}
export function createWorkflowStatus(
  workflow: AssistantWorkflowRun,
): AssistantDockStatus {
  return {
    state:
      workflow.status === 'stopped' || workflow.status === 'failed'
        ? 'idle'
        : 'working',
    label: `Thinking this through · ${workflow.step.name} (${workflow.step.index}/${workflow.step.count})${workflow.note ? ` · ${workflow.note}` : ''}`,
    cancellable: ['running', 'checking', 'waiting-approval'].includes(
      workflow.status,
    ),
    workflow,
  };
}
function hintedText(
  fallback: string,
  key: string | undefined,
  variables: AssistantPresentationVariables | undefined,
  t: Translate,
  hasMessage: (key: string) => boolean,
): string {
  if (!key || !hasMessage(key)) return fallback;
  const named = Object.fromEntries(
    Object.entries(variables ?? {}).map(([name, value]) => [
      name,
      typeof value === 'number' ? value : value === null ? '' : String(value),
    ]),
  );
  return t(key, named);
}
export function formatAssistantDockStatus(
  status: AssistantDockStatus,
  t: Translate,
  locale: string,
  hasMessage: (key: string) => boolean,
): string {
  const workflow = status.workflow;
  if (!workflow) return feedbackText(status.label, t);
  const variables = {
    step: hintedText(
      workflow.step.name,
      workflow.step.nameKey,
      workflow.step.nameVariables,
      t,
      hasMessage,
    ),
    index: new Intl.NumberFormat(locale).format(workflow.step.index),
    count: new Intl.NumberFormat(locale).format(workflow.step.count),
  };
  return workflow.note
    ? t(L['chat.workflow.thinking_step_note'], {
        ...variables,
        note: hintedText(
          workflow.note,
          workflow.noteKey,
          workflow.noteVariables,
          t,
          hasMessage,
        ),
      })
    : t(L['chat.workflow.thinking_step'], variables);
}
