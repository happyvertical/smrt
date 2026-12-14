import { redirect } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import { callerOf, loadError, principalOfCaller } from '#lib/server/http.js';
import { DEPENDS } from '#lib/ui/events.js';
import { parentPickerTask } from '#lib/ui/experience.js';
import {
  loadRecords,
  loadReferences,
  needModel,
  needOwner,
} from '#lib/ui/load.js';
import {
  recordSearchOptions,
  recordSearchSort,
} from '#lib/ui/record-search.js';
import { parseLinkParam } from '#lib/ui/related.js';
import {
  defaultRecordSearchField,
  RECORD_SEARCH_QUERY_LENGTH,
  type RecordSearchInput,
  type RecordSearchResult,
} from '../../../engine/record-search-contract.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  // The owner, or staff: the record route re-checks every read per model.
  const caller = await callerOf(event).catch((cause) =>
    loadError(cause, event),
  );
  const { params, parent, depends, fetch, url } = event;
  depends(DEPENDS.records);
  const page = await parent();
  const description = needOwner(page.description);
  if (!Object.hasOwn(description.models, params.model)) redirect(303, '/');
  const info = needModel(description, params.model);
  const picker = parentPickerTask(
    description,
    params.model,
    url.searchParams.get('task'),
  );
  // `?where=field:id` shows only the records linked to one other record.
  const link = parseLinkParam(url.searchParams.get('where'), info);
  const options = recordSearchOptions(info);
  const preferred = defaultRecordSearchField(info.fields, info.ownFields);
  const defaultField = options.find((option) => option.name === preferred);
  const searchField = url.searchParams.get('searchField');
  const selected =
    searchField === null
      ? defaultField
      : options.find((option) => option.name === searchField);
  const query = url.searchParams.get('q') ?? '';
  const sort = recordSearchSort(info, url.searchParams.get('sort'));
  const persistent = Object.fromEntries(
    ['where', 'lang', 'embed'].flatMap((key) => {
      const value = url.searchParams.get(key);
      return value === null ? [] : [[key, value] as const];
    }),
  );
  const pageParams = {
    model: params.model,
    filter: link,
    pathname: url.pathname,
    picker,
    persistent: picker ? { ...persistent, task: picker.id } : persistent,
  };
  const searchForm = defaultField
    ? {
        field: selected?.name ?? defaultField.name,
        query: query.slice(0, RECORD_SEARCH_QUERY_LENGTH),
        sort: sort ? `${sort.field}:${sort.direction}` : '',
      }
    : null;

  if (query.trim()) {
    const requestedPage = Number(url.searchParams.get('page') ?? '1');
    const invalid =
      !selected ||
      query.length > RECORD_SEARCH_QUERY_LENGTH ||
      (selected.def.type === 'integer' &&
        (!/^[+-]?\d+$/.test(query) || !Number.isSafeInteger(Number(query)))) ||
      (selected.def.type === 'choice' &&
        !selected.def.choices?.includes(query));
    if (!invalid && selected) {
      const input: RecordSearchInput = {
        field: selected.name,
        query,
        page:
          Number.isSafeInteger(requestedPage) && requestedPage > 0
            ? requestedPage
            : 1,
        sort,
        where: link ?? undefined,
        locale: page.i18n.locale,
      };
      try {
        const host = await hostFor('live');
        const principal = await principalOfCaller(caller, host.def);
        const {
          rows,
          references,
          total,
          page: foundPage,
        } = await host.searchRecords(principal, params.model, input);
        return {
          ...pageParams,
          rows,
          references,
          searchForm,
          search: { total, page: foundPage, sort },
          searchError: null,
        };
      } catch {
        // Search failures carry no partial rows, totals, or driver diagnostics.
      }
    }
    return {
      ...pageParams,
      rows: [],
      references: {} as RecordSearchResult['references'],
      searchForm,
      search: null,
      searchError: invalid ? ('invalid' as const) : ('failed' as const),
    };
  }

  const [rows, references] = await Promise.all([
    loadRecords(fetch, params.model, 500, description.mode, link ?? undefined),
    loadReferences(fetch, info.fields, description.models, description.mode),
  ]);
  return {
    ...pageParams,
    rows,
    references,
    searchForm,
    search: null,
    searchError: null,
  };
};
