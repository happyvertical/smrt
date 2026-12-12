/**
 * Navigation component types
 */

export interface FilterOption {
  /** Option value */
  value: string;
  /** Display label */
  label: string;
  /** Optional count badge */
  count?: number;
  /** Disabled state */
  disabled?: boolean;
}

export interface Tab {
  /** Tab identifier */
  id: string;
  /** Display label */
  label: string;
  /** Optional count badge */
  count?: number;
  /** Disabled state */
  disabled?: boolean;
  /**
   * Makes this a link tab: the tab row renders as navigation (`<nav>` of
   * links, `aria-current="page"` on the active one) instead of a tablist.
   * Give every tab an `href` or none.
   */
  href?: string;
  /** Short attention badge (e.g. `3` pending, `!`); `null`/absent shows none. */
  badge?: string | number | null;
}

/** One step of a {@link Stepper}. */
export interface Step {
  /** Stable identifier passed to `onselect` and matched by `current`. */
  id: string;
  /** What the step is called. */
  label: string;
  /** Not reachable right now. */
  disabled?: boolean;
  /**
   * The step was passed without being completed. It shows a dash, not a
   * check, and is announced with `skippedLabel`.
   */
  skipped?: boolean;
  /** A short status line under the name (vertical status lists). */
  detail?: string;
  /**
   * A bar under the step: a number from 0 to 1 is determinate, `null` is
   * indeterminate (working, nothing measurable), absent shows no bar.
   */
  progress?: number | null;
  /** The step did not finish; it shows `!` and is announced with `failedLabel`. */
  failed?: boolean;
}
