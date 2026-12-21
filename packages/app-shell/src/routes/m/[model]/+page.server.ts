import { redirect } from '@sveltejs/kit';
import { readDocumentListCounterparties } from '#lib/server/document-list-counterparties.js';
import { hostFor } from '#lib/server/host.js';
import { callerOf, loadError, principalOfCaller } from '#lib/server/http.js';
import { protectedSaleLockedIds } from '#lib/server/sale-record-locks.js';
import { transactionListPreviews } from '#lib/server/transaction-list-previews.js';
import { DEPENDS } from '#lib/ui/events.js';
import { parentPickerTask } from '#lib/ui/experience.js';
import {
  loadRecords,
  loadReferences,
  needModel,
  needOwner,
} from '#lib/ui/load.js';
import { recordListReturn } from '#lib/ui/record-return.js';
import {
  recordSearchOptions,
  recordSearchSort,
} from '#lib/ui/record-search.js';
import { parseLinkParam } from '#lib/ui/related.js';
import { isTransactionLineModel } from '#lib/ui/transaction-lines.js';
import { sortListRows } from '#lib/ui/transaction-list.js';
import {
  defaultRecordSearchField,
  hasRecordSearchQuery,
  isRecordSearchQuery,
  RECORD_SEARCH_PAGE_SIZE,
  RECORD_SEARCH_QUERY_LENGTH,
  type RecordSearchInput,
  type RecordSearchResult,
} from '../../../engine/record-search-contract.ts';
import type { PageServerLoad } from './$types';

function hasGeneratedDocumentRecords(
  transactions:
    | readonly { kind: string; model: string; lines: { model: string } }[]
    | undefined,
  model: string,
) {
  return transactions?.some(
    (binding) =>
      (binding.kind === 'invoice' || binding.kind === 'purchase-order') &&
      (binding.model === model || binding.lines.model === model),
  );
}

async function recordLocks(
  host: Awaited<ReturnType<typeof hostFor>>,
  principal: Awaited<ReturnType<typeof principalOfCaller>>,
  model: string,
  rows: RecordSearchResult['rows'],
) {
  if (hasGeneratedDocumentRecords(host.def.transactions, model))
    return host.documentRecordLocks(
      principal,
      model,
      rows.map(({ id }) => id),
    );
  return {
    lockedIds: await protectedSaleLockedIds(host, principal, model, rows),
    issuedIds: [],
  };
}

