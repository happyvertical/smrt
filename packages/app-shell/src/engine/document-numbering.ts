import { EngineError } from './errors.ts';

export type IssuableDocumentKind = 'invoice' | 'purchase-order';

export interface DocumentNumbering {
  prefix: string;
  includeYear: boolean;
  padding: number;
  startAt: number;
}

export const MAX_DOCUMENT_COUNTER = 999_999_999_999;

export function defaultDocumentNumbering(
  kind: IssuableDocumentKind,
): DocumentNumbering {
  return {
    prefix: kind === 'invoice' ? 'INV' : 'PO',
    includeYear: false,
    padding: 4,
    startAt: 1,
  };
}

export function normalizeOfficialNumber(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (
    !/^[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9])?$/.test(trimmed) ||
    trimmed.length > 64
  )
    throw new EngineError(
      'Use an official number with 1–64 letters, digits or separators.',
    );
  return trimmed.toUpperCase();
}

export function validateDocumentNumbering(policy: DocumentNumbering): void {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/.test(policy.prefix) ||
    typeof policy.includeYear !== 'boolean' ||
    !Number.isSafeInteger(policy.padding) ||
    policy.padding < 1 ||
    policy.padding > 12 ||
    !Number.isSafeInteger(policy.startAt) ||
    policy.startAt < 1 ||
    policy.startAt > MAX_DOCUMENT_COUNTER
  )
    throw new EngineError('The document numbering settings are invalid.');
}

function numberPrefix(policy: DocumentNumbering, date: string): string {
  const prefix = policy.prefix.toUpperCase();
  const leading = prefix.endsWith('-') ? prefix : `${prefix}-`;
  return policy.includeYear ? `${leading}${date.slice(0, 4)}-` : leading;
}

/** The year is derived from the server issue calendar date. The series itself
 * keeps advancing across years, format changes and business settings revisions. */
export function formatDocumentNumber(
  policy: DocumentNumbering,
  date: string,
  counter: number,
): string {
  validateDocumentNumbering(policy);
  if (
    !Number.isSafeInteger(counter) ||
    counter < 1 ||
    counter > MAX_DOCUMENT_COUNTER
  )
    throw new EngineError(
      'This official document series is exhausted.',
      'refused',
    );
  return (
    numberPrefix(policy, date) + String(counter).padStart(policy.padding, '0')
  );
}

/** Only the canonical spelling of the configured format moves its counter. */
export function officialNumberCounter(
  policy: DocumentNumbering,
  date: string,
  number: string,
): number | undefined {
  const prefix = numberPrefix(policy, date);
  if (!number.startsWith(prefix)) return;
  const suffix = number.slice(prefix.length);
  if (!/^\d{1,12}$/.test(suffix)) return;
  const counter = Number(suffix);
  if (counter > 0 && formatDocumentNumber(policy, date, counter) === number)
    return counter;
}
