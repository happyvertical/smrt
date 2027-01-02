import { goto, invalidateAll } from '$app/navigation';

/**
 * Sign out through the runtime's same-origin `POST /sign-out` route, then
 * refresh the session-derived layout data and return home. A failed request
 * (403, 5xx) throws instead of pretending the session ended: the user stays
 * signed in and the error names the status.
 */
export async function signOut(): Promise<void> {
  const response = await fetch('/sign-out', {
    method: 'POST',
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new Error(`Sign-out failed with status ${response.status}`);
  }
  await invalidateAll();
  await goto('/');
}

import { deserialize } from '$app/forms';

export interface SettingOutcome {
  ok: boolean;
  /** The action's success data (probe results, discovery). */
  data?: Record<string, unknown>;
  /** A message safe to show: server failures name no key or secret. */
  error?: string;
  /** Optional UI provenance from the owning action, never inferred from text. */
  errorPresentation?: SettingErrorPresentation;
}

export interface SettingErrorPresentation {
  key: string;
  variables: Record<string, string | number>;
}

/** Keep explicit locale candidates in their existing precedence order. */
export function settingsActionUrl(action: string, url: URL): string {
  const query = new URLSearchParams();
  for (const locale of url.searchParams.getAll('lang'))
    query.append('lang', locale);
  return `?/${action}${query.size ? `&${query}` : ''}`;
}

function errorPresentation(
  value: unknown,
): SettingErrorPresentation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const hint = value as Partial<SettingErrorPresentation>;
  if (
    typeof hint.key !== 'string' ||
    !hint.variables ||
    typeof hint.variables !== 'object' ||
    Array.isArray(hint.variables)
  )
    return undefined;
  if (
    !Object.values(hint.variables).every(
      (value) => typeof value === 'string' || typeof value === 'number',
    )
  )
    return undefined;
  return { key: hint.key, variables: hint.variables };
}

/**
 * Post a settings change to a page's form action (`path`, else the current
 * page's) as JSON in a `payload` field and report the outcome. A saved change
 * reloads the page data, so the panel shows what the server stored.
 */
export async function postSetting(
  action: string,
  payload: unknown,
  options: { reload?: boolean; path?: string } = {},
): Promise<SettingOutcome> {
  const body = new FormData();
  body.set('payload', JSON.stringify(payload));
  const response = await fetch(
    `${options.path ?? ''}${settingsActionUrl(action, new URL(window.location.href))}`,
    {
      method: 'POST',
      body,
      headers: { 'x-sveltekit-action': 'true' },
    },
  );
  const result = deserialize(await response.text());
  if (result.type === 'success') {
    if (options.reload !== false) await invalidateAll();
    return { ok: true, data: result.data as Record<string, unknown> };
  }
  if (result.type === 'failure') {
    const data = result.data as
      | { error?: unknown; errorPresentation?: unknown }
      | undefined;
    const presentation = errorPresentation(data?.errorPresentation);
    return {
      ok: false,
      error: String(data?.error ?? 'The change was refused.'),
      ...(presentation ? { errorPresentation: presentation } : {}),
    };
  }
  return {
    ok: false,
    error:
      result.type === 'error'
        ? (result.error as { message?: string } | undefined)?.message ||
          'The change failed.'
        : 'The change failed.',
  };
}
