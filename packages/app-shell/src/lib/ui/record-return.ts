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