function displayIssuedRows<T extends RecordSearchResult['rows'][number]>(
  rows: T[],
  issuedIds: string[],
  transaction: { kind: string; header: { status?: string } } | undefined,
) {
  const field = transaction?.header.status;
  if (
    !field ||
    !issuedIds.length ||
    (transaction.kind !== 'invoice' && transaction.kind !== 'purchase-order')
  )
    return rows;
  const issued = new Set(issuedIds);
  // Older saved issues may still carry Draft until their next writable boot.
  return rows.map((row) => {
    const status = row[field];
    return issued.has(row.id) &&
      typeof status === 'string' &&
      status.trim().toLowerCase() === 'draft'
      ? { ...row, [field]: 'Issued' }
      : row;
  });
}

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
  const transaction = picker
    ? undefined
    : description.transactions?.find(({ model }) => model === params.model);
  // `?where=field:id` shows only the records linked to one other record.
  const link = parseLinkParam(url.searchParams.get('where'), info);
  const options = recordSearchOptions(info, transaction);
  const preferred = defaultRecordSearchField(info.fields, info.ownFields);
  const defaultField = options.find((option) => option.name === preferred);
  const searchField = url.searchParams.get('searchField');
  const selected =
    searchField === null
      ? defaultField
      : options.find((option) => option.name === searchField);
  const query = url.searchParams.get('q') ?? '';
  const searching = hasRecordSearchQuery(selected?.def, query);
  const rawPage = Number(url.searchParams.get('page') ?? '1');
  const requestedPage =
    Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const browseField =
    !searching &&
    options.find(({ name }) => name === transaction?.header.counterparty);
  const pageHost = await hostFor(description.mode);
  // A presentation can omit a binding. The active definition owns the rule,
  // and this boolean does not disclose a parent the caller cannot read.
  const parentEntryOnly = isTransactionLineModel(pageHost.def, params.model);
  const sort = recordSearchSort(
    info,
    url.searchParams.get('sort'),
    transaction,
    !searching,
  );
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
    returnTo: recordListReturn(url),
    picker,
    parentEntryOnly,
    persistent: picker ? { ...persistent, task: picker.id } : persistent,
  };
  const searchForm = defaultField
    ? {
        field:
          searchField === null && browseField
            ? browseField.name
            : (selected?.name ?? defaultField.name),
        query:
          selected?.def.type === 'choice' &&
          selected.def.choices?.includes(query)
            ? query
            : query.slice(0, RECORD_SEARCH_QUERY_LENGTH),
        sort: sort ? `${sort.field}:${sort.direction}` : '',
      }
    : null;

  if (searching) {
    const invalid =
      !selected ||
      !isRecordSearchQuery(selected.def, query) ||
      (selected.def.type === 'integer' &&
        (!/^[+-]?\d+$/.test(query) || !Number.isSafeInteger(Number(query)))) ||
      (selected.def.type === 'choice' &&
        !selected.def.choices?.includes(query));
    if (!invalid && selected) {
      const input: RecordSearchInput = {
        field: selected.name,
        query,
        page: requestedPage,
        sort,
        where: link ?? undefined,
        locale: page.i18n.locale,
      };
      try {
        const host =
          description.mode === 'live' ? pageHost : await hostFor('live');
        const principal = await principalOfCaller(caller, host.def);
        const {
          rows,
          references,
          total,
          page: foundPage,
        } = await host.searchRecords(principal, params.model, input);
        const { lockedIds, issuedIds } = picker
          ? { lockedIds: [], issuedIds: [] }
          : await recordLocks(host, principal, params.model, rows);
        const [counterpartyLabels, itemPreviews] = await Promise.all([
          readDocumentListCounterparties(
            host,
            principal,
            transaction,
            rows,
            references,
            issuedIds,
          ),
          transactionListPreviews(
            host,
            principal,
            transaction,
            rows,
            issuedIds,
          ),
        ]);
        return {
          ...pageParams,
          rows: displayIssuedRows(rows, issuedIds, transaction),
          references,
          counterpartyLabels,
          itemPreviews,
          browse: null,
          searchForm,
          search: { total, page: foundPage, sort },
          searchError: null,
          lockedIds,
        };
      } catch {
        // Search failures carry no partial rows, totals, or driver diagnostics.
      }
    }
    return {
      ...pageParams,
      rows: [],
      references: {} as RecordSearchResult['references'],
      counterpartyLabels: {},
      itemPreviews: {},
      browse: null,
      searchForm,
      search: null,
      lockedIds: [],
      searchError: invalid ? ('invalid' as const) : ('failed' as const),
    };
  }

  const [rows, references] = await Promise.all([
    loadRecords(fetch, params.model, 500, description.mode, link ?? undefined),
    loadReferences(fetch, info.fields, description.models, description.mode),
  ]);
  const includesDocuments = hasGeneratedDocumentRecords(
    pageHost.def.transactions,
    params.model,
  );
  const host =
    !picker &&
    rows.length &&
    (transaction ||
      description.staff ||
      description.salePosting ||
      includesDocuments)
      ? pageHost
      : null;
  const principal = host
    ? await principalOfCaller(caller, host.def)
    : undefined;
  const posting = host?.def.salePosting;
  const { lockedIds, issuedIds } =
    host &&
    principal &&
    (includesDocuments ||
      posting?.sale.model === params.model ||
      posting?.line.model === params.model)
      ? await recordLocks(host, principal, params.model, rows)
      : { lockedIds: [], issuedIds: [] };
  const displayed = displayIssuedRows(rows, issuedIds, transaction);
  const browse = transaction
    ? {
        total: displayed.length,
        page: Math.min(
          requestedPage,
          Math.max(1, Math.ceil(displayed.length / RECORD_SEARCH_PAGE_SIZE)),
        ),
      }
    : null;
  const start = browse ? (browse.page - 1) * RECORD_SEARCH_PAGE_SIZE : 0;
  const pageRows = browse
    ? sortListRows(
        info,
        displayed,
        sort,
        description.models,
        references,
        page.i18n.locale,
      ).slice(start, start + RECORD_SEARCH_PAGE_SIZE)
    : displayed;
  const [counterpartyLabels, itemPreviews] =
    host && principal
      ? await Promise.all([
          readDocumentListCounterparties(
            host,
            principal,
            transaction,
            pageRows,
            references,
            issuedIds,
          ),
          transactionListPreviews(
            host,
            principal,
            transaction,
            pageRows,
            issuedIds,
          ),
        ])
      : [{}, {}];
  return {
    ...pageParams,
    rows: pageRows,
    references,
    browse,
    counterpartyLabels,
    itemPreviews,
    lockedIds,
    browseSort: transaction && sort ? sort : undefined,
    searchForm,
    search: null,
    searchError: null,
  };
};
