/** Text and formatting shared by the screens. Data stays literal. */
import { Q } from './strings.js';
import type {
  ProjectGovernanceOwner,
  ProjectQuestionsHost,
  ProjectWaitingUrgency,
} from './types.js';

type Translate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;

function lookup(
  t: Translate,
  prefix: 'status' | 'urgency' | 'history' | 'error' | 'actor',
  value: string,
  fallback: string,
): string {
  const keys = Q as Record<string, string>;
  const name = `projects.questions.${prefix}_${value}`;
  return Object.hasOwn(keys, name) ? t(keys[name]) : fallback;
}

export const statusLabel = (t: Translate, status: string) =>
  lookup(t, 'status', status, status);

export const urgencyLabel = (t: Translate, urgency: ProjectWaitingUrgency) =>
  lookup(t, 'urgency', urgency, urgency);

export const historyLabel = (t: Translate, action: string) =>
  lookup(t, 'history', action, t(Q['projects.questions.history_changed']));

export const errorLabel = (t: Translate, code: string) =>
  lookup(t, 'error', code, t(Q['projects.questions.error_internal']));

export function actorLabel(
  t: Translate,
  host: ProjectQuestionsHost | undefined,
  actor: ProjectGovernanceOwner,
): string {
  return (
    host?.describeActor?.(actor) || lookup(t, 'actor', actor.type, actor.type)
  );
}

export function urgencyVariant(urgency: ProjectWaitingUrgency) {
  return urgency === 'urgent'
    ? 'error'
    : urgency === 'high'
      ? 'warning'
      : 'neutral';
}

export function formatWhen(value: string | null, locale: string): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}
