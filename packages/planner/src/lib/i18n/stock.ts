import { plannerCodeDefault, plannerDefaultKeys } from './code-defaults.js';
import type {
  PlannerMessageReference,
  PlannerPresenter,
  PlannerTranslate,
} from './translate.js';
import {
  PlannerPresentationError,
  plannerErrorPresentation,
} from './translate.js';

/** Trusted, ephemeral UI presentation; never persisted into plans or conversations. */
export type PlannerDisplayMessage =
  | string
  | PlannerMessageReference
  | { parts: readonly PlannerDisplayMessage[] }
  | { present: PlannerPresenter };

const ids = new Set(plannerDefaultKeys);
const keys = new Map<string, string>();
for (const key of plannerDefaultKeys) {
  const template = plannerCodeDefault(key);
  if (template !== undefined) keys.set(template, key);
}

/** Fixed authored metadata only; user/domain labels are never routed through here. */
export function translatePlannerStock(
  message: PlannerDisplayMessage,
  t: PlannerTranslate,
  locale = 'en',
): string {
  if (typeof message !== 'string') {
    if ('present' in message) return message.present(t, locale);
    if ('parts' in message)
      return message.parts
        .map((part) => translatePlannerStock(part, t, locale))
        .filter(Boolean)
        .join(' ');
    return t(message.key, message.vars);
  }
  const key = ids.has(message) ? message : keys.get(message);
  return key ? t(key) : message;
}

/** Render explicit message references while leaving opaque external diagnostics verbatim. */
export function renderPlannerMessage(
  message: PlannerDisplayMessage,
  t: PlannerTranslate,
  locale = 'en',
): string {
  if (typeof message === 'string') return message;
  if ('present' in message) return message.present(t, locale);
  if ('parts' in message)
    return message.parts
      .map((part) => renderPlannerMessage(part, t, locale))
      .filter(Boolean)
      .join(' ');
  return t(message.key, message.vars);
}

/** Explicit branded diagnostics localize; arbitrary service/user error text does not. */
export function plannerErrorMessage(
  cause: unknown,
  fallback?: PlannerDisplayMessage,
): PlannerDisplayMessage {
  if (cause instanceof PlannerPresentationError)
    return { present: (t, locale) => cause.present(t, locale) };
  if (cause instanceof Error) {
    const presentation = plannerErrorPresentation(cause);
    if (presentation)
      return typeof presentation === 'function'
        ? { present: presentation }
        : presentation;
    return cause.message;
  }
  return fallback ?? String(cause);
}
