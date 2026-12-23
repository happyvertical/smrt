import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
export interface OwnerProfile {
  id: string;
  name?: string | null;
}
/** Formatting options are explicit; language never selects the user's time zone. */
export function createLocalizedFormat(
  t: InterfaceTranslator = englishTranslate,
  locale = 'en',
  timeZone = 'UTC',
) {
  function timeAgo(iso: string | null | undefined, now = Date.now()): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const seconds = Math.round((now - date.getTime()) / 1000);
    if (seconds < 45 && seconds >= 0) return t('app_shell.format.now');
    const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    const minutes = Math.round(seconds / 60);
    if (Math.abs(minutes) < 60) return formatter.format(-minutes, 'minute');
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return formatter.format(-hours, 'hour');
    const days = Math.round(hours / 24);
    if (Math.abs(days) < 14) return formatter.format(-days, 'day');
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeZone,
    }).format(date);
  }
  /** A file's size in words, for example "12 MB". */
  function fileSize(bytes: number): string {
    const units = ['kilobyte', 'megabyte', 'gigabyte'] as const;
    const step = Math.min(
      units.length - 1,
      Math.max(0, Math.floor(Math.log10(Math.max(bytes, 1)) / 3) - 1),
    );
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: units[step],
      maximumSignificantDigits: 3,
    }).format(Math.max(bytes, 1) / 1000 ** (step + 1));
  }
  function fullTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ''
      : new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone,
        }).format(date);
  }
  function authorName(author: string, owner?: OwnerProfile | null): string {
    if (!author) return '';
    if (author === 'engine') return t('app_shell.format.engine');
    if (author === 'assistant') return t('app_shell.format.assistant');
    return author === owner?.id
      ? owner.name?.trim() || t('app_shell.format.owner')
      : t('app_shell.format.owner');
  }
  return { fileSize, timeAgo, fullTime, authorName };
}
export const { timeAgo, fullTime, authorName } = createLocalizedFormat();
export function newestFirst<T extends { version: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.version - a.version);
}
