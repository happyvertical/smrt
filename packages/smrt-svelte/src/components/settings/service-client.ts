/** Calls and wording shared by the panels of the owner's local services. */

/** A refused call. The server's text is for API clients and never shown. */
export class ServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(code ?? `Request failed (${status})`);
  }
}

export async function callService<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
  }).catch(() => {
    throw new ServiceError(0);
  });
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) return answer as T;
  const code = (answer as { code?: unknown } | null)?.code;
  throw new ServiceError(
    response.status,
    typeof code === 'string' ? code : undefined,
  );
}

/** Times are in this computer's time zone: these panels are only on it. */
export function serviceFormat(locale: string, now: string) {
  const absolute = (iso: string, time: boolean) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      ...(time ? { timeStyle: 'short' } : {}),
    }).format(new Date(iso));
  return {
    timeAgo(iso: string): string {
      const seconds = Math.round((Date.now() - Date.parse(iso)) / 1000);
      if (Number.isNaN(seconds)) return '';
      if (seconds >= 0 && seconds < 45) return now;
      const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
      const minutes = Math.round(seconds / 60);
      if (Math.abs(minutes) < 60) return relative.format(-minutes, 'minute');
      const hours = Math.round(minutes / 60);
      if (Math.abs(hours) < 24) return relative.format(-hours, 'hour');
      const days = Math.round(hours / 24);
      return Math.abs(days) < 14
        ? relative.format(-days, 'day')
        : absolute(iso, false);
    },
    fullTime: (iso: string) =>
      Number.isNaN(Date.parse(iso)) ? '' : absolute(iso, true),
    /** For example "12 MB". */
    fileSize(bytes: number): string {
      const units = ['kilobyte', 'megabyte', 'gigabyte'] as const;
      const size = Math.max(bytes, 1);
      const step = Math.min(
        units.length - 1,
        Math.max(0, Math.floor(Math.log10(size) / 3) - 1),
      );
      return new Intl.NumberFormat(locale, {
        style: 'unit',
        unit: units[step],
        maximumSignificantDigits: 3,
      }).format(size / 1000 ** (step + 1));
    },
  };
}
