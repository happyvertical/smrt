/**
 * Waiting-record vocabulary, input validation and the urgency order. Pure and
 * browser-safe.
 */

export type ProjectWaitingUrgency = 'urgent' | 'high' | 'normal' | 'low';

/** Most urgent first. */
export const PROJECT_WAITING_URGENCIES: readonly ProjectWaitingUrgency[] = [
  'urgent',
  'high',
  'normal',
  'low',
];

export const PROJECT_WAITING_BRIEF_MAX_LINES = 2;
export const PROJECT_WAITING_BRIEF_MAX_LENGTH = 400;
export const PROJECT_WAITING_RECOMMENDATION_MAX_LENGTH = 2000;
export const PROJECT_WAITING_UNBLOCKS_MAX_LENGTH = 300;
export const PROJECT_WAITING_LINK_MAX_LENGTH = 500;
/** Minor-unit ceiling that fits a 32-bit integer column. */
export const PROJECT_WAITING_SPEND_MAX_MINOR_UNITS = 2_000_000_000;

export interface ProjectWaitingSpend {
  /** Minor units (cents); never a float. */
  amountMinor: number;
  /** ISO 4217 alphabetic code. */
  currency: string;
  recurring: boolean;
  /** What approving the spend unblocks. */
  unblocks: string;
}

export interface ProjectWaitingDetails {
  urgency: ProjectWaitingUrgency;
  /** At most two lines. */
  brief: string;
  /** An in-app path or an https URL; empty when none. */
  link: string;
  recommendation: string;
  spend: ProjectWaitingSpend | null;
}

function text(
  value: unknown,
  field: string,
  max: number,
  required: boolean,
): string {
  if (value !== undefined && value !== null && typeof value !== 'string')
    throw new TypeError(`${field} must be text.`);
  const trimmed = (value ?? '').trim();
  if (!trimmed && required) throw new TypeError(`${field} is required.`);
  if (trimmed.length > max)
    throw new TypeError(`${field} must be at most ${max} characters.`);
  return trimmed;
}

/** Only an in-app path or https: never a script or protocol-relative target. */
function parseLink(value: unknown): string {
  const link = text(value, 'link', PROJECT_WAITING_LINK_MAX_LENGTH, false);
  if (!link) return '';
  // A backslash is treated as "/" by browsers, so it is refused too.
  if (/^\/(?![/\\])[^\s\\]*$/.test(link)) return link;
  if (/^https:\/\//i.test(link)) {
    try {
      return new URL(link).toString();
    } catch {
      // fall through
    }
  }
  throw new TypeError('link must be an in-app path or an https URL.');
}

function parseSpend(value: unknown): ProjectWaitingSpend | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('spend must be an object.');
  const spend = value as Record<string, unknown>;
  const amount = spend.amountMinor;
  if (
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    amount > PROJECT_WAITING_SPEND_MAX_MINOR_UNITS
  )
    throw new TypeError(
      'spend.amountMinor must be a whole number of minor units (cents).',
    );
  const currency =
    typeof spend.currency === 'string'
      ? spend.currency.trim().toUpperCase()
      : '';
  if (!/^[A-Z]{3}$/.test(currency))
    throw new TypeError('spend.currency must be a three-letter currency code.');
  if (typeof spend.recurring !== 'boolean')
    throw new TypeError('spend.recurring must say whether the spend repeats.');
  return {
    amountMinor: amount,
    currency,
    recurring: spend.recurring,
    unblocks: text(
      spend.unblocks,
      'spend.unblocks',
      PROJECT_WAITING_UNBLOCKS_MAX_LENGTH,
      true,
    ),
  };
}

/** Validate untrusted raise details. Brief and recommendation are required. */
export function parseProjectWaitingDetails(
  input: unknown,
): ProjectWaitingDetails {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new TypeError('Expected the details of the waiting item.');
  const raw = input as Record<string, unknown>;
  const urgency = (raw.urgency ?? 'normal') as ProjectWaitingUrgency;
  if (!PROJECT_WAITING_URGENCIES.includes(urgency))
    throw new TypeError(
      `urgency must be one of: ${PROJECT_WAITING_URGENCIES.join(', ')}.`,
    );
  const brief = text(
    raw.brief,
    'brief',
    PROJECT_WAITING_BRIEF_MAX_LENGTH,
    true,
  );
  if (
    brief.split(/\r?\n/).filter((line) => line.trim()).length >
    PROJECT_WAITING_BRIEF_MAX_LINES
  )
    throw new TypeError(
      `brief must be at most ${PROJECT_WAITING_BRIEF_MAX_LINES} lines.`,
    );
  return {
    urgency,
    brief,
    link: parseLink(raw.link),
    recommendation: text(
      raw.recommendation,
      'recommendation',
      PROJECT_WAITING_RECOMMENDATION_MAX_LENGTH,
      true,
    ),
    spend: parseSpend(raw.spend),
  };
}
