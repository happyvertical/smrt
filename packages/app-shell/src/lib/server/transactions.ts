import type { AppDefinition, FieldDef } from '../../engine/definition.ts';
import { EngineError } from '../../engine/errors.ts';
import type { AppHost } from '../../engine/host.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import { MAX_SALE_LINES } from '../../engine/sale-posting.ts';
import {
  projectTransactionDocument,
  type TransactionDocument,
  type TransactionReferenceRows,
  transactionBindingFor,
  transactionReferenceCandidates,
  transactionSegment,
} from '../../engine/transaction-projection.ts';
import { modelHref } from '../ui/menu.ts';
import { type AuthenticatedCaller, principalOfCaller } from './http.ts';

const MAX_DOCUMENT_LINES = 500;
type TransactionReader = Pick<
  AppHost,
  'def' | 'get' | 'listByIds' | 'listRelatedExact' | 'getSalePostingState'
>;

function recordHref(model: string, id: string) {
  if (transactionSegment(model) && transactionSegment(id))
    return `${modelHref(model)}/${encodeURIComponent(id)}`;
}

async function readReferences(
  host: TransactionReader,
  principal: EnginePrincipal,
  def: AppDefinition,
  candidates: { field?: FieldDef; values: unknown[] }[],
): Promise<TransactionReferenceRows> {
  const targets = new Map<string, Set<string>>();
  for (const { field, values } of candidates) {
    if (field?.type !== 'reference' || !field.ref) continue;
    const model = field.ref;
    if (
      !Object.hasOwn(def.models, model) ||
      !holds(principal, slugFor(def, model, 'get'))
    )
      continue;
    const ids = targets.get(model) ?? new Set<string>();
    for (const value of values) if (transactionSegment(value)) ids.add(value);
    if (ids.size) targets.set(model, ids);
  }
  return new Map(
    await Promise.all(
      [...targets].map(async ([model, ids]) => {
        const rows = await host
          .listByIds(principal, model, [...ids])
          .catch(() => []);
        return [
          model,
          new Map(
            rows.flatMap((row) =>
              typeof row.id === 'string' && ids.has(row.id)
                ? [[row.id, row] as const]
                : [],
            ),
          ),
        ] as const;
      }),
    ),
  );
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
): Promise<TransactionDocument | null> {
  const def = host.def;
  const binding = transactionBindingFor(def, model);
  if (!binding) return null;
  const principal = await principalOfCaller(caller, def);
  const row = await readHeader(host, principal, model, id);
  if (row?.id !== id) return null;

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

  const references = await readReferences(
    host,
    principal,
    def,
    transactionReferenceCandidates(def, binding, row, related),
  );
  if (host.def !== def) return null;
  return projectTransactionDocument({
    def,
    binding,
    id,
    row,
    related,
    references,
    postingState,
    recordHref,
  });
}
