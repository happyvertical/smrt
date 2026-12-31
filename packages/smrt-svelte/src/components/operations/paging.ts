/** Each picker owns its query keys so another picker can move independently. */
export function recordPage(url: URL, key = 'records') {
  const raw = url.searchParams.get(`${key}.page`) ?? '';
  const page =
    /^[1-9]\d{0,4}$/.test(raw) && Number(raw) <= 20_000 ? Number(raw) : 1;
  return {
    page,
    search: (url.searchParams.get(`${key}.q`) ?? '').trim().slice(0, 100),
  };
}

export function recordPageHref(
  url: Pick<URL, 'href'>,
  key: string,
  page: number,
  search: string,
) {
  const next = new URL(url.href);
  if (page > 1) next.searchParams.set(`${key}.page`, String(page));
  else next.searchParams.delete(`${key}.page`);
  if (search) next.searchParams.set(`${key}.q`, search.trim().slice(0, 100));
  else next.searchParams.delete(`${key}.q`);
  return next.pathname + next.search;
}

export type RecordPageState = ReturnType<typeof recordPage> & {
  more: boolean;
  searchable: boolean;
};
