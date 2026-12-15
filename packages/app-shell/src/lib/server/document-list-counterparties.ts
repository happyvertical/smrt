import {
  builtInFields,
  type TransactionBinding,
} from '../../engine/definition.ts';
import type { AppHost } from '../../engine/host.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import { recordLabelFields } from '../../engine/record-search-contract.ts';
import {
  transactionBindingFor,
  transactionSegment,
} from '../../engine/transaction-projection.ts';
import { documentCounterpartyField } from '../ui/transaction-list.ts';
import type { RecordRow } from '../ui/types.ts';

type DocumentListReader = Pick<
  AppHost,
  'def' | 'documentListCounterparties' | 'listByIds'
>;

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() || undefined : undefined;

/** Keep display names separate from sortable and linkable stored values.
 * Only opted-in header rows from this page reach the ledger or reference read. */
export async function readDocumentListCounterparties(
  host: DocumentListReader,
  principal: EnginePrincipal,
  transaction: TransactionBinding | undefined,
  rows: readonly RecordRow[],
  references: Readonly<Record<string, RecordRow[]>>,
  issuedIds: readonly string[],
): Promise<Record<string, string>> {
  const name = documentCounterpartyField(transaction);
  if (!name || !transaction || !rows.length) return {};
  const { def } = host;
  const { model } = transaction;
  const active = transactionBindingFor(def, model);
  const field = def.models[model]?.fields[name];
  if (
    documentCounterpartyField(active) !== name ||
    !field ||
    field.hidden ||
    !holds(principal, slugFor(def, model, 'get'))
  )
    return {};

  const issued = new Set(issuedIds);
  const ledgerIds = rows
    .filter(
      (row) => issued.has(row.id) || row[name] == null || row[name] === '',
    )
    .map(({ id }) => id)
    .filter(transactionSegment);
  const reference = field.type === 'reference' ? field.ref : undefined;
  const referenceModel =
    reference && Object.hasOwn(def.models, reference)
      ? def.models[reference]
      : undefined;
  const referenceIds = new Set(
    rows
      .filter(({ id }) => !issued.has(id))
      .map((row) => row[name])
      .filter(transactionSegment),
  );
  const linked = new Map<string, Record<string, unknown>>();
  let labelFields: string[] = [];
  let readMissing: ReturnType<DocumentListReader['listByIds']> | undefined;
  if (
    reference &&
    referenceModel &&
    holds(principal, slugFor(def, reference, 'get')) &&
    holds(principal, slugFor(def, reference, 'list'))
  ) {
    labelFields = recordLabelFields(
      { ...builtInFields(reference, referenceModel), ...referenceModel.fields },
      referenceModel.titleField,
    );
    for (const row of references[reference] ?? [])
      if (referenceIds.has(row.id)) linked.set(row.id, row);
    const missing = [...referenceIds].filter((id) => !linked.has(id));
    if (missing.length)
      readMissing = host.listByIds(principal, reference, missing);
  }
  const [ledger, fetched] = await Promise.all([
    ledgerIds.length
      ? host.documentListCounterparties(principal, model, ledgerIds)
      : [],
    readMissing ?? [],
  ]);
  if (host.def !== def) return {};
  for (const row of fetched)
    if (typeof row.id === 'string' && referenceIds.has(row.id))
      linked.set(row.id, row);
  const captured = new Map(ledger.map((entry) => [entry.id, entry]));
  return Object.fromEntries(
    rows.flatMap((row) => {
      const entry = captured.get(row.id);
      const value = row[name];
      let label: string | undefined;
      if (issued.has(row.id) || entry?.source === 'issued') {
        if (entry?.source === 'issued') label = entry.label;
      } else if (value == null || value === '') {
        if (entry?.source === 'draft') label = entry.label;
      } else if (field.type === 'reference') {
        const target =
          typeof value === 'string' ? linked.get(value) : undefined;
        label =
          target &&
          labelFields.map((field) => text(target[field])).find(Boolean);
      } else {
        label = text(value);
      }
      return label ? [[row.id, label]] : [];
    }),
  );
}
