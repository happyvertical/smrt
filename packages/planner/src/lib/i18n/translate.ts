import { messageCatalog } from './catalog.generated.js';

/** Helpers take a request's translator explicitly; no mutable global locale. */
export type PlannerTranslate = (
  key: string,
  variables?: Record<string, string | number | boolean | null | undefined>,
) => string;
const defaults = new Map(
  messageCatalog.messages.map((message) => [message.key, message.template]),
);
export const english: PlannerTranslate = (key, variables) =>
  (defaults.get(key) ?? key).replace(/\{([^{}]+)\}/g, (token, name) =>
    variables && Object.hasOwn(variables, name)
      ? String(variables[name] ?? '')
      : token,
  );

export interface PlannerMessageReference {
  key: string;
  vars?: Record<string, string | number | boolean | null | undefined>;
}

/** A trusted display-only projection; never stored in a cookbook or model prompt. */
export type PlannerPresenter = (t: PlannerTranslate, locale: string) => string;

/** Authored diagnostic metadata; opaque host/provider errors retain their original text. */
export class PlannerPresentationError extends Error {
  constructor(
    message: string,
    readonly presentation: PlannerMessageReference | PlannerPresenter,
  ) {
    super(message);
    this.name = 'PlannerPresentationError';
  }
  present(t: PlannerTranslate, locale: string): string {
    return typeof this.presentation === 'function'
      ? this.presentation(t, locale)
      : t(this.presentation.key, this.presentation.vars);
  }
}

const errorPresentations = new WeakMap<
  Error,
  PlannerMessageReference | PlannerPresenter
>();
/** Attach presentation without altering canonical text, error identity or domain error codes. */
export function withPlannerErrorPresentation<T extends Error>(
  error: T,
  presentation: PlannerMessageReference | PlannerPresenter,
): T {
  errorPresentations.set(error, presentation);
  return error;
}
export function plannerErrorPresentation(error: Error) {
  return errorPresentations.get(error);
}
