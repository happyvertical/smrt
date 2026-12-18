import { EngineError } from '../../engine/errors.ts';
import type { AppHost } from '../../engine/host.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import { MAX_SALE_LINES } from '../../engine/sale-posting.ts';
import {
  loadTransactionReferences,
  projectTransactionDocument,
  type TransactionDocument,
  transactionBindingFor,
  transactionReferenceCandidates,
  transactionSegment,
} from '../../engine/transaction-projection.ts';
import { modelHref } from '../ui/menu.ts';
import { recordParentHref, withRecordReturn } from '../ui/record-return.ts';
import { type AuthenticatedCaller, principalOfCaller } from './http.ts';

const MAX_DOCUMENT_LINES = 500;
export async function transactionEntryAllowed(check: () => Promise<void>) {
  try {
    await check();
    return true;
  } catch (error) {
    if (
      error instanceof EngineError &&
      ['invalid', 'not_found', 'refused', 'forbidden', 'unauthorized'].includes(
        error.code,
      )
    )
      return false;
    throw error;
  }
}

type TransactionReader = Partial<Pick<AppHost, 'documentRecordState'>> &
  Pick<
    AppHost,
    'def' | 'get' | 'listByIds' | 'listRelatedExact' | 'getSalePostingState'
  >;

function recordHref(model: string, id: string) {
  if (transactionSegment(model) && transactionSegment(id))
    return `${modelHref(model)}/${encodeURIComponent(id)}`;
}

async function readHeader(
  host: TransactionReader,
  principal: EnginePrincipal,
  model: string,
  id: string,
) {
  try {
    return await host.get(principal, model, id);
  } catch (error) {
    if (
      error instanceof EngineError &&
      ['forbidden', 'unauthorized', 'not_found', 'invalid'].includes(error.code)
    )
      return null;
    throw error;
  }
}

/** Read the same authorized projection for the detail and print routes. */
export async function readTransactionDocument(
  host: TransactionReader,
  caller: AuthenticatedCaller,
  model: string,
  id: string,
  listReturn?: string,
): Promise<TransactionDocument | null> {
  const def = host.def;
  const binding = transactionBindingFor(def, model);
  if (!binding) return null;
  const principal = await principalOfCaller(caller, def);
  const row = await readHeader(host, principal, model, id);
  if (row?.id !== id) return null;
  const state =
    (binding.kind === 'invoice' || binding.kind === 'purchase-order') &&
    host.documentRecordState
      ? await host.documentRecordState(principal, model, id)
      : undefined;
  const parentHref =
    listReturn !== undefined
      ? recordParentHref(model, id, listReturn)
      : undefined;
  const { model: lineModel, parentField } = binding.lines;
  function lineLink(lineId: string) {
    const href = recordHref(lineModel, lineId);
    return href && parentHref ? withRecordReturn(href, parentHref) : href;
  }
  if (state?.issued) {
    const document = state.document;
    // Frozen line values belong to the issued document. The optional link
    // requires a current readable row under the exact same mapped parent.
    if (
      !document ||
      !parentHref ||
      document.lineRelationKey !== `${lineModel}.${parentField}` ||
      !holds(principal, slugFor(def, lineModel, 'get'))
    )
      return document;
    const ids = document.lines.map(({ id }) => id).filter(transactionSegment);
    if (ids.length === 0) return document;
    const rows = await host
      .listByIds(principal, lineModel, ids)
      .catch(() => []);
    if (host.def !== def) return null;
    const readable = new Set(
      rows.filter((line) => line[parentField] === id).map((line) => line.id),
    );
    return {
      ...document,
      lines: document.lines.map((line) => ({
        ...line,
        lineHref: readable.has(line.id) ? lineLink(line.id) : undefined,
      })),
    };
  }

  const protectedSale = def.salePosting?.sale.model === model;
  const [related, postingState] = await Promise.all([
    host
      .listRelatedExact(
        principal,
        binding.lines.model,
        binding.lines.parentField,
        id,
        protectedSale ? MAX_SALE_LINES : MAX_DOCUMENT_LINES,
      )
      .catch(() => null),
    protectedSale
      ? host.getSalePostingState(principal, model, id).catch(() => undefined)
      : undefined,
  ]);

  const references = await loadTransactionReferences(
    transactionReferenceCandidates(def, binding, row, related),
    async (target, ids) =>
      Object.hasOwn(def.models, target) &&
      holds(principal, slugFor(def, target, 'get'))
        ? await host.listByIds(principal, target, ids).catch(() => [])
        : [],
  );
  if (host.def !== def) return null;
  const document = projectTransactionDocument({
    def,
    binding,
    id,
    row,
    related,
    references,
    postingState,
    recordHref,
    counterpartyFallback: state?.buyer,
  });
  if (!parentHref || !document) return document;
  return {
    ...document,
    lines: document.lines.map((line) => ({
      ...line,
      lineHref: line.lineHref ? lineLink(line.id) : undefined,
    })),
  };
}
