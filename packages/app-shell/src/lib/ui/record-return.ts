import { modelHref } from './menu.ts';

const listParams = new Set([
  'where',
  'lang',
  'embed',
  'q',
  'searchField',
  'sort',
  'page',
]);

function allowedListQueryPart(part: string): boolean {
  const key = new URLSearchParams(`&${part}`).keys().next().value;
  return key !== undefined && listParams.has(key);
}

/** Carry the list's view parameters without changing their order or encoding. */
export function recordListReturn(url: URL): string {
  const query = url.search.slice(1).split('&').filter(allowedListQueryPart);
  return query.length ? `${url.pathname}?${query.join('&')}` : url.pathname;
}

/** A detail link may return only to the canonical list for its own model. */
export function recordReturnHref(model: string, value: string | null): string {
  const list = modelHref(model);
  if (!value?.startsWith(`${list}?`) || /[#\s]/.test(value)) return list;
  return value
    .slice(list.length + 1)
    .split('&')
    .every(allowedListQueryPart)
    ? value
    : list;
}

/** Carry a local return target as a single query value. */
export function withRecordReturn(href: string, returnTo: string): string {
  return `${href}${href.includes('?') ? '&' : '?'}returnTo=${encodeURIComponent(returnTo)}`;
}

/** The current parent can carry one validated context for its own list. */
export function recordParentHref(
  model: string,
  id: string,
  listReturn?: string,
): string {
  const list = modelHref(model);
  const href = `${list}/${encodeURIComponent(id)}`;
  const origin = recordReturnHref(model, listReturn ?? null);
  return origin !== list ? withRecordReturn(href, origin) : href;
}

/** Accept only the resolved parent record and its own list as nested context. */
export function recordParentReturn(
  model: string,
  id: string,
  value: string | null,
): string | undefined {
  if (!id || ['.', '..', 'new'].includes(id)) return;
  const href = recordParentHref(model, id);
  if (value === href) return href;
  if (!value?.startsWith(`${href}?returnTo=`) || /[#\\\s]/.test(value)) return;
  const params = new URLSearchParams(value.slice(href.length + 1));
  const list = params.get('returnTo');
  if (
    !list ||
    [...params.keys()].length !== 1 ||
    list !== recordReturnHref(model, list)
  )
    return;
  return recordParentHref(model, id, list) === value ? value : undefined;
}
