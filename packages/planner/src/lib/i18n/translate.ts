import { plannerCodeDefault } from './code-defaults.js';

/** Helpers take a request's translator explicitly; no mutable global locale. */
export type PlannerTranslate = (
  key: string,
  variables?: Record<string, string | number | boolean | null | undefined>,
) => string;
/** Choose a formatting locale without replacing a host's message snapshot. */
export function plannerFormatLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? 'en-US';
  } catch {
    return 'en-US';
  }
}

const messageMembership = Symbol('Planner message membership');
type PlannerTranslateWithMembership = PlannerTranslate & {
  [messageMembership]?: (key: string) => boolean;
};

type TranslationCallback<Variables> = (
  key: string,
  variables?: Variables,
) => string;

/** Carry the owning view's lookup capability through existing presenter callbacks. */
export function withPlannerMessageMembership<Variables>(
  t: TranslationCallback<Variables>,
  hasMessage: (key: string) => boolean,
): TranslationCallback<Variables> {
  const translate: TranslationCallback<Variables> = (key, variables) =>
    t(key, variables);
  return Object.assign(translate, { [messageMembership]: hasMessage });
}

export function hasPlannerMessage(t: PlannerTranslate, key: string): boolean {
  const lookup = (t as PlannerTranslateWithMembership)[messageMembership];
  // A bare trusted callback's result is authoritative, including keys and blanks.
  return lookup?.(key) ?? true;
}

export const english = withPlannerMessageMembership(
  (key, variables?: Parameters<PlannerTranslate>[1]) =>
    (plannerCodeDefault(key) ?? key).replace(/\{([^{}]+)\}/g, (token, name) =>
      variables && Object.hasOwn(variables, name)
        ? String(variables[name] ?? '')
        : token,
    ),
  (key) => plannerCodeDefault(key) !== undefined,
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
